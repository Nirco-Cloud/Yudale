# Yudale dev folder

Everything here is public (GitHub Pages serves the whole repo). No personal data, backups or real names, only made-up test data.

## Release workflow

1. Edit `index.html` (the single source of truth) and, if needed, `user_guide_he.html`.
2. Add the new version at the top of `whatsnew.json`: `{"v": N, "date": "YYYY-MM-DD", "notes": ["…"]}`. Short Hebrew lines for the user.
3. `python3 dev/build.py`: stamps `גרסה N · dd/mm/yyyy · hash` into index.html (N = the newest entry in whatsnew.json),
   updates `dev/version.json`, checks whatsnew.json and runs the leak check. Any problem stops it with exit code 1.
4. `dev/tests/run_all.sh`: the whole Playwright suite. All tests must pass.
5. Commit and push to `github` main. Pages publishes within a minute or two; phones show the install prompt on the next check.

`python3 dev/build.py --check` re-runs the checks without writing (it also fails if index.html changed after the build).

## Leak check

`dev/leak_hashes.json` holds private terms only as salted SHA-256 hashes plus their lengths, never the text.
The build hashes every substring of those lengths in the published files (lower case, NFKC, apostrophes unified,
single spaces) and fails on a match. E-mail addresses, phone numbers and IBAN-like numbers are blocked by pattern.
Add a term with `python3 dev/build.py --add-private-term` (typed hidden, only the hash is stored).
Short or common words can still be guessed from a hash by trying candidates, so the hashes only keep the words
out of plain sight; the real rule is to never commit private data.

## Tests (`dev/tests/`)

- `run_all.sh [filter]` runs every `*.test.js` against a local server on 127.0.0.1 and prints a pass/fail table.
- `lib.js`: server, Chromium page with a fixed clock (2026-11-20 09:30, Asia/Jerusalem), seeded `Math.random`, all outside requests blocked.
- `fixtures/trip_fixture.js`: made-up data: a JPY group trip (refund, shared expense, settled and open settlements,
  hotels charged / scheduled / pending, round-trip flight with one confirmation, restaurant, extras), an EUR trip,
  an upcoming trip and the savings pot.
- Suites: `smoke` (tabs, console errors, overflow at 360/412, light/dark), `fixture` (screens, CSV, three HTML reports),
  `data` (backup round trip, Gemini import, settings accordion), `update` (the install prompt),
  `sync` (v79 🔗 קיזוז משותף: pairing, join, merge rules, payments, offline queue, leave/401, backup without secrets,
  three couples, a second phone, layout), `sync restart` (v81 🔗 התחל קיזוז משותף חדש after leaving / removal: old items gone,
  own expenses unchanged and shared again, cancel / offline / server error keep the history, layout). `sync` runs the real yudale-sync Worker locally (Wrangler's test harness, fresh
  local D1) from the sibling folder `../yudale-sync` (or `YUDALE_SYNC_DIR`, with its `npm install` done); without it those
  tests report "skipped". The app uses a test server only when it runs on localhost / 127.0.0.1 (localStorage
  `yudaleSyncServer`); everywhere else it always talks to the live server. Screenshots go to `SYNC_SHOTS_DIR`
  (default `/mnt/user-data/outputs`).
- `snapshots/`: expected outputs, first written from v77. A mismatch writes `<name>.actual` next to it.
  After checking that a difference is intended: `UPDATE_SNAPSHOTS=1 dev/tests/run_all.sh`.

Needs Node with Playwright and Chromium (`NODE_PATH=$(npm root -g)` is set by run_all.sh).
