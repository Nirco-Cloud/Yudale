// v81 🔗 קיזוז משותף חדש: after leaving the group (or once it ended / was removed) a couple can start a new group in the same
// trip. The old group's items go (other couples' read-only copies, payments, flags); our own expenses stay exactly as they were,
// as ordinary expenses, and can be shared again. Nothing is lost when the new group can't be created. Made-up names only.
'use strict';
const fs = require('fs');
const path = require('path');
const { noHorizontalOverflow, contrastOf, assert } = require('./lib');
const { OUT, tripSeed, phone, st, settle, closeAll, noErrors, joinLink, pairTwo, addShared, balText, sxItems, shot, T, clearOv, stopServer } = require('./sync_lib');

const openWho = async p => { await p.page.click('#nav-settings'); await p.page.evaluate(() => setSecOpen('who', { scroll: false })); };
async function leave(p) {
  await openWho(p);
  await p.page.click('#sync-area >> text=🚪 עזוב את הקבוצה');
  await p.page.click('.overlay [data-act=ok]');
  await p.page.waitForFunction(() => appData.sync && appData.sync.ended === 'left');
  await clearOv(p);
}
// Settings → 👥 → 🔗 התחל קיזוז משותף חדש → (confirm) → (name) ; stop: 'confirm' | 'name' = tap ביטול there
async function restart(p, { stop, wait = true } = {}) {
  await openWho(p);
  await p.page.click('#sync-area [data-act=sx-restart]');
  await p.page.waitForSelector('.overlay [data-act=ok]');
  assert.strictEqual((await p.page.textContent('.overlay h3')).trim(), '🔗 קיזוז משותף חדש');
  assert.strictEqual((await p.page.textContent('.overlay p')).trim(), 'הפריטים מהקבוצה הקודמת יוסרו מהטיול הזה. הוצאות שרשמתם בעצמכם נשארות כהוצאות רגילות, ואפשר לסמן אותן שוב כמשותפות.');
  assert.strictEqual((await p.page.textContent('.overlay [data-act=ok]')).trim(), 'התחל');
  if (stop === 'confirm') { await p.page.click('.overlay [data-act=cancel]'); return null; }
  await p.page.click('.overlay [data-act=ok]');
  await p.page.waitForSelector('.overlay [data-el=name]');
  assert.ok(await p.page.inputValue('.overlay [data-el=name]'), 'our name is filled in');
  if (stop === 'name') { await p.page.click('.overlay [data-act=cancel]'); return null; }
  await p.page.click('.overlay [data-act=ok]');
  if (!wait) return null;
  await p.page.waitForSelector('.overlay .sx-qr[data-link]', { timeout: 15000 });   // the QR opens right away
  return p.page.getAttribute('.overlay .sx-qr', 'data-link');
}
// everything the phone stores about the trip (what must not change when a restart is cancelled or fails)
const stored = p => st(p, () => localStorage.getItem(STORAGE_KEY));
const ownView = p => st(p, () => appData.expenses.filter(e => !e.sxm).map(e => ({ id: e.id, amount: e.amount, currency: e.currency, payment: e.payment, note: e.note, date: e.date,
  shared: e.shared ? JSON.stringify(e.shared) : '', my: myAmt(e) })).sort((a, b) => a.id < b.id ? -1 : 1));
const leftovers = p => st(p, () => ({ sxm: appData.expenses.filter(e => e.sxm).length, sxd: appData.splits.filter(x => x.sxd).length,
  sxIds: appData.expenses.filter(e => e.sx).length + appData.splits.filter(x => x.sx).length }));
const totals = p => st(p, () => {
  const mine = {}; appData.expenses.forEach(e => { mine[e.currency] = Math.round(((mine[e.currency] || 0) + myAmt(e)) * 100) / 100; });
  return { mine, net: splitNet().map(n => n.person + ' ' + n.currency + ' ' + Math.round(n.total * 100) / 100).sort(), bal: JSON.stringify(appData.balances) };
});
const reports = p => st(p, () => buildCsv() + '\n' + buildHtmlReport({ details: true }) + '\n' + buildHtmlReport({ exec: true }));
const ovOk = p => p.page.evaluate(() => {   // the dialog fits the screen and nothing inside it sticks out
  const w = document.documentElement.clientWidth, d = document.querySelector('body > .overlay .dialog'), r = d.getBoundingClientRect(), bad = [];
  if (r.left < -1 || r.right > w + 1) bad.push('dialog ' + Math.round(r.left) + '..' + Math.round(r.right));
  d.querySelectorAll('*').forEach(el => { const q = el.getBoundingClientRect(); if (q.width && (q.left < r.left - 1 || q.right > r.right + 1)) bad.push(el.tagName + '.' + el.className); });
  return bad;
});

