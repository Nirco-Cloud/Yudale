// Shared helpers for the 🔗 קיזוז משותף suites (sync*.test.js): phones (browser contexts) against the real yudale-sync Worker,
// run locally with Wrangler's test harness from the sibling repo ../yudale-sync (or $YUDALE_SYNC_DIR). Made-up names only.
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, getBrowser, assert } = require('./lib');

const SYNC_DIR = process.env.YUDALE_SYNC_DIR || path.resolve(ROOT, '..', 'yudale-sync');
const OUT = process.env.SYNC_SHOTS_DIR || '/mnt/user-data/outputs';
let srvP = null;
function server() {
  if (!srvP) srvP = (async () => {
    const { startServer } = await import(path.join(SYNC_DIR, 'tests', 'helpers.js'));
    return startServer();
  })();
  return srvP;
}
const haveServer = () => fs.existsSync(path.join(SYNC_DIR, 'tests', 'helpers.js')) && fs.existsSync(path.join(SYNC_DIR, 'node_modules', 'wrangler'));

let ipN = 0;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// a made-up EUR trip around today; ilsRate differs per phone (each phone converts with its own rates)
function tripSeed({ me = null, people = [], mode = 'pair', ilsRate = 4, name = 'פורטוגל', id = 'trip-sx-' + Math.random().toString(36).slice(2, 8), expenses = [], splits = [] } = {}) {
  const from = addDays(today(), -3), to = addDays(today(), 7);
  const data = { version: 4, settings: { currency: 'EUR', fee: 1.5, rates: { EUR: { ils: ilsRate, usd: 1.08 }, USD: { ils: 3.7, usd: 1 } }, people, me, mode, solo: false,
    autoRates: false, ratesUpdated: new Date().toISOString(), tripName: name, tripNameAuto: false, tripYear: +from.slice(0, 4), tripId: id, plannedFrom: from, plannedTo: to,
    payAuto: { on: true, cashMax: 100, layaMax: 500 }, laya: false, attrMoveAsked: true },
    balances: { EUR: { cash: 500, suica: 0, laya: 0 } }, expenses, splits, hotels: [], reservations: [] };
  return { japanTrackerData_v4: JSON.stringify(data), tripTracker_installTipDismissed: '1' };
}

