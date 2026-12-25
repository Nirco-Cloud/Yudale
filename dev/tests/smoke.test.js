// Smoke: the app loads with the fixture, every tab opens, no console errors, no horizontal overflow at 360/412, light and dark.
'use strict';
const { openApp, noHorizontalOverflow, assert } = require('./lib');

const TABS = ['home', 'hotels', 'reservations', 'converter', 'simulator', 'splits', 'settings'];

async function walk(base, width, dark) {
  const app = await openApp(base, { width, dark });
  const { page, errors } = app;
  try {
    const ver = await page.textContent('[data-appver]');
    assert.match(ver, /^גרסה \d+ · \d{2}\/\d{2}\/\d{4} · [0-9a-f]{6}$/, 'version stamp');
    assert.strictEqual(await page.evaluate(() => appData.expenses.length), 10, 'fixture expenses loaded');
    for (const t of TABS) {
      await page.click('#nav-' + t);
      await page.waitForTimeout(120);
      assert.ok(await page.isVisible('#screen-' + t), t + ' visible');
      await noHorizontalOverflow(page, `${t} @${width}${dark ? ' dark' : ''}`);
    }
    // the savings pot (no tab of its own) and the trips sheet
    await page.evaluate(() => openSavings());
    await page.waitForTimeout(150);
    assert.ok(await page.isVisible('#screen-savings'), 'savings visible');
    await noHorizontalOverflow(page, `savings @${width}`);
    await page.evaluate(() => closeSavings());
    await page.evaluate(() => openTripsSheet());
    await page.waitForSelector('.overlay .dialog');
    const rows = await page.$$eval('.overlay .trip-name', els => els.length);
    assert.ok(rows >= 3, 'trip list shows 3 trips, got ' + rows);
    await page.evaluate(() => document.querySelectorAll('body > .overlay').forEach(o => o.remove()));
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const darkBg = /rgb\((\d+), (\d+), (\d+)/.exec(bg).slice(1).map(Number).reduce((a, b) => a + b) < 200;
    assert.strictEqual(darkBg, !!dark, 'color scheme follows the device: ' + bg);
    assert.deepStrictEqual(errors, [], 'console errors');
  } finally { await app.close(); }
}

module.exports = {
  name: 'smoke',
  tests: [
    { name: 'tabs light 412', fn: ({ base }) => walk(base, 412, false) },
    { name: 'tabs dark 412', fn: ({ base }) => walk(base, 412, true) },
    { name: 'tabs light 360', fn: ({ base }) => walk(base, 360, false) },
    { name: 'tabs dark 360', fn: ({ base }) => walk(base, 360, true) },
    { name: 'empty first start', fn: async ({ base }) => {
      const app = await openApp(base, { seed: {} });
      try {
        assert.strictEqual(await app.page.evaluate(() => appData.expenses.length), 0);
        assert.strictEqual(await app.page.inputValue('#inp-amount'), '', 'amount input starts empty');
        await noHorizontalOverflow(app.page, 'empty home');
        assert.deepStrictEqual(app.errors, []);
      } finally { await app.close(); }
    } },
  ],
};
