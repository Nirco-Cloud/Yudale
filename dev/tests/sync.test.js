// v79 🔗 קיזוז משותף: real sync between separate browser contexts (= phones), against the real yudale-sync Worker run locally
// (Wrangler's test harness: workerd + a fresh local D1, from the sibling repo ../yudale-sync or $YUDALE_SYNC_DIR).
// Each context gets its own IP (cf-connecting-ip) so the server's per-IP rate limits behave like separate phones.
// Made-up names only. Real clock (the server checks invite and group expiry against real time).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROOT, getBrowser, noHorizontalOverflow, contrastOf, assert } = require('./lib');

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

module.exports = {
  name: 'sync',
  tests: [
    T('pair: QR + join via link; the code works once', async ({ base, srv }) => {
      const A = await phone(base, srv, { seed: tripSeed({ ilsRate: 4 }) });
      let B, C;
      try {
        const link = await openInvite(A, { name: 'נועה ואלון' });
        assert.match(link, /^http:\/\/127\.0\.0\.1:\d+\/#join=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);
        assert.match(await A.page.textContent('.overlay [data-el=timer]'), /^⏱️ בתוקף עוד (09:[45]\d|10:00)$/);
        assert.ok(await A.page.isVisible('.overlay >> text=חד-פעמי: אחרי סריקה אחת הקוד לא יעבוד שוב'));
        assert.ok(await A.page.isVisible('.overlay >> text=📤 שלח כקישור (כשאתם לא ביחד)'));
        const sxA = await st(A, () => ({ g: appData.sync.groupId, me: appData.settings.me, n: appData.sync.items['p:' + appData.sync.partyId].d.name }));
        assert.strictEqual(sxA.me, 'נועה ואלון'); assert.strictEqual(sxA.n, 'נועה ואלון');
        // B: a new trip with their dates (B has another trip open)
        B = await phone(base, srv, { seed: tripSeed({ name: 'ליסבון', ilsRate: 3.8 }), hash: hashOf(link) });
        await B.page.waitForSelector('.overlay [data-act=ok]', { timeout: 15000 });
        const sheet = await B.page.textContent('.overlay .dialog');
        assert.match(sheet, /לאיזה טיול שלכם לחבר\?/); assert.match(sheet, /➕ טיול חדש עם התאריכים שלהם/); assert.match(sheet, /מי אתם\?/);
        assert.match(sheet, /הוצאות משותפות שרשמתם לפני החיבור יישארו רק אצלכם ולא ייכנסו לקיזוז המשותף\./);
        assert.match(sheet, /נועה ואלון/);
        assert.strictEqual(await B.page.evaluate(() => location.hash), '', 'the code is cleared from the address');
        await B.page.check('.overlay input[name=sx-trip][value=new]');
        await B.page.fill('.overlay [data-el=name]', 'נועה ואלון');
        await B.page.click('.overlay [data-act=ok]');
        assert.ok(await B.page.isVisible('.overlay [data-el=name]'), 'a name already in the group is refused');
        await B.page.fill('.overlay [data-el=name]', 'מאיה ודן');
        await B.page.click('.overlay [data-act=ok]');
        await B.page.waitForFunction(() => appData.sync && appData.sync.token);
        await settle(B, A);
        const b = await st(B, () => ({ name: appData.settings.tripName, cur: appData.settings.currency, from: appData.settings.plannedFrom, people: appData.settings.people, me: appData.settings.me,
          trips: readTrips().map(t => t.title), tab: document.getElementById('screen-splits').classList.contains('active') }));
        assert.strictEqual(b.name, 'פורטוגל'); assert.strictEqual(b.cur, 'EUR'); assert.strictEqual(b.from, addDays(today(), -3));
        assert.deepStrictEqual(b.people.slice().sort(), ['מאיה ודן', 'נועה ואלון'].sort()); assert.strictEqual(b.me, 'מאיה ודן');
        assert.ok(b.trips.some(t => /ליסבון/.test(t)), 'the trip that was open stays in the list: ' + b.trips); assert.ok(b.tab, 'opens ⚖️');
        // A's open QR dialog notices the join
        await A.page.waitForSelector('.overlay >> text=✓ הקוד נוצל', { timeout: 12000 });
        await A.page.waitForFunction(() => /מאיה ודן/.test(document.querySelector('.overlay [data-el=joined]').textContent), null, { timeout: 12000 });
        assert.match(await st(A, () => { renderSetSums(); return document.getElementById('ss-who-sum').textContent; }), /· 🔄 מסונכרן$/);
        // the same link again (a photo of the QR): refused with the right message
        C = await phone(base, srv, { seed: tripSeed(), hash: hashOf(link) });
        await C.page.waitForSelector('.overlay .sx-warn', { timeout: 15000 });
        assert.match(await C.page.textContent('.overlay .sx-warn'), /הקוד כבר לא תקף: הוא חד-פעמי ובתוקף 10 דקות/);
        assert.strictEqual(await st(C, () => !!appData.sync), false);
        noErrors(A, B, C);
        return 'paired; second use refused';
      } finally { await closeAll(A, B, C); }
    }),
    T('expired code: server refuses, the dialog offers a new code', async ({ base, srv }) => {
      const A = await phone(base, srv, { seed: tripSeed({ me: 'נועה ואלון', people: ['נועה ואלון'] }) });
      let B;
      try {
        const link = await openInvite(A, { name: 'נועה ואלון' });
        const g = await st(A, () => appData.sync.groupId);
        await srv.db.prepare('UPDATE invites SET expires_at = ? WHERE group_id = ?').bind(Date.now() - 1, g).run();
        B = await phone(base, srv, { seed: tripSeed(), hash: hashOf(link) });
        await B.page.waitForSelector('.overlay .sx-warn', { timeout: 15000 });
        assert.match(await B.page.textContent('.overlay .sx-warn'), /הקוד כבר לא תקף/);
        // A's countdown reaching zero (the page's clock moved 11 minutes on)
        await A.page.evaluate(() => { const real = Date.now.bind(Date), off = 11 * 60000; Date.now = () => real() + off; });
        await A.page.waitForSelector('.overlay >> text=פג תוקף · צור קוד חדש', { timeout: 5000 });
        assert.ok(await A.page.isVisible('.overlay .sx-expired'));
        assert.ok(await A.page.isHidden('.overlay [data-act=share]'));
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('full group: a 4th couple is refused', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      let C, D;
      try {
        const l1 = await openInvite(A, {});
        await A.page.evaluate(() => document.querySelectorAll('body > .overlay').forEach(o => o.remove()));
        const l2 = await openInvite(A, {});
        await A.page.evaluate(() => document.querySelectorAll('body > .overlay').forEach(o => o.remove()));
        C = await joinLink(base, srv, l1, { seed: tripSeed(), name: 'רוני וגיל', trip: 0 });
        D = await phone(base, srv, { seed: tripSeed(), hash: hashOf(l2) });
        await D.page.waitForSelector('.overlay .sx-warn', { timeout: 15000 });
        assert.match(await D.page.textContent('.overlay .sx-warn'), /הקבוצה מלאה: עד 3 זוגות/);
        await settle(A);
        await A.page.click('#nav-settings'); await A.page.evaluate(() => setSecOpen('who', { scroll: false }));
        assert.ok(await A.page.isDisabled('#sync-area >> text=➕ הוסף זוג (QR)'), '"➕ הוסף זוג" is off with 3 couples');
        assert.strictEqual(await st(A, () => appData.settings.mode), 'group', 'three couples: group mode');
        noErrors(A, B, C, D);
      } finally { await closeAll(A, B, C, D); }
    }),
    T('expense on A → B: share and balance identical; author edits and deletes', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        await addShared(A, 80, 'ארוחת ערב משותפת');
        await settle(A, B);
        const a = await st(A, () => { const e = appData.expenses.find(x => x.note === 'ארוחת ערב משותפת'); return { sx: e.sx, mine: myAmt(e), wallet: appData.balances.EUR.cash, net: splitNet() }; });
        assert.ok(a.sx, 'uploaded'); assert.strictEqual(a.mine, 40);
        const b = await st(B, () => { const e = appData.expenses.find(x => x.sxm); return { mine: myAmt(e), amount: e.amount, pay: e.payment, cash: appData.balances.EUR.cash, net: splitNet(), meta: (renderExpenses(), document.querySelector('#ui-expense-list .exp-meta').textContent) }; });
        assert.strictEqual(b.mine, 40); assert.strictEqual(b.amount, 80); assert.strictEqual(b.cash, 500, 'never touches B\'s wallet'); assert.strictEqual(b.pay, 'קיזוז משותף');
        assert.match(b.meta, /🔄 שילמו נועה ואלון/);
        assert.deepStrictEqual(b.net, [{ person: 'נועה ואלון', currency: 'EUR', total: -40 }]);
        assert.deepStrictEqual(a.net, [{ person: 'מאיה ודן', currency: 'EUR', total: 40 }]);
        const ba = await balText(A), bb = await balText(B);
        assert.strictEqual(ba, bb, 'the balance card is identical'); assert.match(ba, /מאיה ודן חייבים לנועה ואלון/);
        // B's ✏️ on that expense: read-only, not editable
        await B.page.click('#nav-home');
        await B.page.click('#ui-expense-list .edit-btn');
        assert.match(await B.page.textContent('.overlay .dialog'), /רק נועה ואלון יכולים לערוך או למחוק/);
        await B.page.click('.overlay [data-act=ok]');
        // the author edits the amount
        await A.page.evaluate(() => { const e = appData.expenses.find(x => x.note === 'ארוחת ערב משותפת'); editExpense(e.id); });
        await A.page.fill('.overlay [data-el=amt]', '100');
        await A.page.click('.overlay [data-act=ok]');
        await A.page.waitForTimeout(200);
        await settle(A, B);
        assert.strictEqual(await st(B, () => myAmt(appData.expenses.find(x => x.sxm))), 50);
        assert.strictEqual(await balText(A), await balText(B));
        // and deletes it
        await A.page.evaluate(() => { const e = appData.expenses.find(x => x.note === 'ארוחת ערב משותפת'); deleteExpense(e.id); });
        await A.page.click('.overlay [data-act=ok]');
        await settle(A, B);
        assert.strictEqual(await st(B, () => appData.expenses.filter(x => x.sxm).length), 0);
        assert.strictEqual(await balText(B), 'מאוזן'); assert.strictEqual(await balText(A), 'מאוזן');
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('a non-author op is ignored (crafted directly through the API)', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        await addShared(A, 60, 'מונית');
        await settle(A, B);
        const id = await st(A, () => appData.expenses.find(x => x.note === 'מונית').sx);
        const sB = await st(B, () => ({ g: appData.sync.groupId, t: appData.sync.token, k: appData.sync.key, me: appData.sync.partyId, a: Object.values(appData.sync.items).find(i => i.k === 'party' && i.by !== appData.sync.partyId).by }));
        const item = await st(A, () => appData.sync.items[Object.keys(appData.sync.items).find(k => appData.sync.items[k].d && appData.sync.items[k].d.note === 'מונית')]);
        const { webcrypto } = require('crypto');
        const b64 = u => Buffer.from(u).toString('base64url');
        const key = await webcrypto.subtle.importKey('raw', Buffer.from(sB.k, 'base64url'), { name: 'AES-GCM' }, false, ['encrypt']);
        const enc = async ev => { const iv = webcrypto.getRandomValues(new Uint8Array(12)); const ct = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: Buffer.from(sB.g) }, key, Buffer.from(JSON.stringify(ev))); return { iv: b64(iv), ct: b64(new Uint8Array(ct)) }; };
        const forged = [
          { ...item, seq: undefined, p: undefined, at: item.at + 1000, d: { ...item.d, amt: 1, sh: { [sB.me]: 0, [sB.a]: 1 } } },                 // claims A's party, uploaded by B's phone
          { ...item, seq: undefined, p: undefined, by: sB.me, at: item.at + 2000, d: { ...item.d, payer: sB.me, amt: 2, sh: { [sB.me]: 2 } } },   // B's party on A's item
          { ...item, seq: undefined, p: undefined, at: item.at + 3000, del: true },                                                               // a delete in A's name
        ];
        const ops = [];
        for (let i = 0; i < forged.length; i++) ops.push({ clientId: 'evil-' + i, ...(await enc(forged[i])) });
        const res = await fetch(srv.base + `/v1/groups/${sB.g}/ops`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + sB.t, 'cf-connecting-ip': '10.66.0.1' }, body: JSON.stringify({ ops }) });
        assert.strictEqual(res.status, 200);
        await settle(A, B);
        for (const p of [A, B]) {
          const it = await st(p, () => Object.values(appData.sync.items).find(i => i.d && i.d.note === 'מונית'));
          assert.strictEqual(it.d.amt, 60, 'unchanged'); assert.ok(!it.del, 'not deleted'); assert.strictEqual(it.id, id);
        }
        assert.strictEqual(await st(B, () => myAmt(appData.expenses.find(x => x.sxm))), 30);
        assert.strictEqual(await balText(A), await balText(B));
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('❗ לא מסכים: flag and unflag', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        await addShared(A, 30, 'גלידה');
        await settle(A, B);
        await B.page.click('#nav-splits');
        await B.page.click('#sx-list .sx-flag-btn');
        await settle(B, A);
        await A.page.click('#nav-splits');
        assert.ok(await A.page.isVisible('#sx-list .sx-tag.flag'), 'A sees "❗ לא מסכימים"');
        assert.match(await A.page.textContent('#sx-list .sx-tag.flag'), /❗ לא מסכימים/);
        assert.strictEqual(await A.page.$('#sx-list .sx-flag-btn'), null, 'the author cannot flag their own item');
        await B.page.click('#sx-list .sx-flag-btn.on');
        await settle(B, A);
        await A.page.evaluate(() => renderSyncSettle());
        assert.strictEqual(await A.page.$('#sx-list .sx-tag.flag'), null, 'unflagged');
        assert.strictEqual(await balText(A), await balText(B), 'a flag never changes the balance');
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('payment: pending → ✅ קיבלנו → balance; ❗ לא קיבלנו', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        await addShared(A, 200, 'מלון דירה');
        await settle(A, B);
        // B pays A €100 by ביט
        await B.page.click('#nav-splits');
        await B.page.click('text=💸 רשום תשלום בינינו');
        assert.match(await B.page.textContent('.overlay .sx-owe'), /אתם חייבים לנועה ואלון/);
        assert.strictEqual(await B.page.inputValue('.overlay [data-el=amt]'), '', 'amount starts empty');
        await B.page.click('.overlay .sx-fill');
        assert.strictEqual(await B.page.inputValue('.overlay [data-el=amt]'), '100');
        await B.page.click('.overlay [data-act=ok]');
        await settle(B, A);
        assert.match(await balText(A), /מאיה ודן חייבים לנועה ואלון/, 'not counted before it is confirmed');
        await A.page.click('#nav-splits');
        assert.match(await A.page.textContent('.sx-pend'), /⏳ מאיה ודן רשמו: העבירו לכם/);
        await A.page.click('.sx-pend >> text=✅ קיבלנו');
        await settle(A, B);
        assert.strictEqual(await balText(A), 'מאוזן'); assert.strictEqual(await balText(B), 'מאוזן');
        assert.deepStrictEqual(await st(B, () => splitNet()), []); assert.deepStrictEqual(await st(A, () => splitNet()), []);
        // a second payment that did not arrive
        await B.page.evaluate(() => sxPayDialog());
        await B.page.fill('.overlay [data-el=amt]', '20');
        await B.page.click('.overlay [data-act=ok]');
        await settle(B, A);
        await A.page.evaluate(() => renderSyncSettle());
        await A.page.click('.sx-pend >> text=❗ לא קיבלנו');
        await settle(A, B);
        await B.page.evaluate(() => renderSyncSettle());
        assert.match(await B.page.textContent('#sx-list'), /❗ לא התקבל/);
        assert.strictEqual(await balText(A), 'מאוזן', 'a payment that was not received does not count');
        assert.strictEqual(await balText(A), await balText(B));
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('offline queue: changes wait, then go up once (no duplicates)', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        A.net.blocked = true;
        await addShared(A, 10, 'קפה');
        await addShared(A, 12, 'מאפה');
        await sync(A);
        const q = await st(A, () => ({ n: appData.sync.queue.length, txt: (renderSyncSettle(), document.getElementById('sx-status').textContent) }));
        assert.ok(q.n >= 2, 'queued: ' + q.n); assert.match(q.txt, /⏳ .*שינויים ממתינים לשליחה · אין חיבור/);
        await A.page.reload({ waitUntil: 'load' });                     // the queue is kept on the phone
        await A.page.waitForFunction(() => typeof appData === 'object' && appData.sync);
        assert.ok(await st(A, () => appData.sync.queue.length) >= 2);
        A.net.blocked = false;
        await settle(A, B);
        await sync(A);                                                  // again: nothing new goes up
        const g = await st(A, () => appData.sync.groupId);
        const rows = (await srv.db.prepare('SELECT ct FROM ops WHERE group_id = ?').bind(g).all()).results.length;
        const items = await sxItems(B);
        assert.deepStrictEqual(items.filter(i => i.k === 'expense').map(i => i.amt).sort((x, y) => x - y), [10, 12], 'B has both, once');
        assert.strictEqual(await st(A, () => appData.sync.queue.length), 0);
        assert.strictEqual(rows, 5, 'party ×2, trip, two expenses: nothing twice');   // A: party + trip + 2 expenses; B: party
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('leave group; 401 (group removed) ends sync and keeps the history', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        await addShared(A, 50, 'רכבת');
        await settle(A, B);
        await B.page.click('#nav-settings'); await B.page.evaluate(() => setSecOpen('who', { scroll: false }));
        await B.page.click('#sync-area >> text=🚪 עזוב את הקבוצה');
        await B.page.click('.overlay [data-act=ok]');
        await B.page.waitForFunction(() => appData.sync.ended === 'left');
        const b = await st(B, () => ({ tok: !!appData.sync.token, key: !!appData.sync.key, kept: appData.expenses.filter(e => e.sxm).length, txt: document.getElementById('sync-area').textContent }));
        assert.deepStrictEqual([b.tok, b.key, b.kept], [false, false, 1], 'history stays, read-only');
        assert.match(b.txt, /עזבתם את הקבוצה/);
        await settle(A);
        assert.match(await st(A, () => document.getElementById('sync-area').textContent), /מאיה ודן\s*עזבו/);
        // the group is removed on the server (expired): A's next sync gets 401
        const g = await st(A, () => appData.sync.groupId);
        await srv.db.prepare('UPDATE groups SET expires_at = ? WHERE id = ?').bind(Date.now() - 1000, g).run();
        await sync(A);
        await A.page.waitForSelector('.overlay >> text=הקבוצה הסתיימה או הוסרה');
        const a = await st(A, () => ({ ended: appData.sync.ended, tok: !!appData.sync.token, exp: appData.expenses.filter(e => e.note === 'רכבת').length, status: sxStatus(appData.sync) }));
        assert.deepStrictEqual(a, { ended: 'removed', tok: false, exp: 1, status: '⚠️ הקבוצה הסתיימה · לקריאה בלבד' });
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('backup has no token or key; restored phone loads and re-pairs as our second phone', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      let R;
      try {
        await addShared(B, 40, 'סופר');
        await settle(B, A);
        await A.page.click('#nav-settings'); await A.page.evaluate(() => setSecOpen('data', { scroll: false }));
        const [dl] = await Promise.all([A.page.waitForEvent('download'), A.page.click('#ss-data-panel >> text=ייצוא נתונים (JSON)')]);
        const file = path.join(os.tmpdir(), 'yudale_sx_' + process.pid + '.json');
        await dl.saveAs(file);
        const raw = fs.readFileSync(file, 'utf8'), parsed = JSON.parse(raw);
        const tok = await st(A, () => [appData.sync.token, appData.sync.key]);
        assert.ok(parsed.sync && parsed.sync.groupId, 'the sync state is in the backup');
        assert.strictEqual(parsed.expenses.filter(e => e.sxm).length, 1, 'the copy of B\'s expense is in the file: ' + JSON.stringify(parsed.expenses.map(e => e.note)) + ' A: ' + JSON.stringify(await st(A, () => appData.expenses.map(e => e.note + ':' + !!e.sxm))));
        assert.ok(!('token' in parsed.sync) && !('key' in parsed.sync), 'no token / key fields');
        assert.ok(!raw.includes(tok[0]) && !raw.includes(tok[1]), 'the secrets appear nowhere in the file');
        // a new phone: import the backup
        R = await phone(base, srv, { seed: { tripTracker_installTipDismissed: '1' } });
        await R.page.click('#nav-settings'); await R.page.evaluate(() => setSecOpen('data', { scroll: false }));
        await R.page.setInputFiles('#import-file', file);
        await R.page.waitForSelector('.overlay [data-act=ok]');
        await R.page.click('.overlay [data-act=ok]');
        await R.page.waitForTimeout(400);
        const r = await st(R, () => ({ g: appData.sync && appData.sync.groupId, tok: !!(appData.sync && appData.sync.token), mat: appData.expenses.filter(e => e.sxm).length, status: sxStatus(appData.sync) }));
        assert.strictEqual(r.tok, false); assert.strictEqual(r.mat, 1, 'history loads'); assert.match(r.status, /🔐/);
        await R.page.evaluate(() => setSecOpen('who', { scroll: false }));
        assert.match(await R.page.textContent('#sync-area'), /📱 הוסף טלפון שני שלנו/);
        // A makes a device invite; the restored phone joins it into the same trip
        const link = await openInvite(A, { kind: 'device' });
        await R.page.goto(base + 'index.html' + hashOf(link));
        await R.page.waitForSelector('.overlay [data-act=ok]', { timeout: 15000 });
        assert.match(await R.page.textContent('.overlay .dialog'), /הטלפון הזה יצטרף אל/);
        assert.strictEqual(await R.page.$('.overlay [data-el=name]'), null, 'no name asked for our own second phone');
        assert.ok(await R.page.isChecked('.overlay input[name=sx-trip][value="0"]'), 'the restored trip is picked');
        await R.page.click('.overlay [data-act=ok]');
        await R.page.waitForFunction(() => appData.sync && appData.sync.token);
        await settle(R, A, B);
        const rr = await st(R, () => ({ party: appData.sync.partyId, me: appData.settings.me, mat: appData.expenses.filter(e => e.sxm).length }));
        assert.strictEqual(rr.party, await st(A, () => appData.sync.partyId), 'same couple'); assert.strictEqual(rr.me, 'נועה ואלון'); assert.strictEqual(rr.mat, 1);
        assert.strictEqual(await balText(R), await balText(A));
        noErrors(A, B, R);
      } finally { await closeAll(A, B, R); }
    }),
    T('three couples, each phone with its own rates; our second phone', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      let C, A2;
      try {
        const l = await openInvite(A, {});
        C = await joinLink(base, srv, l, { seed: tripSeed({ ilsRate: 4.2 }), name: 'רוני וגיל', trip: 0 });
        await A.page.evaluate(() => document.querySelectorAll('body > .overlay').forEach(o => o.remove()));
        const l2 = await openInvite(A, { kind: 'device' });
        A2 = await joinLink(base, srv, l2, { seed: tripSeed({ ilsRate: 3.5 }), trip: 0 });
        await A.page.evaluate(() => document.querySelectorAll('body > .overlay').forEach(o => o.remove()));
        await settle(A, B, C, A2);
        // C pays €90 for all three couples (group mode: everyone ticked)
        await addShared(C, 90, 'שייט');
        await settle(C, A, B, A2);
        const bal = [await balText(A), await balText(B), await balText(C), await balText(A2)];
        assert.ok(bal.every(x => x === bal[0]), 'one balance on every phone: ' + bal.join(' / '));
        assert.match(bal[0], /נועה ואלון חייבים לרוני וגיל/); assert.match(bal[0], /מאיה ודן חייבים לרוני וגיל/);
        const ils = async (p, rate) => p.page.evaluate(r => { const e = appData.expenses.find(x => x.note === 'שייט'); return { mine: myAmt(e), ils: Math.round(expIls(e, myAmt(e)) * 100) / 100, want: Math.round(myAmt(e) * r * feeFor(e.payment, e.currency) * 100) / 100 }; }, rate);   // the payer's card fee only on the payer's phone
        for (const [p, r] of [[A, 4], [B, 3.8], [C, 4.2], [A2, 3.5]]) { const x = await ils(p, r); assert.strictEqual(x.mine, 30); assert.strictEqual(x.ils, x.want, 'converted at the phone\'s own rate'); }
        // our second phone sees A's expense as ours (read-only there), with the same share
        await addShared(A, 60, 'ארוחת צהריים');
        await settle(A, A2, B, C);
        const a2 = await st(A2, () => { const e = appData.expenses.find(x => x.note === 'ארוחת צהריים'); return { sxm: !!e.sxm, mine: myAmt(e), net: splitNet().map(n => n.person + ':' + n.total).sort() }; });
        assert.deepStrictEqual([a2.sxm, a2.mine], [true, 20]);
        assert.deepStrictEqual(a2.net, await st(A, () => splitNet().map(n => n.person + ':' + n.total).sort()), 'both our phones show the same debts');
        await A2.page.evaluate(() => editExpense(appData.expenses.find(x => x.note === 'ארוחת צהריים').id));
        assert.match(await A2.page.textContent('.overlay .dialog'), /נרשם בטלפון השני שלכם/);
        noErrors(A, B, C, A2);
      } finally { await closeAll(A, B, C, A2); }
    }),
    T('429 and timeouts never block the app; a longer trip extends the server expiry', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        // rate limited: the status says so, the app keeps working, a later sync goes through
        const opsUrl = u => u.href.startsWith(srv.base) && /\/ops/.test(u.pathname);
        await A.ctx.route(opsUrl, r => r.fulfill({ status: 429, headers: { 'retry-after': '30', 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"error":"rate_limited","message":"x"}' }));
        await addShared(A, 16, 'חטיף');
        await sync(A);
        assert.match(await st(A, () => (renderSyncSettle(), document.getElementById('sx-status').textContent)), /יותר מדי ניסיונות/);
        assert.ok(await st(A, () => appData.sync.queue.length) >= 1, 'kept in the queue');
        await A.ctx.unroute(opsUrl);
        await settle(A, B);
        assert.strictEqual(await st(A, () => appData.sync.queue.length), 0);
        assert.ok(await st(B, () => appData.expenses.some(e => e.sxm && e.note === 'חטיף')));
        assert.match(await st(A, () => (renderSyncSettle(), document.getElementById('sx-status').textContent)), /🔄 מסונכרן · לפני דקה/);
        // the trip end moves 30 days later: the group's expiry follows (trip end + 90 days)
        const g = await st(A, () => appData.sync.groupId);
        const before = (await srv.db.prepare('SELECT expires_at FROM groups WHERE id = ?').bind(g).first()).expires_at;
        await A.page.evaluate(() => { appData.settings.plannedTo = (d => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + 30); return dateToIso(x); })(appData.settings.plannedTo); saveData(); });
        await sync(A);
        const after = (await srv.db.prepare('SELECT expires_at FROM groups WHERE id = ?').bind(g).first()).expires_at;
        assert.ok(after - before > 29 * 86400000, `expiry moved by ${((after - before) / 86400000).toFixed(1)} days`);
        const end = await st(A, () => isoToDate(tripRange().end).getTime());
        assert.ok(Math.abs(after - (end + 91 * 86400000)) < 86400000, 'trip end + 90 days');
        // a hanging request: the UI stays usable while it waits
        await A.ctx.route(u => u.href.startsWith(srv.base), () => { /* never answered */ });
        const t0 = Date.now();
        A.page.evaluate(() => syncNow({ manual: true })).catch(() => {});
        await A.page.click('#nav-home');
        await A.page.fill('#inp-amount', '5');
        assert.ok(Date.now() - t0 < 3000, 'the app answers while a sync hangs');
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('old trips without sync: nothing changes', async ({ base, srv }) => {
      const p = await phone(base, srv, { seed: require('./fixtures/trip_fixture').storage });
      try {
        const x = await st(p, () => ({ sync: 'sync' in appData, sx: appData.expenses.some(e => e.sx || e.sxm) || appData.splits.some(s => s.sx), stored: /"sync"|"sx/.test(localStorage.getItem(STORAGE_KEY)),
          sum: document.getElementById('ss-who-sum').textContent, card: document.getElementById('sync-settle').hidden }));
        assert.deepStrictEqual(x, { sync: false, sx: false, stored: false, sum: x.sum, card: true });
        assert.ok(!/מסונכרן/.test(x.sum));
        await p.page.waitForTimeout(800);
        noErrors(p);
      } finally { await p.close(); }
    }),
    T('layout: light/dark at 360/412, contrast, no overflow; screenshots', async ({ base, srv }) => {
      const notes = [];
      for (const dark of [false, true]) for (const width of [360, 412]) {
        const shots = dark && width === 412;
        const { A, B } = await pairTwo(base, srv, { dark, width, dsf: shots ? 2 : 1 });
        let C;
        try {
          await addShared(A, 64, 'ארוחת דגים');
          await addShared(B, 18, 'מוזיאון');
          await settle(A, B);
          await B.page.evaluate(() => sxPayDialog());
          await B.page.fill('.overlay [data-el=amt]', '20');
          await B.page.click('.overlay [data-act=ok]');
          await settle(B, A);
          await B.page.evaluate(() => { const it = Object.values(appData.sync.items).find(i => i.k === 'expense' && i.by !== appData.sync.partyId); sxFlag(it.id, true); });
          await settle(B, A);
          // the synced settlements on A
          await A.page.click('#nav-splits');
          await A.page.evaluate(() => { appData.sync.seenSeq = 0; persist(); sxSeenOnOpen(); });
          await noHorizontalOverflow(A.page, `settle ${width}${dark ? ' dark' : ''}`);
          for (const sel of ['#sx-status', '.sx-badge', '.sx-bl', '.sx-pend', '.sx-tag.new', '.sx-tag.flag', '#sx-list .exp-meta']) {
            const c = await contrastOf(A.page, sel);
            assert.ok(c >= 4.5, `${sel} contrast ${c.toFixed(2)} @${width}${dark ? ' dark' : ''}`);
          }
          if (shots) notes.push((await shot(A.page, 'sync_settle_v79.png')) ? 'sync_settle_v79.png' : 'settle shot skipped');
          // the pairing QR
          const link = await openInvite(A, {});
          await noHorizontalOverflow(A.page, `qr ${width}${dark ? ' dark' : ''}`);
          for (const sel of ['.overlay .sx-timer', '.overlay .sx-note', '.overlay .sx-seen']) {
            const c = await contrastOf(A.page, sel);
            assert.ok(c >= 4.5, `${sel} contrast ${c.toFixed(2)}`);
          }
          const qrBox = await A.page.evaluate(() => { const r = document.querySelector('.overlay .sx-qr').getBoundingClientRect(); return [r.width, r.height]; });
          assert.ok(qrBox[0] >= 200 && Math.abs(qrBox[0] - qrBox[1]) < 2, 'square QR ' + qrBox);
          if (shots) notes.push((await shot(A.page, 'sync_pair_v79.png')) ? 'sync_pair_v79.png' : 'pair shot skipped');
          // the join sheet on a third couple's phone
          C = await phone(base, srv, { seed: tripSeed({ name: 'ליסבון' }), hash: hashOf(link), dark, width, dsf: shots ? 2 : 1 });
          await C.page.waitForSelector('.overlay [data-act=ok]', { timeout: 15000 });
          await C.page.fill('.overlay [data-el=name]', 'רוני וגיל');
          await noHorizontalOverflow(C.page, `join ${width}${dark ? ' dark' : ''}`);
          for (const sel of ['.overlay .sx-amber', '.overlay .sx-priv', '.overlay .sx-trip', '.overlay .sx-txt']) {
            const c = await contrastOf(C.page, sel);
            assert.ok(c >= 4.5, `${sel} contrast ${c.toFixed(2)}`);
          }
          if (shots) notes.push((await shot(C.page, 'sync_join_v79.png')) ? 'sync_join_v79.png' : 'join shot skipped');
          // settings area
          await A.page.evaluate(() => document.querySelectorAll('body > .overlay').forEach(o => o.remove()));
          await A.page.click('#nav-settings'); await A.page.evaluate(() => setSecOpen('who', { scroll: false }));
          await noHorizontalOverflow(A.page, `settings ${width}${dark ? ' dark' : ''}`);
          for (const sel of ['#sync-area .sx-priv', '#sync-area .sx-seen', '#sync-area .sx-txt', '#sync-area .sx-leave']) {
            const c = await contrastOf(A.page, sel);
            assert.ok(c >= 4.5, `${sel} contrast ${c.toFixed(2)}`);
          }
          noErrors(A, B, C);
        } finally { await closeAll(A, B, C); }
      }
      return notes.join(', ');
    }),
    T('sync server shut down', async ({ srv }) => { await srv.close(); srvP = null; return 'closed'; }),
  ],
};
