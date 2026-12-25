// Shared helpers for the Yudale dev tests: a tiny static server on 127.0.0.1, a Chromium page with a fixed clock,
// a seeded Math.random, made-up fixture data, console-error capture and snapshot files.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');            // the repo root (index.html lives here)
const SNAP_DIR = path.join(__dirname, 'snapshots');
const FIXED_NOW = new Date('2026-11-20T09:30:00+02:00');     // "today" inside the Japan fixture trip
const UPDATE_SNAPSHOTS = process.env.UPDATE_SNAPSHOTS === '1';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.css': 'text/css' };

function startServer(root = ROOT) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      let p = decodeURIComponent(u.pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(root, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, base: `http://127.0.0.1:${srv.address().port}/` }));
  });
}

let browser = null;
async function getBrowser() {
  if (!browser) browser = await chromium.launch();
  return browser;
}
async function closeBrowser() { if (browser) { await browser.close(); browser = null; } }

// a page of the app. opts: { width, dark, seed (storage object or null), clock (false = real time), dsf, offline }
async function openApp(base, opts = {}) {
  const b = await getBrowser();
  const ctx = await b.newContext({
    viewport: { width: opts.width || 412, height: opts.height || 915 }, deviceScaleFactor: opts.dsf || 1,
    colorScheme: opts.dark ? 'dark' : 'light', locale: 'he-IL', timezoneId: 'Asia/Jerusalem', serviceWorkers: 'block',
    acceptDownloads: true, isMobile: !!opts.mobile, hasTouch: !!opts.mobile,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  // nothing leaves the machine: only the local server is reachable
  await ctx.route(url => !url.href.startsWith(base), r => r.abort());
  if (opts.clock !== false) await page.clock.setFixedTime(opts.now || FIXED_NOW);
  const seed = opts.seed === undefined ? require('./fixtures/trip_fixture').storage : opts.seed;
  await page.addInitScript(({ seed, rnd }) => {
    // seeded Math.random: ids made during a test are the same on every run
    if (rnd) { let a = 0x9e3779b9; Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
    try {
      if (seed && !sessionStorage.getItem('__seeded')) {
        localStorage.clear();
        for (const k in seed) localStorage.setItem(k, seed[k]);
        sessionStorage.setItem('__seeded', '1');
      }
    } catch (_) {}
  }, { seed, rnd: opts.random !== false });
  if (opts.beforeGoto) await opts.beforeGoto(page, ctx);
  await page.goto(base + (opts.path || 'index.html'), { waitUntil: 'load' });
  await page.waitForFunction(() => typeof appData === 'object' && appData && appData.settings && document.querySelector('[data-appver]'));
  await page.waitForTimeout(opts.settle || 300);
  return { page, ctx, errors, close: () => ctx.close() };
}

// version stamps and build hashes change on every release: snapshots compare everything else
const normalize = s => String(s)
  .replace(/גרסה \d+ · \d{2}\/\d{2}\/\d{4} · [0-9a-f]{6}/g, 'גרסה NN · DATE · HASH')
  .replace(/\r\n/g, '\n');

function snapshot(name, content) {
  const file = path.join(SNAP_DIR, name);
  const got = normalize(content);
  if (UPDATE_SNAPSHOTS || !fs.existsSync(file)) { fs.mkdirSync(SNAP_DIR, { recursive: true }); fs.writeFileSync(file, got); return 'written'; }
  const want = fs.readFileSync(file, 'utf8');
  if (want !== got) {
    const a = want.split('\n'), b = got.split('\n');
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    fs.writeFileSync(file + '.actual', got);
    throw new Error(`snapshot ${name} differs at line ${i + 1}:\n  want: ${(a[i] || '').slice(0, 200)}\n  got:  ${(b[i] || '').slice(0, 200)}\n  (full output in ${name}.actual; UPDATE_SNAPSHOTS=1 to accept)`);
  }
  try { fs.unlinkSync(file + '.actual'); } catch (_) {}
  return 'same';
}

async function noHorizontalOverflow(page, label) {
  const o = await page.evaluate(() => {
    const w = document.documentElement.clientWidth, bad = [];
    if (document.documentElement.scrollWidth > w + 1) bad.push('document ' + document.documentElement.scrollWidth + '>' + w);
    document.querySelectorAll('.screen.active *, .bottom-nav, .bottom-nav *, #upd-prompt, #upd-prompt *').forEach(el => {
      const r = el.getBoundingClientRect();
      if (!r.width || getComputedStyle(el).position === 'fixed' && el.id === '') return;
      if ((r.right > w + 1 || r.left < -1) && !el.closest('[data-scroll-x], .table-wrap, .h-scroll, .chips-scroll') && getComputedStyle(el).visibility !== 'hidden') {
        let p = el.parentElement, clipped = false;
        while (p) { const cs = getComputedStyle(p); if (/(auto|scroll)/.test(cs.overflowX) && p !== document.documentElement && p !== document.body && p.id !== "scroll-area" && p.getBoundingClientRect().right <= w + 1) { clipped = true; break; } p = p.parentElement; }
        if (!clipped) bad.push((el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + [...el.classList].join('.')) + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
      }
    });
    return bad.slice(0, 8);
  });
  assert.deepStrictEqual(o, [], `${label}: horizontal overflow: ${o.join(', ')}`);
}

// WCAG contrast of an element's text against its (first opaque) background
async function contrastOf(page, selector) {
  return page.evaluate(sel => {
    const el = document.querySelector(sel); if (!el) return 0;
    const parse = c => { const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] === undefined ? 1 : m[3] }; };
    const lum = ({ r, g, b }) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    let bg = null, p = el;
    while (p && p.nodeType === 1) { const c = parse(getComputedStyle(p).backgroundColor); if (c.a > 0.9) { bg = c; break; } p = p.parentElement; }
    bg = bg || { r: 255, g: 255, b: 255 };
    const fg = parse(getComputedStyle(el).color);
    const L1 = lum(fg), L2 = lum(bg);
    return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
  }, selector);
}

module.exports = { ROOT, SNAP_DIR, FIXED_NOW, startServer, getBrowser, closeBrowser, openApp, snapshot, normalize, noHorizontalOverflow, contrastOf, assert };
