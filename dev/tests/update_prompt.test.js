// v78 install prompt: a newer index.html (and whatsnew.json) is faked with page.route on the local server.
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, openApp, noHorizontalOverflow, contrastOf, assert } = require('./lib');

const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const RUNNING = +/data-appver>גרסה (\d+) ·/.exec(HTML)[1];
const withVersion = v => HTML.replace(/(<span data-appver>)גרסה \d+ · [^<]*(<\/span>)/, `$1גרסה ${v} · 25/12/2026 · abcdef$2`);
const NOTES = { versions: [
  { v: RUNNING + 2, date: '2027-01-05', notes: ['שורה ראשונה של הגרסה הכי חדשה', 'שינוי שני'] },
  { v: RUNNING + 1, date: '2027-01-01', notes: ['חידוש בגרסה שאחרי הנוכחית'] },
  { v: RUNNING, date: '2026-12-25', notes: ['הגרסה שכבר רצה – לא אמורה להופיע'] },
  { v: RUNNING - 1, notes: ['ישנה – לא אמורה להופיע'] },
] };

// serve: what the update check sees (?upd=), what the install reload gets (?v=), and whatsnew.json
async function fake(page, { server = RUNNING + 2, reload = null, notes = NOTES, status = 200, log = [] } = {}) {
  await page.unroute('**/*').catch(() => {});
  await page.route(u => /\/index\.html$/.test(u.pathname) && (u.searchParams.has('upd') || u.searchParams.has('v')), r => {
    const u = new URL(r.request().url());
    log.push(u.search);
    if (u.searchParams.has('upd')) {
      if (status !== 200) return r.fulfill({ status, body: 'error' });
      return r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: withVersion(server) });
    }
    return r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: withVersion(reload == null ? server : reload) });
  });
  await page.route(u => /\/whatsnew\.json$/.test(u.pathname), r => notes ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(notes) }) : r.fulfill({ status: 404, body: '' }));
  return log;
}
const check = page => page.evaluate(() => updCheck());
const shown = page => page.evaluate(() => { const p = document.getElementById('upd-prompt'); return !!p && p.classList.contains('show') && getComputedStyle(p).display !== 'none'; });
const running = page => page.evaluate(() => updVerText(document.querySelector('[data-appver]').textContent));

async function app(base, opts = {}) {
  const a = await openApp(base, { ...opts, beforeGoto: async page => { await fake(page, opts.fake || { server: RUNNING }); } });
  return a;
}

