# Yudale (יודל'ה): standing rules

Hebrew, right-to-left travel-expense PWA. Single file `index.html` (the master and single source of truth) plus
`user_guide_he.html`, `sw.js`, `manifest.webmanifest`, icons and `whatsnew.json`. Served by GitHub Pages from this public
repo at https://nirco-cloud.github.io/Yudale/. Everything committed here is public.

## Release workflow (every change)

1. Explain the plan to the user first and wait for the go-ahead before writing code.
2. Edit `index.html` (and the guide when behaviour changes).
3. Add the new version at the top of `whatsnew.json` (short Hebrew user-facing notes, date YYYY-MM-DD).
4. `python3 dev/build.py` (stamps the version, bumps `dev/version.json`, leak check). Must print BUILD OK.
5. `dev/tests/run_all.sh` must pass completely. Tests must pass before every push, no exceptions.
   Update snapshots (`UPDATE_SNAPSHOTS=1`) only for differences that are intended, and say so in the commit message.
6. Commit, then push to the remote named `github` (not origin): `git push github main`.
7. Phones see the release through the in-app prompt (🔄 גרסה N זמינה · ✨ מה חדש · ⬇️ התקן · אחר כך); nothing reloads without a tap.

Details: `dev/README.md`.

## Rules

- Reply to the user in English (the app and the guide are in Hebrew).
- Main device: Samsung S26 (Android, Chrome, installed PWA). Check 360 and 412 px widths, light and dark, contrast ≥ 4.5:1.
- Amount inputs always start empty (no 0 or default value).
- Never mention the Telegram bot feed (`#exp=` links, `#save` links) in the user guide or anywhere in the UI.
- Never commit backups, exported JSON data, or private names (people, hotels, bookings, confirmation numbers).
  The leak check in `dev/build.py` must stay on; add private terms only as hashes (`--add-private-term`).
- Made-up names only, in test fixtures and in screenshots.
- Never break stored data: older data and backups must keep loading (`normalize()`); the user's real data lives only on the phone.
