// v80 🔗 QR screen: it must not close from a tap on the dim edge (showing the phone to the other couple), it keeps the
// screen awake while shown, and it says why it closed when that wasn't the user's own "סגור". Made-up names only.
'use strict';
const { assert } = require('./lib');
const { tripSeed, phone, openInvite, closeAll, noErrors, T, stopServer } = require('./sync_lib');

const qrOpen = p => p.page.evaluate(() => !!document.querySelector('body > .overlay .sx-qr'));
// a fake Wake Lock that records requests and releases
const fakeWake = p => p.page.evaluate(() => {
  window.__wake = { req: 0, rel: 0 };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { __wake.req++; return { release: async () => { __wake.rel++; } }; } } });
});
const toastText = p => p.page.evaluate(() => { const t = document.getElementById('app-toast'); return t ? t.textContent : ''; });

module.exports = {
  name: 'sync QR screen',
  tests: [
    T('QR stays open after taps on the dim edge and many sync rounds; screen kept awake; released on close', async ({ base, srv }) => {
      const A = await phone(base, srv, { seed: tripSeed({ ilsRate: 4 }) });
      try {
        await fakeWake(A);
        await openInvite(A, { name: 'נועה ואלון' });
        assert.ok(await qrOpen(A), 'QR open');
        await A.page.waitForTimeout(300);
        assert.ok(await A.page.evaluate(() => __wake.req >= 1), 'wake lock requested');
        // taps on the dim background (outside the dialog box), like a thumb holding the phone
        const box = await A.page.locator('body > .overlay .dialog').boundingBox();
        for (const [x, y] of [[4, 6], [4, box.y + box.height + 8], [408, 400]]) await A.page.mouse.click(x, y);
        await A.page.waitForTimeout(9000);   // two sync polls
        assert.ok(await qrOpen(A), 'QR still open after outside taps and sync rounds');
        // v82: in a brand-new group this phone's own device must not count as the one who used the code
        assert.ok(await A.page.evaluate(() => !!document.querySelector('body > .overlay .sx-qr svg')), 'the code itself is still shown (not "הקוד נוצל")');
        assert.ok(!(await A.page.evaluate(() => /הקוד נוצל/.test(document.querySelector('body > .overlay').textContent))), 'no "used" text before anyone joined');
        await A.page.click('body > .overlay [data-act=ok]');
        await A.page.waitForTimeout(1200);
        assert.ok(!(await qrOpen(A)), 'closed by סגור');
        assert.ok(await A.page.evaluate(() => __wake.rel >= 1), 'wake lock released');
        assert.ok(!/מסך הקוד נסגר/.test(await toastText(A)), 'no reason toast when closed on purpose');
        noErrors(A);
      } finally { await closeAll(A); }
    }),
    T('Back closes the QR screen and a toast says why', async ({ base, srv }) => {
      const A = await phone(base, srv, { seed: tripSeed({ ilsRate: 4 }) });
      try {
        await openInvite(A, { name: 'נועה ואלון' });
        await A.page.goBack();
        await A.page.waitForTimeout(1500);
        assert.ok(!(await qrOpen(A)), 'Back closed it');
        assert.match(await toastText(A), /מסך הקוד נסגר \(נלחץ חזרה\)/);
        noErrors(A);
      } finally { await closeAll(A); }
    }),
    T('sync server shut down', async () => { await stopServer(); return 'closed'; }),
  ],
};