async function phone(base, srv, opts = {}) {
  const b = await getBrowser();
  const ctx = await b.newContext({ viewport: { width: opts.width || 412, height: opts.height || 915 }, deviceScaleFactor: opts.dsf || 1,
    colorScheme: opts.dark ? 'dark' : 'light', locale: 'he-IL', timezoneId: 'Asia/Jerusalem', serviceWorkers: 'block', acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  const net = { blocked: false, ip: `10.9.${(++ipN >> 8) & 255}.${ipN & 255}` };
  await ctx.route(u => !u.href.startsWith(base) && !u.href.startsWith(srv.base), r => r.abort());
  await ctx.route(u => u.href.startsWith(srv.base), r => net.blocked ? r.abort('internetdisconnected') : r.continue({ headers: { ...r.request().headers(), 'cf-connecting-ip': net.ip } }));
  const seed = opts.seed === undefined ? tripSeed() : opts.seed;
  await page.addInitScript(({ seed, url }) => {
    try {
      if (!sessionStorage.getItem('__seeded')) {
        localStorage.clear();
        for (const k in seed || {}) localStorage.setItem(k, seed[k]);
        localStorage.setItem('yudaleSyncServer', url);
        sessionStorage.setItem('__seeded', '1');
      }
    } catch (_) {}
  }, { seed, url: srv.base });
  await page.goto(base + 'index.html' + (opts.hash || ''), { waitUntil: 'load' });
  await page.waitForFunction(() => typeof appData === 'object' && appData && appData.settings && document.querySelector('[data-appver]'));
  await page.waitForTimeout(300);
  return { page, ctx, errors, net, close: () => ctx.close() };
}
const st = (p, fn) => p.page.evaluate(fn);
const sync = p => p.page.evaluate(() => syncNow({ manual: true }).then(() => true));
async function settle(...ps) { for (let i = 0; i < 2; i++) for (const p of ps) await sync(p); }
const closeAll = async (...ps) => { for (const p of ps) if (p) await p.close().catch(() => {}); };
const noErrors = (...ps) => ps.forEach((p, i) => assert.deepStrictEqual(p.errors, [], `console errors on phone ${i + 1}`));

// A: Settings → 👥 → ➕ הוסף זוג (QR) → (name) → the QR dialog; returns the link
async function openInvite(p, { name, kind = 'party' } = {}) {
  await p.page.click('#nav-settings');
  await p.page.evaluate(() => setSecOpen('who', { scroll: false }));
  await p.page.click(kind === 'party' ? '#sync-area >> text=➕ הוסף זוג (QR)' : '#sync-area >> text=📱 הוסף טלפון שני שלנו');
  if (name) {
    await p.page.waitForSelector('.overlay [data-el=name]');
    await p.page.fill('.overlay [data-el=name]', name);
    await p.page.click('.overlay [data-act=ok]');
  }
  await p.page.waitForSelector('.overlay .sx-qr[data-link]', { timeout: 15000 });
  return p.page.getAttribute('.overlay .sx-qr', 'data-link');
}
const hashOf = link => link.slice(link.indexOf('#'));
// B opens the link (a new context = the camera app opening the link) and joins: trip choice index or 'new', and the couple's name
async function joinLink(base, srv, link, { seed, name, trip = 0, dark, width, dsf } = {}) {
  const p = await phone(base, srv, { seed, hash: hashOf(link), dark, width, dsf });
  await p.page.waitForSelector('.overlay [data-act=ok], .overlay .sx-warn', { timeout: 15000 });
  if (await p.page.$('.overlay .sx-warn')) return p;
  if (trip !== null) await p.page.check(`.overlay input[name=sx-trip][value="${trip}"]`);
  if (name !== undefined && await p.page.$('.overlay [data-el=name]')) await p.page.fill('.overlay [data-el=name]', name);
  await p.page.click('.overlay [data-act=ok]');
  await p.page.waitForFunction(() => appData.sync && appData.sync.token, null, { timeout: 15000 });
  await sync(p);
  return p;
}
async function pairTwo(base, srv, o = {}) {
  const A = await phone(base, srv, { seed: o.seedA || tripSeed({ ilsRate: 4 }), dark: o.dark, width: o.width, dsf: o.dsf });
  const link = await openInvite(A, { name: o.nameA || 'נועה ואלון' });
  const B = await joinLink(base, srv, link, { seed: o.seedB || tripSeed({ ilsRate: 3.8, name: 'ליסבון', people: ['שי'], mode: 'pair' }), name: o.nameB || 'מאיה ודן', trip: o.tripB === undefined ? 0 : o.tripB, dark: o.dark, width: o.width, dsf: o.dsf });
  await A.page.evaluate(() => document.querySelectorAll('body > .overlay').forEach(o => o.remove()));
  await settle(A, B);
  return { A, B, link };
}
// the add form: amount, share 🤝 on (all other couples), save
async function addShared(p, amount, note) {
  await p.page.click('#nav-home');
  await p.page.fill('#inp-amount', String(amount));
  await p.page.fill('#inp-note', note);
  await p.page.click('#share-box [data-sh=toggle]');
  // pair mode with a local name besides the synced couple: pick the couple (group mode: everyone is ticked)
  const pick = await p.page.evaluate(() => { const n = new Set(Object.values(sxNames(appData.sync))); const b = [...document.querySelectorAll('#share-box [data-sh-p]')].find(x => n.has(x.dataset.shP)); return b ? b.dataset.shP : null; });
  if (pick) await p.page.click(`#share-box [data-sh-p="${pick}"]`);
  await p.page.click('#save-exp-btn');
  assert.ok(await p.page.evaluate(n => appData.expenses.some(e => e.note === n && e.shared), note), 'saved as a shared expense: ' + note);
  await p.page.waitForTimeout(150);
}
const balText = p => p.page.evaluate(() => { renderSyncSettle(); return [...document.querySelectorAll('#sx-bal [data-bal]')].map(e => e.dataset.bal).join(' | '); });
const sxItems = p => p.page.evaluate(() => Object.values(appData.sync.items).filter(i => i.k === 'expense' || i.k === 'payment').map(i => ({ id: i.id, k: i.k, del: !!i.del, amt: i.d.amt, by: i.by })));
async function shot(page, file) {
  await page.evaluate(() => { document.querySelectorAll('#app-toast, #act-toast').forEach(t => t.classList.remove('show')); if (!document.querySelector('body > .overlay')) document.getElementById('scroll-area').scrollTop = 0; });
  await page.waitForTimeout(400);
  try { fs.mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: path.join(OUT, file) }); return true; } catch (_) { return false; }
}

const T = (name, fn) => ({ name, fn: async ctx => {
  if (!haveServer()) return 'skipped: yudale-sync not found next to the repo (set YUDALE_SYNC_DIR)';
  const srv = await server();
  return fn({ ...ctx, srv });
} });


const clearOv = p => p.page.evaluate(() => document.querySelectorAll('body > .overlay').forEach(o => o.remove()));
// the server, shut down at the end of each suite (the next suite starts a fresh one)
async function stopServer() { if (srvP) { const s = await srvP; srvP = null; await s.close(); } }

module.exports = { SYNC_DIR, OUT, server, haveServer, stopServer, today, addDays, tripSeed, phone, st, sync, settle, closeAll, noErrors, openInvite, hashOf,
  joinLink, pairTwo, addShared, balText, sxItems, shot, T, clearOv };