module.exports = {
  name: 'sync restart',
  tests: [
    T('restart after leave: old items gone from totals/reports, own expenses unchanged; a third phone pairs and syncs', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      let C;
      try {
        await addShared(A, 100, 'ארוחת ערב');
        await addShared(B, 60, 'מוזיאון');
        await settle(A, B);
        // B pays A €30 by ביט, A confirms
        await B.page.evaluate(() => sxPayDialog());
        await B.page.fill('.overlay [data-el=amt]', '30');
        await B.page.click('.overlay [data-act=ok]');
        await settle(B, A);
        await A.page.click('#nav-splits');
        await A.page.evaluate(() => renderSyncSettle());
        await A.page.click('.sx-pend >> text=✅ קיבלנו');
        await settle(A, B);
        await B.page.evaluate(() => { const it = Object.values(appData.sync.items).find(i => i.k === 'expense' && i.by !== appData.sync.partyId); sxFlag(it.id, true); });
        await settle(B, A);
        const own0 = await ownView(A), bal0 = (await totals(A)).bal;
        assert.ok((await leftovers(A)).sxm === 1 && (await leftovers(A)).sxd >= 1, 'the shared group is in use before leaving');
        assert.match(await reports(A), /מוזיאון/, 'the other couple\'s expense is in the reports before');
        const g0 = await st(A, () => appData.sync.groupId);

        await leave(A);
        assert.strictEqual(await A.page.textContent('#sync-area .sx-warn'), 'עזבתם את הקבוצה. מה שכבר נרשם נשאר לקריאה בלבד.', 'the explanation stays');
        const link = await restart(A);
        const a = await st(A, () => ({ g: appData.sync.groupId, ended: appData.sync.ended, act: sxActive(appData.sync), items: Object.keys(appData.sync.items).filter(k => !/^(p:|trip$)/.test(k)).length }));
        assert.ok(a.g !== g0 && a.ended === '' && a.act && a.items === 0, 'a fresh group: ' + JSON.stringify(a));
        assert.deepStrictEqual(await leftovers(A), { sxm: 0, sxd: 0, sxIds: 0 }, 'nothing from the old group, no old sync ids');
        assert.deepStrictEqual(await ownView(A), own0, 'own expenses unchanged (amount, payment, share, my part)');
        const t1 = await totals(A);
        assert.deepStrictEqual(t1, { mine: { EUR: 50 }, net: ['מאיה ודן EUR 50'], bal: bal0 }, 'totals: only our own expense; wallets unchanged');
        const rep = await reports(A);
        assert.ok(!/מוזיאון|תשלום בינינו|💸/.test(rep), 'old items are not in the CSV or the reports');
        assert.match(rep, /ארוחת ערב/);
        // after a reload: the same
        await clearOv(A);
        await A.page.reload({ waitUntil: 'load' });
        await A.page.waitForFunction(() => typeof appData === 'object' && appData && appData.sync && appData.sync.token);
        assert.deepStrictEqual(await leftovers(A), { sxm: 0, sxd: 0, sxIds: 0 });
        assert.deepStrictEqual(await totals(A), t1);
        // a third phone joins the new group with the couple name our expense carries: it is shared again
        C = await joinLink(base, srv, link, { seed: tripSeed({ ilsRate: 3.9, name: 'מדריד' }), name: 'מאיה ודן', trip: 0 });
        await settle(A, C);
        const ci = await sxItems(C);
        assert.deepStrictEqual(ci.filter(i => i.k === 'expense' && !i.del).map(i => i.amt), [100], 'our own expense went up to the new group, once');
        await addShared(C, 40, 'גלידה');
        await settle(C, A);
        assert.strictEqual(await balText(A), await balText(C), 'one balance on both phones');
        assert.match(await balText(A), /מאיה ודן חייבים לנועה ואלון/);
        assert.strictEqual(await st(A, () => appData.expenses.filter(e => e.sxm).map(e => e.note).join()), 'גלידה');
        assert.ok(!/מוזיאון/.test(await reports(A)));
        assert.strictEqual(await st(B, () => appData.sync.groupId), g0, 'B is untouched (still the old group)');
        noErrors(A, B, C);
      } finally { await closeAll(A, B, C); }
    }),
    T('restart after the group was removed (401), on the other couple\'s phone; the first couple joins it', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        await addShared(A, 80, 'רכבת');
        await addShared(B, 30, 'קפה');
        await settle(A, B);
        const ownB = await ownView(B), ownA = await ownView(A);
        const g0 = await st(A, () => appData.sync.groupId);
        await srv.db.prepare('UPDATE groups SET expires_at = ? WHERE id = ?').bind(Date.now() - 1000, g0).run();
        await settle(A, B);
        for (const p of [A, B]) {
          await p.page.waitForSelector('.overlay >> text=הקבוצה הסתיימה או הוסרה');
          await clearOv(p);
          await openWho(p);
          assert.strictEqual(await st(p, () => appData.sync.ended), 'removed');
          assert.ok(await p.page.$('#sync-area [data-act=sx-restart]'), 'the button is on both phones');
          assert.match(await p.page.textContent('#sync-area .sx-warn'), /הקבוצה הסתיימה או הוסרה\. מה שכבר נרשם נשאר לקריאה בלבד\./);
        }
        const link = await restart(B);
        assert.deepStrictEqual(await leftovers(B), { sxm: 0, sxd: 0, sxIds: 0 });
        assert.deepStrictEqual(await ownView(B), ownB);
        // A joins B's new group into the same trip: A's old history goes the same way, its own expense stays and is shared again
        await clearOv(A);
        await A.page.evaluate(l => handleJoinLink(l), link);   // the pairing link opened on A's own phone (this trip)
        await A.page.waitForSelector('.overlay [data-act=ok]', { timeout: 15000 });
        await A.page.check('.overlay input[name=sx-trip][value="0"]');
        await A.page.fill('.overlay [data-el=name]', 'נועה ואלון');
        await A.page.click('.overlay [data-act=ok]');
        await A.page.waitForFunction(g => appData.sync && appData.sync.token && appData.sync.groupId !== g, g0, { timeout: 15000 });
        assert.deepStrictEqual(await ownView(A), ownA, 'A: own expenses unchanged');
        await settle(A, B, A);   // B learns A's name in round one, so its own expense goes up in round two
        assert.deepStrictEqual((await sxItems(B)).filter(i => i.k === 'expense' && !i.del).map(i => i.amt).sort((x, y) => x - y), [30, 80], 'both own expenses shared again, once each');
        assert.strictEqual(await balText(A), await balText(B));
        assert.match(await balText(A), /מאיה ודן חייבים לנועה ואלון/);   // 40 − 15
        assert.deepStrictEqual(await st(A, () => appData.expenses.filter(e => e.sxm).map(e => e.note)), ['קפה'], 'A: only the new group\'s copy');
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('cancel (confirm or name) keeps the old history', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        await addShared(A, 20, 'מאפה');
        await addShared(B, 12, 'מים');
        await settle(A, B);
        await leave(A);
        const before = await stored(A);
        await restart(A, { stop: 'confirm' });
        assert.strictEqual(await stored(A), before, 'cancel on the confirm: nothing changed');
        await restart(A, { stop: 'name' });
        assert.strictEqual(await stored(A), before, 'cancel on the name: nothing changed');
        assert.strictEqual(await st(A, () => appData.sync.ended), 'left');
        assert.strictEqual((await leftovers(A)).sxm, 1, 'the read-only copy is still there');
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('offline or a server error: nothing is lost; it works once online', async ({ base, srv }) => {
      const { A, B } = await pairTwo(base, srv);
      try {
        await addShared(A, 20, 'מאפה');
        await addShared(B, 12, 'מים');
        await settle(A, B);
        await leave(A);
        const before = await stored(A);
        A.net.blocked = true;
        await restart(A, { wait: false });
        await A.page.waitForSelector('.overlay >> text=לא ניתן ליצור קבוצה', { timeout: 20000 });
        assert.match(await A.page.textContent('.overlay'), /אין חיבור לשרת הסנכרון/);
        assert.strictEqual(await stored(A), before, 'offline: nothing changed');
        await clearOv(A);
        A.net.blocked = false;
        let fail = true;
        await A.ctx.route(u => fail && /\/v1\/groups$/.test(u.pathname), r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal"}' }));
        await restart(A, { wait: false });
        await A.page.waitForSelector('.overlay >> text=לא ניתן ליצור קבוצה', { timeout: 20000 });
        assert.match(await A.page.textContent('.overlay'), /שגיאה בשרת הסנכרון \(500\)/);
        assert.strictEqual(await stored(A), before, 'server error: nothing changed');
        assert.deepStrictEqual(await st(A, () => [appData.sync.ended, appData.expenses.filter(e => e.sxm).map(e => e.note)]), ['left', ['מים']]);
        await clearOv(A);
        fail = false;
        await restart(A);
        assert.deepStrictEqual(await leftovers(A), { sxm: 0, sxd: 0, sxIds: 0 });
        assert.deepStrictEqual(await totals(A).then(t => t.mine), { EUR: 10 });
        noErrors(A, B);
      } finally { await closeAll(A, B); }
    }),
    T('layout: the button and the dialog in light/dark at 360/412, contrast, no overflow', async ({ base, srv }) => {
      const notes = [];
      for (const dark of [false, true]) for (const width of [360, 412]) {
        const shots = dark && width === 412;
        const seed = tripSeed({ me: 'נועה ואלון', people: ['נועה ואלון', 'מאיה ודן'] });
        const d = JSON.parse(seed.japanTrackerData_v4);
        d.sync = { groupId: 'Abcdefghijklmnopqrstuv', deviceId: 'devA', partyId: 'pa', ended: width === 360 ? 'left' : 'removed', lastSeq: 3,
          items: { 'p:pa': { id: 'p:pa', k: 'party', by: 'pa', at: 1, d: { name: 'נועה ואלון' }, seq: 1 }, 'p:pb': { id: 'p:pb', k: 'party', by: 'pb', at: 2, d: { name: 'מאיה ודן' }, seq: 2 } },
          devices: [{ deviceId: 'devA', partyId: 'pa', joinedAt: 1 }, { deviceId: 'devB', partyId: 'pb', joinedAt: 2, left: true }] };
        seed.japanTrackerData_v4 = JSON.stringify(d);
        const A = await phone(base, srv, { seed, dark, width, dsf: shots ? 2 : 1 });
        try {
          await openWho(A);
          await A.page.evaluate(() => document.getElementById('sync-area').scrollIntoView());
          await noHorizontalOverflow(A.page, `settings ${width}${dark ? ' dark' : ''}`);
          for (const sel of ['#sync-area [data-act=sx-restart]', '#sync-area .sx-warn', '#sync-area .sx-priv']) {
            const c = await contrastOf(A.page, sel);
            assert.ok(c >= 4.5, `${sel} contrast ${c.toFixed(2)} @${width}${dark ? ' dark' : ''}`);
          }
          const btn = await A.page.evaluate(() => { const r = document.querySelector('#sync-area [data-act=sx-restart]').getBoundingClientRect(); return [r.width, r.height, document.documentElement.clientWidth]; });
          assert.ok(btn[1] >= 40 && btn[0] <= btn[2], 'a full, tappable button ' + btn);
          if (shots) {   // the area itself (shot() would scroll the page back to the top)
            await A.page.evaluate(() => { document.querySelectorAll('#app-toast, #act-toast').forEach(t => t.classList.remove('show')); document.querySelector('#sync-area [data-act=sx-restart]').scrollIntoView({ block: 'center' }); });
            await A.page.waitForTimeout(400);
            let ok = true; try { fs.mkdirSync(OUT, { recursive: true }); await A.page.screenshot({ path: path.join(OUT, 'sync_restart_btn_v81.png') }); } catch (_) { ok = false; }
            notes.push(ok ? 'sync_restart_btn_v81.png' : 'button shot skipped');
          }
          await A.page.click('#sync-area [data-act=sx-restart]');
          await A.page.waitForSelector('.overlay [data-act=ok]');
          assert.deepStrictEqual(await ovOk(A), [], `dialog overflow ${width}${dark ? ' dark' : ''}`);
          for (const sel of ['.overlay h3', '.overlay p', '.overlay [data-act=ok]', '.overlay [data-act=cancel]']) {
            const c = await contrastOf(A.page, sel);
            assert.ok(c >= 4.5, `${sel} contrast ${c.toFixed(2)} @${width}${dark ? ' dark' : ''}`);
          }
          if (shots) notes.push((await shot(A.page, 'sync_restart_dlg_v81.png')) ? 'sync_restart_dlg_v81.png' : 'dialog shot skipped');
          await A.page.click('.overlay [data-act=ok]');
          await A.page.waitForSelector('.overlay [data-el=name]');
          assert.deepStrictEqual(await ovOk(A), [], `name dialog overflow ${width}${dark ? ' dark' : ''}`);
          await A.page.click('.overlay [data-act=cancel]');
          assert.strictEqual(await st(A, () => appData.sync.groupId), 'Abcdefghijklmnopqrstuv');
          noErrors(A);
        } finally { await closeAll(A); }
      }
      return notes.join(', ');
    }),
    T('sync server shut down', async () => { await stopServer(); return 'closed'; }),
  ],
};
