// Backup export → import round trip (all trips + savings), Gemini import (prepaid vs scheduled), settings accordion.
'use strict';
const fs = require('fs');
const { openApp, snapshot, assert } = require('./lib');

const GEMINI_REPLY = `Here are your bookings:
\`\`\`json
{ "type": "trip-bookings", "version": 1, "period": "2026-11",
  "bookings": [
    { "kind": "hotel", "name": "Gemini Test Hotel", "address": "9 Sample Street, Kyoto", "city": "Kyoto", "checkIn": "2026-11-24", "checkOut": "2026-11-26",
      "price": 40000, "currency": "JPY", "payment": "prepaid", "confirmation": "GT-1", "provider": "Booking.com" },
    { "kind": "hotel", "name": "Scheduled Test Lodge", "address": null, "checkIn": "2026-11-26", "checkOut": "2026-11-28",
      "price": 52000, "currency": "JPY", "payment": "Payment scheduled", "chargeDate": "2026-11-25", "confirmation": "GT-2" },
    { "kind": "activity", "category": "attraction", "name": "Test Tower Tickets", "date": "2026-11-23", "time": "10:00", "people": 2,
      "price": 6000, "currency": "JPY", "payment": "prepaid", "confirmation": "GT-3", "bookedOn": "2026-10-01" },
    { "kind": "activity", "category": "restaurant", "name": "Test Kaiseki", "date": "2026-11-23", "time": "19:00", "people": 2,
      "price": 30000, "currency": "JPY", "payment": "We'll charge your card on 2026-11-22", "chargeDate": "2026-11-22", "confirmation": "GT-4" },
    { "kind": "extra", "category": "esim", "name": "Test eSIM 10GB", "provider": "SimSample", "price": 18, "currency": "USD", "payment": "prepaid",
      "bookedOn": "2026-11-01", "coverageFrom": "2026-11-10", "coverageTo": "2026-11-24", "confirmation": "GT-5" },
    { "kind": "extra", "category": "parking", "name": "Test Airport Parking", "price": 220, "currency": "ILS", "payment": "scheduled", "chargeDate": "2026-11-24", "confirmation": "GT-6" },
    { "kind": "flight", "flightNumber": "FX101", "from": "TLV", "to": "NRT", "departure": "2026-11-10T06:30", "confirmation": "FXR777", "price": 2400, "currency": "USD", "payment": "prepaid" }
  ] }
\`\`\``;

async function settingsData(page) {
  await page.click('#nav-settings');
  await page.evaluate(() => setSecOpen('data', { scroll: false }));
}