module.exports = {
  name: 'update',
  tests: [
    { name: 'prompt shows, notes newest first, nothing reloads', fn: async ({ base }) => {
      const a = await app(base, { width: 360 });
      const { page, errors } = a;
      try {
        await page.waitForTimeout(2300);                              // the start check (same version): nothing
        assert.ok(!(await shown(page)), 'no prompt for the same version');
        await fake(page);
        await check(page);
        assert.ok(await shown(page), 'prompt shown');
        assert.strictEqual(await page.textContent('#upd-tt'), `גרסה ${RUNNING + 2} זמינה`);
        assert.strictEqual(await page.textContent('#upd-prompt .upd-sub'), 'שורה ראשונה של הגרסה הכי חדשה');
        assert.ok(await page.isHidden('#upd-notes'), 'notes start folded');
        await page.click('#upd-more');
        const vs = await page.$$eval('#upd-notes .upd-v b', els => els.map(e => e.textContent));
        assert.deepStrictEqual(vs.map(t => +/\d+/.exec(t)[0]), [RUNNING + 2, RUNNING + 1], 'only the versions after the running one, newest first');
        assert.strictEqual(await page.$$eval('#upd-notes li', els => els.length), 3);
        assert.strictEqual(await running(page), RUNNING, 'still the running version');
        assert.ok(!/[?&]v=/.test(page.url()), 'no reload');
        await noHorizontalOverflow(page, 'prompt @360');
        for (const sel of ['#upd-tt', '#upd-prompt .upd-sub', '#upd-notes li', '#upd-go', '#upd-more', '#upd-later']) {
          const c = await contrastOf(page, sel);
          assert.ok(c >= 4.5, `${sel} contrast ${c.toFixed(2)} (light)`);
        }
        // the prompt sits above the bottom bar, not on it
        const box = await page.$eval('#upd-prompt', el => el.getBoundingClientRect().bottom), nav = await page.$eval('.bottom-nav', el => el.getBoundingClientRect().top);
        assert.ok(box <= nav + 1, 'above the bottom bar');
        // typing an amount: the keyboard Save bar owns the spot, the prompt steps aside
        await page.click('#nav-home');
        await page.fill('#inp-amount', '1500');
        await page.focus('#inp-amount');
        await page.waitForTimeout(150);
        assert.ok(!(await shown(page)), 'hidden while typing');
        await page.evaluate(() => document.activeElement.blur());
        assert.deepStrictEqual(errors, []);
      } finally { await a.close(); }
    } },
    { name: 'dark theme contrast and layout at 412', fn: async ({ base }) => {
      const a = await app(base, { dark: true, fake: {} });
      try {
        await a.page.waitForFunction(() => document.getElementById('upd-prompt') && document.getElementById('upd-prompt').classList.contains('show'), null, { timeout: 5000 });
        await a.page.click('#upd-more');
        for (const sel of ['#upd-tt', '#upd-prompt .upd-sub', '#upd-notes li', '#upd-go', '#upd-more', '#upd-later']) {
          const c = await contrastOf(a.page, sel);
          assert.ok(c >= 4.5, `${sel} contrast ${c.toFixed(2)} (dark)`);
        }
        await noHorizontalOverflow(a.page, 'prompt dark @412');
        assert.deepStrictEqual(a.errors, []);
      } finally { await a.close(); }
    } },
    { name: '"אחר כך" hides it for this version, this session', fn: async ({ base }) => {
      const a = await app(base, { fake: {} });
      const { page } = a;
      try {
        await page.waitForFunction(() => document.getElementById('upd-prompt') && document.getElementById('upd-prompt').classList.contains('show'), null, { timeout: 5000 });
        await page.click('#upd-later');
        assert.ok(!(await shown(page)));
        await check(page);
        assert.ok(!(await shown(page)), 'not back on the next check');
        await page.reload();
        await page.waitForTimeout(2400);
        assert.ok(!(await shown(page)), 'not back after a reload in the same session');
        await fake(page, { server: RUNNING + 3, notes: { versions: [{ v: RUNNING + 3, date: '2027-02-01', notes: ['עוד חדשה'] }] } });
        await check(page);
        assert.ok(await shown(page), 'a newer version asks again');
        assert.strictEqual(await page.textContent('#upd-tt'), `גרסה ${RUNNING + 3} זמינה`);
        // the next open of the app (a new session) asks again for the version that was put off
        const p2 = await a.ctx.newPage();
        await fake(p2);
        await p2.goto(page.url().replace(/\?.*$/, ''));
        await p2.waitForFunction(() => document.getElementById('upd-prompt') && document.getElementById('upd-prompt').classList.contains('show'), null, { timeout: 5000 });
        assert.strictEqual(await p2.textContent('#upd-tt'), `גרסה ${RUNNING + 2} זמינה`);
      } finally { await a.close(); }
    } },
    { name: '"התקן" saves and loads the new version on the same tab', fn: async ({ base }) => {
      const a = await app(base, { fake: {} });
      const { page } = a;
      try {
        await page.waitForFunction(() => document.getElementById('upd-prompt') && document.getElementById('upd-prompt').classList.contains('show'), null, { timeout: 5000 });
        await page.click('#nav-hotels');
        await page.evaluate(() => { appData.settings.tripName = 'יפן אחרי עדכון'; });   // in memory only: התקן must save it first
        await Promise.all([page.waitForNavigation(), page.click('#upd-go')]);
        await page.waitForFunction(() => typeof appData === 'object' && appData.settings);
        assert.strictEqual(await running(page), RUNNING + 2, 'the new version runs');
        assert.ok(await page.isVisible('#screen-hotels'), 'back on the same tab');
        assert.ok(!/[?&]v=/.test(page.url()), 'address tidied');
        assert.strictEqual(await page.evaluate(() => appData.settings.tripName), 'יפן אחרי עדכון', 'pending change saved');
        assert.strictEqual(await page.evaluate(() => appData.expenses.length), 10, 'data kept');
        await page.waitForSelector('#act-toast.show', { timeout: 3000 });
        assert.strictEqual(await page.textContent('#act-toast span'), `עודכן לגרסה ${RUNNING + 2} ✓`);
        await page.click('#act-toast button');
        await page.waitForSelector('.overlay .upd-dlg');
        assert.strictEqual(await page.$$eval('.overlay .upd-dlg .upd-v', els => els.length), 2, 'what changed since the old version');
        assert.deepStrictEqual(a.errors, []);
      } finally { await a.close(); }
    } },
    { name: 'unsaved input: "התקן" warns once, second tap installs', fn: async ({ base }) => {
      const a = await app(base, { fake: {} });
      const { page } = a;
      try {
        await page.waitForFunction(() => document.getElementById('upd-prompt') && document.getElementById('upd-prompt').classList.contains('show'), null, { timeout: 5000 });
        await page.evaluate(() => { document.getElementById('inp-note').value = 'משהו שלא נשמר'; });
        await page.click('#upd-go');
        await page.waitForTimeout(300);
        assert.strictEqual(await running(page), RUNNING, 'no reload on the first tap');
        assert.match(await page.textContent('#upd-go'), /התקן בכל זאת/);
        assert.match(await page.textContent('#app-toast'), /לא נשמר/);
        await Promise.all([page.waitForNavigation(), page.click('#upd-go')]);
        await page.waitForFunction(() => typeof appData === 'object' && appData.settings);
        assert.strictEqual(await running(page), RUNNING + 2);
        // an open dialog counts as unsaved too
        const b = await app(base, { fake: {} });
        try {
          await b.page.waitForFunction(() => document.getElementById('upd-prompt') && document.getElementById('upd-prompt').classList.contains('show'), null, { timeout: 5000 });
          await b.page.evaluate(() => { openTripsSheet(); });
          await b.page.evaluate(() => document.getElementById('upd-go').click());
          await b.page.waitForTimeout(300);
          assert.strictEqual(await running(b.page), RUNNING, 'dialog open: no reload on the first tap');
        } finally { await b.close(); }
      } finally { await a.close(); }
    } },
    { name: 'offline, errors, older and equal versions are ignored', fn: async ({ base }) => {
      const a = await app(base);
      const { page, ctx } = a;
      try {
        await page.waitForTimeout(2300);
        for (const [label, f] of [['older', { server: RUNNING - 1 }], ['equal', { server: RUNNING }], ['server error', { status: 500 }], ['unreadable', { server: 'x' }]]) {
          await fake(page, f);
          await check(page);
          assert.ok(!(await shown(page)), label + ': no prompt');
        }
        await fake(page);
        await ctx.setOffline(true);
        const log = [];
        await fake(page, { log });
        await check(page);
        assert.ok(!(await shown(page)), 'offline: no prompt');
        assert.strictEqual(log.length, 0, 'offline: no request');
        await ctx.setOffline(false);
        await check(page);
        assert.ok(await shown(page), 'back online: prompt');
        assert.deepStrictEqual(a.errors, []);
      } finally { await a.close(); }
    } },
    { name: 'whatsnew.json missing: the prompt still works', fn: async ({ base }) => {
      const a = await app(base, { fake: { notes: null } });
      try {
        await a.page.waitForFunction(() => document.getElementById('upd-prompt') && document.getElementById('upd-prompt').classList.contains('show'), null, { timeout: 5000 });
        assert.ok(await a.page.isHidden('#upd-more'), 'no "מה חדש" without notes');
        assert.match(await a.page.textContent('#upd-prompt .upd-sub'), /גרסה חדשה/);
        await Promise.all([a.page.waitForNavigation(), a.page.click('#upd-go')]);
        await a.page.waitForFunction(() => typeof appData === 'object' && appData.settings);
        assert.strictEqual(await running(a.page), RUNNING + 2);
      } finally { await a.close(); }
    } },
    { name: 'loop guard: the old page comes back → two tries, then quiet', fn: async ({ base }) => {
      const log = [];
      const a = await app(base, { fake: { reload: RUNNING, log } });   // the reload keeps getting the OLD page
      const { page } = a;
      let navs = 0;
      page.on('load', () => navs++);   // full page loads only (tidying the address is not one)
      try {
        await page.waitForFunction(() => document.getElementById('upd-prompt') && document.getElementById('upd-prompt').classList.contains('show'), null, { timeout: 5000 });
        await Promise.all([page.waitForNavigation(), page.click('#upd-go')]);
        await page.waitForTimeout(2600);
        assert.strictEqual(await running(page), RUNNING);
        assert.ok(await shown(page), 'first failed try: asks again');
        await Promise.all([page.waitForNavigation(), page.click('#upd-go')]);
        await page.waitForTimeout(2600);
        assert.ok(log.some(s => /[?&]r=/.test(s)), 'second try asks past the cache');
        assert.ok(!(await shown(page)), 'second failed try: quiet for this session');
        await check(page);
        assert.ok(!(await shown(page)));
        assert.strictEqual(navs, 2, 'only the two taps reloaded the page');
      } finally { await a.close(); }
    } },
    { name: '10-minute check while the app stays open', fn: async ({ base }) => {
      const a = await openApp(base, { clock: false, beforeGoto: async page => { await page.clock.install({ time: new Date('2026-11-20T09:30:00+02:00') }); await fake(page, { server: RUNNING }); } });
      const { page } = a;
      try {
        await page.clock.runFor(3000);
        await page.waitForTimeout(200);
        assert.ok(!(await shown(page)));
        await fake(page);
        await page.clock.runFor(9 * 60 * 1000);
        await page.waitForTimeout(200);
        assert.ok(!(await shown(page)), 'not before 10 minutes');
        await page.clock.runFor(60 * 1000 + 1000);
        await page.waitForFunction(() => document.getElementById('upd-prompt') && document.getElementById('upd-prompt').classList.contains('show'), null, { timeout: 5000 });
      } finally { await a.close(); }
    } },
    { name: 'file:// copy: no update check', fn: async ({ base }) => {
      const { getBrowser } = require('./lib');
      const ctx = await (await getBrowser()).newContext();
      const page = await ctx.newPage();
      const reqs = [];
      page.on('request', r => reqs.push(r.url()));
      await ctx.route(u => !u.href.startsWith('file:'), r => r.abort());
      try {
        await page.goto('file://' + path.join(ROOT, 'index.html'));
        await page.waitForTimeout(2600);
        assert.ok(!reqs.some(u => /upd=|whatsnew/.test(u)), 'no update requests');
        assert.ok(!(await shown(page)));
        assert.strictEqual(await page.evaluate(() => updEnabled()), false);
      } finally { await ctx.close(); }
    } },
    { name: '"עודכן לגרסה" toast once after an update', fn: async ({ base }) => {
      const seed = { ...require('./fixtures/trip_fixture').storage, yudale_lastRunVersion: String(RUNNING - 1) };
      const a = await app(base, { seed });
      try {
        await a.page.waitForSelector('#act-toast.show', { timeout: 3000 });
        assert.strictEqual(await a.page.textContent('#act-toast span'), `עודכן לגרסה ${RUNNING} ✓`);
        await a.page.reload();
        await a.page.waitForTimeout(1500);
        assert.ok(!(await a.page.evaluate(() => { const t = document.getElementById('act-toast'); return !!t && t.classList.contains('show'); })), 'only once');
      } finally { await a.close(); }
      // a brand-new install: no toast
      const b = await app(base, { seed: {} });
      try {
        await b.page.waitForTimeout(1500);
        assert.ok(!(await b.page.evaluate(() => { const t = document.getElementById('act-toast'); return !!t && t.classList.contains('show'); })), 'no toast on a first install');
        assert.strictEqual(await b.page.evaluate(() => localStorage.getItem('yudale_lastRunVersion')), String(RUNNING));
      } finally { await b.close(); }
      // coming from v77 (it kept no record) through its own update reload (?v=N)
      const c = await app(base, { path: `index.html?v=${RUNNING}` });
      try {
        await c.page.waitForSelector('#act-toast.show', { timeout: 3000 });
        assert.ok(!/[?&]v=/.test(c.page.url()));
      } finally { await c.close(); }
    } },
  ],
};
