// v79 🔗 קיזוז משותף: regression checks for the e2e findings on the unreleased v79 (UX F-01…F-05, security S1…S9, and the
// payment-removal product decision). Phones = browser contexts against the real yudale-sync Worker run locally (sync_lib.js).
// Made-up names only.
'use strict';
const { webcrypto } = require('crypto');
const { assert } = require('./lib');
const { tripSeed, phone, st, sync, settle, closeAll, noErrors, openInvite, hashOf, joinLink, pairTwo, addShared, balText, T, clearOv, stopServer } = require('./sync_lib');

// ---- crafted ops (what a modified phone could upload with a valid member token) ----
const b64 = u => Buffer.from(u).toString('base64url');
async function encOps(g, keyB64, events) {
  const key = await webcrypto.subtle.importKey('raw', Buffer.from(keyB64, 'base64url'), { name: 'AES-GCM' }, false, ['encrypt']);
  const ops = [];
  for (const ev of events) {
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const ct = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: Buffer.from(g) }, key, Buffer.from(JSON.stringify(ev)));
    ops.push({ clientId: 'c' + Math.random().toString(36).slice(2, 12), iv: b64(iv), ct: b64(new Uint8Array(ct)) });
  }
  return ops;
}
async function post(srv, path, body, token, ip = '10.77.' + (Math.random() * 250 | 0) + '.' + (Math.random() * 250 | 0)) {
  const res = await fetch(srv.base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
  let data = null; try { data = await res.json(); } catch (_) {}
  return { status: res.status, data };
}
const creds = p => st(p, () => ({ g: appData.sync.groupId, t: appData.sync.token, k: appData.sync.key, me: appData.sync.partyId }));
// a third couple that joins through the API only (no phone): returns its token and party id
async function apiCouple(srv, A, name) {
  const a = await creds(A);
  const inv = await post(srv, `/v1/groups/${a.g}/invites`, { kind: 'party' }, a.t);
  const j = await post(srv, '/v1/join', { code: inv.data.code });
  assert.strictEqual(j.status, 201, JSON.stringify(j.data));
  const r = await post(srv, `/v1/groups/${a.g}/ops`, { ops: await encOps(a.g, a.k, [{ v: 1, id: 'p:' + j.data.partyId, k: 'party', by: j.data.partyId, at: Date.now(), d: { name } }]) }, j.data.deviceToken);
  assert.strictEqual(r.status, 200);
  return { token: j.data.deviceToken, party: j.data.partyId, g: a.g, k: a.k };
}
const errorsBut = (p, re) => p.errors.filter(e => !re.test(e));
// window.__full = true: every write of the open trip fails like a full phone (QuotaExceededError)
const FULL = () => {
  if (window.__origSet) return;
  window.__origSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (k === STORAGE_KEY && window.__full) throw new DOMException('quota exceeded (test)', 'QuotaExceededError');
    return window.__origSet.call(this, k, v);
  };
};