module.exports = {
  name: 'data',
  tests: [
    { name: 'backup export/import round trip (all trips)', fn: async ({ base }) => {
      const a = await openApp(base);
      let file, before;
      try {
        await settingsData(a.page);
        const [dl] = await Promise.all([a.page.waitForEvent('download'), a.page.click('#ss-data-panel >> text=ייצוא נתונים (JSON)')]);
        assert.match(dl.suggestedFilename(), /^yudale_.*_2026-11-20_\d{4}\.json$/);
        file = require('path').join(require('os').tmpdir(), 'yudale_rt_' + process.pid + '.json');
        await dl.saveAs(file);
        before = await a.page.evaluate(() => ({ csv: buildCsv(), open: JSON.parse(localStorage.getItem(STORAGE_KEY)), trips: readTrips().map(t => [t.id, JSON.parse(t.json)]), sav: savRead().entries }));
        assert.deepStrictEqual(a.errors, []);
      } finally { await a.close(); }
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.strictEqual(parsed.allTrips.format, 'yudale-all-trips');
      assert.strictEqual(parsed.allTrips.trips.length, 2);
      assert.strictEqual(parsed.allTrips.savings.entries.length, 4);

      const b = await openApp(base, { seed: { tripTracker_installTipDismissed: '1' } });   // a fresh, empty phone
      try {
        await settingsData(b.page);
        await b.page.setInputFiles('#import-file', file);
        await b.page.waitForSelector('.overlay [data-act=ok]');
        assert.match(await b.page.textContent('.overlay .dialog'), /3 טיולים/);
        await b.page.click('.overlay [data-act=ok]');
        await b.page.waitForTimeout(400);
        const after = await b.page.evaluate(() => ({ csv: buildCsv(), open: JSON.parse(localStorage.getItem(STORAGE_KEY)), trips: readTrips().map(t => [t.id, JSON.parse(t.json)]), sav: savRead().entries }));
        assert.strictEqual(after.csv, before.csv, 'CSV identical after the round trip');
        const same = await b.page.evaluate(([x, y]) => sameTripData(x, y), [before.open, after.open]);
        assert.ok(same, 'open trip identical');
        assert.deepStrictEqual(after.trips.map(t => t[0]).sort(), before.trips.map(t => t[0]).sort(), 'same trips in the list');
        for (const [id, d] of before.trips) {
          const got = after.trips.find(t => t[0] === id)[1];
          assert.ok(await b.page.evaluate(([x, y]) => sameTripData(x, y), [d, got]), 'trip ' + id + ' identical');
        }
        assert.deepStrictEqual(after.sav, before.sav, 'savings entries identical');
        assert.deepStrictEqual(b.errors, []);
      } finally { await b.close(); }
    } },
    { name: 'Gemini import (prepaid vs scheduled)', fn: async ({ base }) => {
      const { page, errors, close } = await openApp(base);
      try {
        await page.click('#nav-reservations');
        await page.evaluate(() => { document.getElementById('bk-details').open = true; });
        await page.fill('#bk-paste', GEMINI_REPLY);
        await page.click('#bk-go');
        await page.waitForSelector('.overlay .bk-row');
        const rows = await page.$$eval('.overlay .bk-row', els => els.map(r => {
          const box = r.querySelector('input[data-i]'), pre = r.querySelector('input[data-pre]');
          return `${r.querySelector('strong').textContent} | add=${box.checked}${box.disabled ? ' (blocked)' : ''} | prepaid=${pre ? pre.checked : '-'} | ${r.innerText.split('\n').slice(1).join(' / ')}`;
        }));
        assert.ok(/add=false \(blocked\)/.test(rows[6]), 'the flight already exists');
        assert.ok(/prepaid=true/.test(rows[0]) && /prepaid=false/.test(rows[1]), 'prepaid hotel ticked, scheduled hotel not');
        assert.ok(/add=false/.test(rows[5]), 'scheduled extra not pre-ticked');
        await page.click('.overlay [data-act=ok]');
        await page.waitForTimeout(300);
        const data = await page.evaluate(() => {
          const pick = (o, ks) => Object.fromEntries(ks.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
          return {
            hotels: appData.hotels.filter(h => /Test/.test(h.name)).map(h => pick(h, ['name', 'checkIn', 'checkOut', 'basePrice', 'currency', 'paid', 'finalPrice', 'payment', 'chargeDate', 'confirmation'])),
            reservations: appData.reservations.filter(r => /Test/.test(r.name)).map(r => pick(r, ['kind', 'name', 'date', 'time', 'price', 'currency', 'chargeDate', 'bookedOn', 'confirmation'])),
            expenses: appData.expenses.filter(e => !/^e-fx/.test(e.id)).map(e => pick(e, ['amount', 'currency', 'category', 'payment', 'note', 'date'])),
          };
        });
        assert.strictEqual(data.hotels.find(h => h.name === 'Gemini Test Hotel').paid, true);
        assert.strictEqual(data.hotels.find(h => h.name === 'Scheduled Test Lodge').chargeDate, '2026-11-25');
        assert.strictEqual(data.reservations.find(r => r.name === 'Test Kaiseki').chargeDate, '2026-11-22');
        assert.deepStrictEqual(errors, []);
        return snapshot('gemini_import.txt', rows.join('\n') + '\n\n' + JSON.stringify(data, null, 1));
      } finally { await close(); }
    } },
    { name: 'settings accordion and summaries', fn: async ({ base }) => {
      const { page, errors, close } = await openApp(base);
      try {
        await page.click('#nav-settings');
        await page.waitForTimeout(200);
        const keys = ['trip', 'cur', 'pay', 'who', 'bal', 'pot', 'bak', 'data'];
        const sums = [];
        for (const k of keys) {
          assert.ok(await page.isHidden(`#ss-${k}-panel`), k + ' starts closed');
          sums.push(`${k}: ${(await page.textContent(`#ss-${k}-sum`)).trim()}`);
        }
        for (const k of keys) {
          await page.click(`#ss-${k}-btn`);
          await page.waitForTimeout(80);
          assert.ok(await page.isVisible(`#ss-${k}-panel`), k + ' opens');
          assert.strictEqual(await page.getAttribute(`#ss-${k}-btn`, 'aria-expanded'), 'true');
          const open = await page.$$eval('.set-sec.open', els => els.map(e => e.dataset.sec));
          assert.deepStrictEqual(open, [k], 'only one section open');
        }
        await page.click('#ss-data-btn');
        assert.ok(await page.isHidden('#ss-data-panel'), 'second tap closes it');
        assert.deepStrictEqual(errors, []);
        return snapshot('settings_summaries.txt', sums.join('\n'));
      } finally { await close(); }
    } },
  ],
};
