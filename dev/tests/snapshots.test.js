// The made-up multi-currency fixture (JPY trip open, EUR trip + upcoming trip in the list, savings pot): totals on every
// screen, the CSV and the three HTML reports are compared with dev/tests/snapshots (first written from v77).
'use strict';
const { openApp, snapshot, assert } = require('./lib');

const screenText = (page, id) => page.evaluate(id => document.getElementById(id).innerText.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), id);

async function withFixture(base, fn) {
  const app = await openApp(base);
  try { return await fn(app.page, app); } finally { await app.close(); }
}

module.exports = {
  name: 'fixture',
  tests: [
    { name: 'totals on screens', fn: ({ base }) => withFixture(base, async (page, app) => {
      const out = [];
      for (const t of ['home', 'hotels', 'reservations', 'simulator', 'splits']) {
        await page.click('#nav-' + t);
        await page.waitForTimeout(400);
        out.push(`===== ${t} =====\n` + await screenText(page, 'screen-' + t));
      }
      await page.evaluate(() => openSavings());
      await page.waitForTimeout(400);
      out.push('===== savings =====\n' + await screenText(page, 'screen-savings'));
      await page.evaluate(() => closeSavings());
      await page.evaluate(() => openTripsSheet());
      await page.waitForSelector('.overlay .dialog');
      out.push('===== trips =====\n' + await page.evaluate(() => document.querySelector('.overlay .dialog').innerText.trim()));
      // the numbers that matter, straight from the data (a screen change can't hide a wrong total)
      const nums = await page.evaluate(() => {
        let ils = 0, usd = 0; appData.expenses.forEach(e => { ils += expIls(e, myAmt(e)); usd += expUsd(e, myAmt(e)); });
        return { ils: ils.toFixed(2), usd: usd.toFixed(2), net: splitNet().map(p => `${p.person} ${p.currency} ${p.total}`), orders: orderCount(appData.reservations),
          savings: savBalance(), trips: readTrips().map(t => entryMeta(t)).map(m => `${m.title} ${m.cur} ${m.start}..${m.end} ₪${m.total} n=${m.count}`) };
      });
      assert.strictEqual(nums.orders, 3, 'round trip with one confirmation = one order');
      assert.strictEqual(nums.savings, 2800, 'savings balance');
      out.push('===== numbers =====\n' + JSON.stringify(nums, null, 1));
      assert.deepStrictEqual(app.errors, []);
      return snapshot('fixture_screens.txt', out.join('\n\n'));
    }) },
    { name: 'CSV (JPY + EUR trips)', fn: ({ base }) => withFixture(base, async page => {
      const csv = await page.evaluate(() => buildCsv());
      assert.ok(csv.split('\n').length > 15, 'CSV has rows');
      const eur = await page.evaluate(() => { const t = readTrips().find(x => x.id === 'trip-fx-italy'); return withTrip(loadTripData(t.json), () => buildCsv()); });
      assert.ok(/EUR/.test(eur));
      return snapshot('fixture_japan.csv', csv) + ', ' + snapshot('fixture_italy.csv', eur);
    }) },
    { name: 'HTML reports (exec, full, daily)', fn: ({ base }) => withFixture(base, async page => {
      const r = await page.evaluate(() => [buildHtmlReport({ exec: true }), buildHtmlReport({ details: false }), buildHtmlReport({ details: true })]);
      r.forEach(h => assert.ok(/^<!doctype html>/i.test(h.trim()), 'report is a full page'));
      return ['exec', 'full', 'daily'].map((k, i) => snapshot(`report_${k}.html`, r[i])).join(', ');
    }) },
    { name: 'CSV download from the summary tab', fn: ({ base }) => withFixture(base, async page => {
      await page.click('#nav-simulator');
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=ייצוא סיכום ל-CSV')]);
      assert.match(dl.suggestedFilename(), /^trip_summary_2026-11-20\.csv$/);
      const fs = require('fs');
      const got = fs.readFileSync(await dl.path(), 'utf8');
      assert.strictEqual(got.replace(/^\uFEFF/, ''), (await page.evaluate(() => buildCsv())).replace(/^\uFEFF/, ''));
    }) },
  ],
};