module.exports = {
  name: 'sync fixes',
  tests: [
    T('F-01 cancel on the join sheet leaves no phantom couple; old phantom state is cleaned on load', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      let X;
      try {
        const link = await openInvite(A, {});                       // A's QR dialog stays open and polls
        X = await phone(base, srv, { seed: tripSeed(), hash: hashOf(link) });
        await X.page.waitForSelector('.overlay [data-act=cancel]', { timeout: 15000 });
        await sync(A);                                               // A sees the joined phone while the sheet is open
        assert.ok(!(await st(A, () => appData.settings.people)).includes('זוג חדש'), 'a couple without its name is never a name to split with');
        await X.page.click('.overlay [data-act=cancel]');
        await X.page.waitForTimeout(600);
        await settle(A, B);
        await A.page.waitForSelector('.overlay >> text=ההצטרפות בוטלה', { timeout: 12000 });
        for (const p of [A, B]) {
          const x = await st(p, () => ({ names: Object.values(sxNames(appData.sync)), parties: sxParties(appData.sync).map(q => q.name), people: appData.settings.people }));
          assert.deepStrictEqual(x.names.slice().sort(), ['מאיה ודן', 'נועה ואלון'].sort(), 'names: ' + JSON.stringify(x));
          assert.deepStrictEqual(x.parties.slice().sort(), ['מאיה ודן', 'נועה ואלון'].sort());
          assert.ok(!x.people.includes('זוג חדש'));
        }
        assert.strictEqual(await st(X, () => !!appData.sync), false, 'the cancelled phone is not attached');
        await clearOv(A);
        await addShared(A, 30, 'אחרי ביטול');                        // a real partner: the shared expense is saved
        await settle(A, B);
        assert.strictEqual(await balText(A), await balText(B), 'one balance on both phones');
        assert.match(await balText(A), /^מאיה ודן חייבים לנועה ואלון/);
        // phantom state saved by the earlier v79 build: "זוג חדש" in the names → removed on load (nothing uses it)
        await A.page.evaluate(() => { appData.settings.people.push('זוג חדש'); localStorage.setItem(STORAGE_KEY, JSON.stringify(appData)); });
        await A.page.reload({ waitUntil: 'load' });
        await A.page.waitForFunction(() => typeof appData === 'object' && appData && appData.sync);
        assert.ok(!(await st(A, () => appData.settings.people)).includes('זוג חדש'), 'phantom name cleaned on load');
        await addShared(A, 10, 'אחרי טעינה');
        noErrors(A, B, X);
      } finally { await closeAll(A, B, X); }
    }),
    T('F-02 a late joiner sees every item already in the group (expenses, payments, flags) with the same balance', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      let C;
      try {
        await addShared(A, 80, 'ארוחת ערב');
        await addShared(B, 40, 'מוזיאון');
        await addShared(A, 30, 'נמחקה');
        await settle(A, B);
        await A.page.evaluate(() => deleteExpense(appData.expenses.find(e => e.note === 'נמחקה').id));
        await A.page.click('.overlay [data-act=ok]');
        await B.page.evaluate(() => sxPayDialog());
        await B.page.fill('.overlay [data-el=amt]', '10');
        await B.page.click('.overlay [data-act=ok]');
        await settle(B, A);
        await A.page.evaluate(() => { const it = Object.values(appData.sync.items).find(i => i.k === 'payment'); sxConfirmPay(it.id, true); });
        await B.page.evaluate(() => { const it = Object.values(appData.sync.items).find(i => i.k === 'expense' && i.by !== appData.sync.partyId && !i.del); sxFlag(it.id, true); });
        await settle(A, B);
        const l = await openInvite(A, {});
        C = await joinLink(base, srv, l, { seed: tripSeed({ name: 'אילנה' }), name: 'רוני וגיל', trip: 0 });
        await clearOv(A);
        await settle(A, B, C);
        await C.page.click('#nav-splits');
        const c = await st(C, () => ({ rows: [...document.querySelectorAll('#sx-list > .sx-item')].map(r => r.querySelector('.exp-title').textContent),
          metas: [...document.querySelectorAll('#sx-list .exp-meta')].map(m => m.textContent).join(' | '), flags: document.querySelectorAll('#sx-list .sx-tag.flag').length }));
        assert.deepStrictEqual(c.rows.length, 3, 'two live expenses and the payment: ' + JSON.stringify(c.rows));
        assert.ok(c.rows.includes('ארוחת ערב') && c.rows.includes('מוזיאון') && c.rows.some(r => /העבירו/.test(r)), JSON.stringify(c.rows));
        assert.ok(!c.rows.includes('נמחקה'), 'a deleted item is not listed');
        assert.match(c.metas, /לא כולל אותנו/); assert.match(c.metas, /✅ התקבל/);
        assert.strictEqual(c.flags, 1, 'the flag is shown to the late joiner');
        const bals = [await balText(A), await balText(B), await balText(C)];
        assert.ok(bals.every(b => b === bals[0]), 'one balance: ' + bals.join(' / '));
        // a new expense for everyone: C's own list has it with C's share
        await addShared(A, 90, 'שייט לכולם');
        await settle(A, B, C);
        const ce = await st(C, () => appData.expenses.filter(e => e.sxm).map(e => [e.note, myAmt(e)]));
        assert.deepStrictEqual(ce, [['שייט לכולם', 30]]);
        noErrors(A, B, C);
      } finally { await closeAll(A, B, C); }
    }),
    T('F-03 / F-05 after leaving: 🤝 is off with a reason, nothing is queued; status says "עזבתם"', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        await B.page.click('#nav-settings'); await B.page.evaluate(() => setSecOpen('who', { scroll: false }));
        await B.page.click('#sync-area >> text=🚪 עזוב את הקבוצה');
        await B.page.click('.overlay [data-act=ok]');
        await B.page.waitForFunction(() => appData.sync.ended === 'left');
        assert.strictEqual(await st(B, () => sxStatus(appData.sync)), '🚪 עזבתם את הקבוצה · לקריאה בלבד');
        await B.page.click('#nav-home');
        await B.page.fill('#inp-amount', '33'); await B.page.fill('#inp-note', 'אחרי העזיבה');
        const t = await st(B, () => { const b = document.querySelector('#share-box [data-sh=toggle]'); return { disabled: b.disabled, note: document.querySelector('#share-box .share-note').textContent }; });
        assert.strictEqual(t.disabled, true);
        assert.match(t.note, /עזבתם את הקבוצה של הקיזוז המשותף, ולכן בטיול הזה אי אפשר לסמן הוצאה משותפת חדשה/);
        await B.page.evaluate(() => { shareSt = { on: true, partner: 'נועה ואלון', repaid: 'no' }; });   // even a share left on in the form
        await B.page.click('#save-exp-btn');
        const b = await st(B, () => ({ e: appData.expenses.filter(e => e.note === 'אחרי העזיבה').map(e => !!e.shared), q: appData.sync.queue.length, splits: appData.splits.filter(x => !x.sxd).length }));
        assert.deepStrictEqual(b, { e: [false], q: 0, splits: 0 });
        // the group ended (expired) on A: same, with the "ended" wording
        const g = await st(A, () => appData.sync.groupId);
        await srv.db.prepare('UPDATE groups SET expires_at = ? WHERE id = ?').bind(Date.now() - 1000, g).run();
        await sync(A);
        await clearOv(A);
        assert.strictEqual(await st(A, () => sxStatus(appData.sync)), '⚠️ הקבוצה הסתיימה · לקריאה בלבד');
        await A.page.click('#nav-home');
        assert.match(await st(A, () => document.querySelector('#share-box .share-note').textContent), /הקבוצה של הקיזוז המשותף הסתיימה/);
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('F-04 QR dialog with the phone clock 11 minutes ahead: no error, countdown from 10:00, a join still shows up', async ({ base, srv }) => {
      const A = await phone(base, srv, { seed: tripSeed() });
      let B;
      try {
        await A.page.evaluate(() => { const real = Date.now.bind(Date), off = 11 * 60000; Date.now = () => real() + off; });
        const link = await openInvite(A, { name: 'נועה ואלון' });
        assert.match(await A.page.textContent('.overlay [data-el=timer]'), /^⏱️ בתוקף עוד (09:5\d|10:00)$/);
        B = await joinLink(base, srv, link, { seed: tripSeed(), name: 'מאיה ודן', trip: 0 });
        await A.page.waitForSelector('.overlay >> text=✓ הקוד נוצל', { timeout: 12000 });
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('S1 / S2 a failed save on the phone: nothing is uploaded; after reload one editable copy; then it goes up once', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        const g = await st(A, () => appData.sync.groupId);
        const count = async () => (await srv.db.prepare('SELECT COUNT(*) AS n FROM ops WHERE group_id = ?').bind(g).first()).n;
        const n0 = await count();
        await A.page.evaluate(FULL);
        await A.page.click('#nav-home');
        await A.page.fill('#inp-amount', '44'); await A.page.fill('#inp-note', 'זיכרון מלא');
        await A.page.click('#share-box [data-sh=toggle]');
        await A.page.evaluate(() => { window.__full = true; });
        await A.page.click('#save-exp-btn');
        await A.page.waitForTimeout(700);                           // the app's own upload timer runs
        await sync(A);
        assert.strictEqual(await count(), n0, 'nothing went up while the phone could not save');
        const a = await st(A, () => ({ sx: appData.expenses.filter(e => e.note === 'זיכרון מלא').map(e => e.sx || null), q: appData.sync.queue.length, err: sxRt.err, dlg: !!document.querySelector('.overlay') && document.querySelector('.overlay').textContent }));
        assert.deepStrictEqual(a.sx, [null], 'no sync id kept in memory that the phone could not store');
        assert.strictEqual(a.q, 0); assert.match(a.err, /הזיכרון בטלפון מלא/); assert.match(a.dlg, /אין מקום לשמור בטלפון/);
        // space again: one upload, one copy everywhere
        await A.page.evaluate(() => { window.__full = false; saveData(); });
        await settle(A, B);
        assert.strictEqual(await count(), n0 + 1);
        assert.strictEqual(await st(B, () => appData.expenses.filter(e => e.note === 'זיכרון מלא' && e.sxm).length), 1);
        // a sync id lost after the upload (the old failure): linked back to the same expense, never a read-only copy
        await A.page.evaluate(() => { const e = appData.expenses.find(x => x.note === 'זיכרון מלא'); const id = e.sx; delete e.sx; appData.sync.own = appData.sync.own.filter(x => x !== id); localStorage.setItem(STORAGE_KEY, JSON.stringify(appData)); });
        await A.page.reload({ waitUntil: 'load' });
        await A.page.waitForFunction(() => typeof appData === 'object' && appData && appData.sync);
        await settle(A, B);
        const r = await st(A, () => appData.expenses.filter(e => e.note === 'זיכרון מלא').map(e => ({ sxm: !!e.sxm, pay: e.payment, sx: !!e.sx, mine: myAmt(e) })));
        assert.strictEqual(r.length, 1, JSON.stringify(r)); assert.strictEqual(r[0].sxm, false, 'the author\'s own expense stays editable'); assert.notStrictEqual(r[0].pay, 'קיזוז משותף');
        assert.strictEqual(r[0].mine, 22);
        assert.strictEqual(await count(), n0 + 1, 'not uploaded again');
        assert.strictEqual(await st(B, () => appData.expenses.filter(e => e.note === 'זיכרון מלא').length), 1);
        assert.deepStrictEqual(errorsBut(A, /quota|QuotaExceeded/i), []); noErrors(B);
      } finally { await closeAll(A, B); }
    }),
    T('S3 importing a file with a sync block never attaches the phone to that group', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      let V;
      try {
        const a = await creds(A);
        const data = JSON.parse(tripSeed({ name: 'קובץ' }).japanTrackerData_v4);
        data.sync = { groupId: a.g, deviceId: 'dev12345678', partyId: a.me, token: a.t, key: a.k, items: {}, queue: [], devices: [], pre: [], own: [] };
        V = await phone(base, srv, { seed: tripSeed() });
        const reqs = [];
        V.page.on('request', r => { if (r.url().includes('/v1/groups/' + a.g)) reqs.push(r.url()); });
        await V.page.evaluate(t => importData({ target: { files: [new File([t], 'trip.json', { type: 'application/json' })], value: '' } }), JSON.stringify(data));
        await V.page.waitForSelector('.overlay [data-act=ok]'); await V.page.click('.overlay [data-act=ok]');
        await V.page.waitForTimeout(500);
        await sync(V);
        const v = await st(V, () => ({ tok: !!(appData.sync && appData.sync.token), key: !!(appData.sync && appData.sync.key), active: sxActive(appData.sync) }));
        assert.deepStrictEqual(v, { tok: false, key: false, active: false });
        // the all-trips backup format too (open trip and a trip inside the list)
        const all = { ...data, allTrips: { format: await st(V, () => ALL_TRIPS_FORMAT), v: 1, trips: [{ id: 'trip-x1', title: 'x', data: { ...data, settings: { ...data.settings, tripId: 'trip-x1' } } }] } };
        await V.page.evaluate(t => importData({ target: { files: [new File([t], 'all.json', { type: 'application/json' })], value: '' } }), JSON.stringify(all));
        await V.page.waitForSelector('.overlay [data-act=ok]'); await V.page.click('.overlay [data-act=ok]');
        await V.page.waitForTimeout(500);
        await sync(V);
        const v2 = await V.page.evaluate(([t, k]) => ({ open: !!(appData.sync && (appData.sync.token || appData.sync.key)), list: readTrips().some(x => x.json.includes(t) || x.json.includes(k)) }), [a.t, a.k]);
        assert.deepStrictEqual(v2, { open: false, list: false });
        assert.deepStrictEqual(reqs, [], 'no request to the group from the file');
        noErrors(A, B, V);
      } finally { await closeAll(A, B, V); }
    }),
    T('S4 shares and payments for a party id that is not in the group are ignored', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        const b = await creds(B);
        const ghost = 'GhostParty12';
        const day = new Date().toISOString();
        const r = await post(srv, `/v1/groups/${b.g}/ops`, { ops: await encOps(b.g, b.k, [
          { v: 1, id: 'gx1', k: 'expense', by: b.me, at: Date.now(), d: { amt: 30, cur: 'EUR', date: day, cat: 'אוכל', note: 'רפאים', payer: b.me, sh: { [b.me]: 0, [ghost]: 30 } } },
          { v: 1, id: 'gx2', k: 'payment', by: b.me, at: Date.now(), d: { from: b.me, to: ghost, amt: 5, cur: 'EUR', how: 'bit', date: day } },
          { v: 1, id: 'gx3', k: 'expense', by: ghost, at: Date.now(), d: { amt: 30, cur: 'EUR', date: day, cat: 'אוכל', note: 'רפאים 2', payer: ghost, sh: { [ghost]: 0, [b.me]: 30 } } },
        ]) }, b.t);
        assert.strictEqual(r.status, 200);
        await settle(A, B);
        for (const p of [A, B]) {
          assert.strictEqual(await balText(p), 'מאוזן', 'no line nobody can settle');
          assert.strictEqual(await st(p, () => appData.splits.filter(x => x.sxd).length + appData.expenses.filter(e => e.sxm && /רפאים/.test(e.note)).length), 0);
        }
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('S5 the op quota: a calm message, the phone keeps receiving; offline edits of one item go up once', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        // queue compaction: three edits of one expense while offline → one queued change
        A.net.blocked = true;
        await addShared(A, 10, 'קפה');
        await sync(A);
        for (const amt of ['12', '14', '16']) {
          await A.page.evaluate(() => editExpense(appData.expenses.find(x => x.note === 'קפה').id));
          await A.page.fill('.overlay [data-el=amt]', amt);
          await A.page.click('.overlay [data-act=ok]');
          await A.page.waitForTimeout(500);
          await sync(A);
        }
        const q = await st(A, () => appData.sync.queue.filter(x => x.ev.k === 'expense').map(x => x.ev.d.amt));
        assert.deepStrictEqual(q, [16], 'only the latest state waits');
        A.net.blocked = false;
        await settle(A, B);
        assert.strictEqual(await st(B, () => appData.expenses.find(e => e.note === 'קפה').amount), 16);
        // the server answers "your quota is full": the status says so calmly, B's new expense still arrives on A
        const opsPost = r => r.request().method() === 'POST' && /\/ops$/.test(new URL(r.request().url()).pathname);
        await A.ctx.route(u => u.href.startsWith(srv.base) && /\/ops$/.test(u.pathname), r => opsPost(r)
          ? r.fulfill({ status: 409, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: 'party_ops_limit', message: 'x', results: [] }) })
          : r.continue({ headers: { ...r.request().headers(), 'cf-connecting-ip': A.net.ip } }));
        await addShared(A, 20, 'מעל המכסה');
        await addShared(B, 18, 'מגיע בכל זאת');
        await settle(B, A);
        const a = await st(A, () => ({ txt: (renderSyncSettle(), document.getElementById('sx-status').textContent), got: appData.expenses.some(e => e.sxm && e.note === 'מגיע בכל זאת'), q: appData.sync.queue.length }));
        assert.match(a.txt, /הגעתם למספר השינויים המרבי שלכם בקבוצה \(2,000\)\. מה שכבר נשלח נשמר אצל כולם/);
        assert.ok(a.got, 'pulling goes on'); assert.ok(a.q >= 1, 'kept on the phone');
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('S8 a couple taking another couple\'s name gets the same label on every phone', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        const C = await apiCouple(srv, A, 'רון ותמר');
        await settle(A, B);
        const r = await post(srv, `/v1/groups/${C.g}/ops`, { ops: await encOps(C.g, C.k, [{ v: 1, id: 'p:' + C.party, k: 'party', by: C.party, at: Date.now() + 1000, d: { name: 'נועה ואלון' } }]) }, C.token);
        assert.strictEqual(r.status, 200);
        await settle(A, B);
        const la = await st(A, () => sxNames(appData.sync)), lb = await st(B, () => sxNames(appData.sync));
        assert.deepStrictEqual(la, lb, 'identical labels on A and B');
        const aMe = await st(A, () => appData.sync.partyId);
        assert.strictEqual(la[aMe], 'נועה ואלון', 'the couple whose name came first keeps it');
        assert.strictEqual(la[C.party], 'נועה ואלון (2)');
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('S9 a few thousand synced items: compact storage and fast merge', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        const r = await A.page.evaluate(() => {
          const s = appData.sync, me = s.partyId, other = Object.values(s.items).find(i => i.k === 'party' && i.by !== me).by;
          const before = localStorage.getItem(STORAGE_KEY).length, N = 3000;
          for (let i = 0; i < N; i++) { const id = 'load' + String(i).padStart(18, '0'); s.items[id] = { id, k: 'expense', by: other, at: Date.now() + i, d: { amt: 40 + i, cur: 'EUR', date: new Date(Date.now() - i * 60000).toISOString(), cat: 'אוכל', note: 'ארוחה ' + i, payer: other, sh: { [other]: 20, [me]: 20 + i } }, seq: 100 + i }; }
          const t0 = performance.now(); sxMaterialize(); const tm = performance.now() - t0;
          const t1 = performance.now(); persist(); const tp = performance.now() - t1;
          const stored = localStorage.getItem(STORAGE_KEY), o = JSON.parse(stored);
          return { per: (stored.length - before) / N, tm, tp, sxdStored: o.splits.filter(x => x.sxd).length, sxdMem: appData.splits.filter(x => x.sxd).length, v: Object.values(o.sync.items).some(i => 'v' in i) };
        });
        assert.ok(r.per < 650, 'chars per synced item: ' + r.per.toFixed(0));
        assert.ok(r.tm < 1500 && r.tp < 1500, `merge ${r.tm.toFixed(0)} ms, save ${r.tp.toFixed(0)} ms`);
        assert.strictEqual(r.sxdStored, 0, 'the settlement rows of shared items are not stored twice'); assert.strictEqual(r.sxdMem, 3000);
        assert.strictEqual(r.v, false);
        // after a reload they are rebuilt before the first screen
        await A.page.reload({ waitUntil: 'load' });
        await A.page.waitForFunction(() => typeof appData === 'object' && appData && appData.sync);
        assert.strictEqual(await st(A, () => appData.splits.filter(x => x.sxd).length), 3000);
        noErrors(A, B);
        return `${r.per.toFixed(0)} chars/item, merge ${r.tm.toFixed(0)} ms, save ${r.tp.toFixed(0)} ms (3,000 items)`;
      } finally { await closeAll(A, B); }
    }),
    T('confirmed payment: the payer\'s 🗑️ is a request; it counts until the receiver agrees (or refuses)', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        await addShared(A, 200, 'דירה');
        await settle(A, B);
        const pay = async amt => { await B.page.evaluate(() => sxPayDialog()); await B.page.fill('.overlay [data-el=amt]', String(amt)); await B.page.click('.overlay [data-act=ok]'); await settle(B, A);
          await A.page.evaluate(a => { const it = Object.values(appData.sync.items).find(i => i.k === 'payment' && i.d.amt === a); sxConfirmPay(it.id, true); }, amt); await settle(A, B); };
        await pay(50);
        assert.match(await balText(A), /מאיה ודן חייבים לנועה ואלון ⁦?€50/);
        // B deletes the confirmed payment: only a request, it still counts
        await B.page.click('#nav-splits');
        await B.page.click('#sx-list .del-btn');
        assert.match(await B.page.textContent('.overlay .dialog'), /כבר אישרו שקיבלו את התשלום/);
        await B.page.click('.overlay [data-act=ok]');
        await settle(B, A);
        assert.match(await balText(A), /€50/); assert.strictEqual(await balText(A), await balText(B));
        await A.page.click('#nav-splits'); await A.page.evaluate(() => renderSyncSettle());
        assert.match(await A.page.textContent('.sx-pend'), /מבקשים למחוק את התשלום שאישרתם/);
        // A refuses: it stays
        await A.page.click('.sx-pend >> text=❗ לא, הוא התקבל');
        await settle(A, B);
        assert.match(await balText(B), /€50/);
        await B.page.evaluate(() => renderSyncSettle());
        assert.match(await B.page.textContent('#sx-list'), /המחיקה לא אושרה/);
        // a second confirmed payment, removal agreed: it goes on both phones
        await pay(30);
        await B.page.evaluate(() => sxDeletePay(Object.values(appData.sync.items).find(i => i.k === 'payment' && i.d.amt === 30).id));
        await B.page.click('.overlay [data-act=ok]');
        await settle(B, A);
        await A.page.evaluate(() => renderSyncSettle());
        await A.page.click('.sx-pend >> text=✅ אשרו מחיקה');
        await settle(A, B, A, B);
        assert.match(await balText(A), /€50/, 'back to 100 owed minus 50'); assert.strictEqual(await balText(A), await balText(B));
        for (const p of [A, B]) assert.strictEqual(await st(p, () => Object.values(appData.sync.items).filter(i => i.k === 'payment' && i.d.amt === 30 && !i.del).length), 0, 'removed for everyone');
        // a modified phone deleting a confirmed payment directly: ignored by everyone
        const b = await creds(B);
        const it = await st(B, () => Object.values(appData.sync.items).find(i => i.k === 'payment' && i.d.amt === 50));
        const r = await post(srv, `/v1/groups/${b.g}/ops`, { ops: await encOps(b.g, b.k, [{ v: 1, id: it.id, k: 'payment', by: b.me, at: it.at + 5000, del: true, d: it.d }]) }, b.t);
        assert.strictEqual(r.status, 200);
        await settle(A);
        assert.match(await balText(A), /€50/, 'still counted on A');
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('sync server shut down', async () => { await stopServer(); return 'closed'; }),
  ],
};
