#!/usr/bin/env python3
"""Yudale release build: stamps the version into index.html and checks the release before it is pushed.

  python3 dev/build.py            stamp + checks (the version comes from whatsnew.json, see below)
  python3 dev/build.py --check    checks only, nothing is written
  python3 dev/build.py --add-private-term
                                  asks for a private word (hidden input) and stores only its hash in dev/leak_hashes.json

Version rule: the newest entry in whatsnew.json is the version being built.
  newest > stamped version  -> new release: index.html gets that number
  newest == stamped version -> rebuild of the same release (date and hash refreshed)
  newest < stamped version  -> error (whatsnew.json is missing the new version)

The stamp is the single  <span data-appver>גרסה NN · dd/mm/yyyy · hash</span>  in index.html. The app's update check reads
"גרסה NN" from the live index.html, so the number must only ever go up.

Leak check (fails the build): every private term is kept only as a salted SHA-256 hash + its length in dev/leak_hashes.json.
The published files are normalized (lower case, NFKC, one kind of apostrophe, single spaces) and every substring of each
stored length is hashed and compared. Obvious personal data (e-mail addresses, phone numbers, IBAN-like numbers) is blocked
by pattern. Any hit stops the build with the file, line and the kind of hit (never the private term itself).
"""
import datetime as dt
import getpass
import hashlib
import json
import pathlib
import re
import sys
import unicodedata

DEV = pathlib.Path(__file__).resolve().parent
ROOT = DEV.parent
INDEX = ROOT / 'index.html'
WHATSNEW = ROOT / 'whatsnew.json'
VERSION_FILE = DEV / 'version.json'
LEAK_FILE = DEV / 'leak_hashes.json'

STAMP_RE = re.compile(r'(<span data-appver>)גרסה (\d+) · (\d{2}/\d{2}/\d{4}) · ([0-9a-f]{6})(</span>)')
# files that are published (GitHub Pages serves the whole repo, so everything committed is public)
SCAN_GLOBS = ['index.html', 'user_guide_he.html', 'whatsnew.json', 'sw.js', 'manifest.webmanifest', 'CLAUDE.md', 'dev/**/*.py',
              'dev/**/*.js', 'dev/**/*.sh', 'dev/**/*.md', 'dev/**/*.json', 'dev/tests/snapshots/*']
SKIP = {'dev/leak_hashes.json'}
# public on purpose: the GitHub account in the site's own address, and (v79) the sync server's address that every phone calls
PUBLIC_OK = ['nirco-cloud', 'yudale-sync.nirco-mail.workers.dev']


def fail(msg):
    print('\nBUILD FAILED: ' + msg, file=sys.stderr)
    sys.exit(1)


def norm(s):
    s = unicodedata.normalize('NFKC', s).lower()
    s = re.sub("[\u05f3\u2019\u2018`\u00b4]", "'", s)   # geresh and the other apostrophes
    return re.sub(r'\s+', ' ', s)


def term_hash(salt, term):
    return hashlib.sha256((salt + norm(term)).encode('utf-8')).hexdigest()


def load_leaks():
    if not LEAK_FILE.exists():
        fail('dev/leak_hashes.json is missing')
    d = json.loads(LEAK_FILE.read_text(encoding='utf-8'))
    return d


def leak_check():
    d = load_leaks()
    salt, items = d['salt'], d['terms']
    by_len = {}
    for it in items:
        by_len.setdefault(int(it['len']), set()).add(it['sha256'])
    files = []
    for g in SCAN_GLOBS:
        files += [p for p in ROOT.glob(g) if p.is_file()]
    files = sorted(set(files))
    hits = []
    email = re.compile(r'[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}')
    phone = re.compile(r'(?<![\w.])(?:\+972[\s-]?5\d(?:[\s-]?\d){7}|05\d-?\d{3}-?\d{4}|\+\d{1,3}[\s-]?\(?\d{2,4}\)?(?:[\s-]?\d{3,4}){2})(?![\w.])')
    iban = re.compile(r'\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b')
    ok_mail = re.compile(r'@(example\.(com|org|net)|users\.noreply\.github\.com|anthropic\.com)$', re.I)
    for p in files:
        rel = p.relative_to(ROOT).as_posix()
        if rel in SKIP or rel.endswith('.actual'):
            continue
        raw = p.read_text(encoding='utf-8', errors='replace')
        lines = raw.split('\n')
        for i, line in enumerate(lines, 1):
            for m in email.finditer(line):
                if not ok_mail.search(m.group(0)):
                    hits.append(f'{rel}:{i}: e-mail address')
            for m in phone.finditer(line):
                hits.append(f'{rel}:{i}: phone number')
            for m in iban.finditer(line):
                hits.append(f'{rel}:{i}: IBAN-like number')
        # private terms: every substring of each stored length, line by line (a term never spans lines)
        for i, line in enumerate(lines, 1):
            t = norm(line)
            for ok in PUBLIC_OK:
                t = t.replace(ok, '\0' * len(ok))
            for L, hs in by_len.items():
                if len(t) < L:
                    continue
                pre = salt.encode('utf-8')
                for j in range(len(t) - L + 1):
                    w = t[j:j + L]
                    if '\0' in w:
                        continue
                    h = hashlib.sha256(pre + w.encode('utf-8')).hexdigest()
                    if h in hs:
                        hits.append(f'{rel}:{i}: private term (length {L}) at column {j + 1}')
    return files, hits


def check_whatsnew():
    if not WHATSNEW.exists():
        fail('whatsnew.json is missing')
    try:
        d = json.loads(WHATSNEW.read_text(encoding='utf-8'))
    except Exception as e:
        fail(f'whatsnew.json is not valid JSON: {e}')
    vs = d.get('versions') if isinstance(d, dict) else None
    if not isinstance(vs, list) or not vs:
        fail('whatsnew.json: "versions" must be a non-empty list')
    seen = []
    for e in vs:
        if not isinstance(e, dict) or not isinstance(e.get('v'), int):
            fail(f'whatsnew.json: bad entry {e!r}')
        if ('date' in e or not seen) and not re.fullmatch(r'\d{4}-\d{2}-\d{2}', str(e.get('date', ''))):
            fail(f'whatsnew.json: version {e["v"]} needs "date": "YYYY-MM-DD" (required for the newest; optional for older ones)')
        notes = e.get('notes')
        if not isinstance(notes, list) or not notes or not all(isinstance(n, str) and n.strip() and len(n) <= 140 for n in notes):
            fail(f'whatsnew.json: version {e["v"]} needs 1+ short notes (strings up to 140 characters)')
        seen.append(e['v'])
    if seen != sorted(seen, reverse=True) or len(set(seen)) != len(seen):
        fail('whatsnew.json: versions must be unique and newest first')
    return d, seen[0]


def stamp_hash(html):
    body = STAMP_RE.sub(r'\1גרסה NN · DATE · HASH\5', html)
    return hashlib.sha256(body.encode('utf-8')).hexdigest()[:6]


def today_il():
    try:
        from zoneinfo import ZoneInfo
        return dt.datetime.now(ZoneInfo('Asia/Jerusalem')).date()
    except Exception:
        return dt.date.today()


def add_private_term():
    d = load_leaks()
    term = getpass.getpass('Private term (not shown, not stored): ').strip()
    if not term:
        fail('nothing entered')
    h = term_hash(d['salt'], term)
    if any(t['sha256'] == h for t in d['terms']):
        print('already in the list')
        return
    d['terms'].append({'sha256': h, 'len': len(norm(term))})
    LEAK_FILE.write_text(json.dumps(d, indent=1, ensure_ascii=False) + '\n', encoding='utf-8')
    print(f'added (length {len(norm(term))}); {len(d["terms"])} terms in total')


def main():
    args = sys.argv[1:]
    if '--add-private-term' in args:
        add_private_term()
        return
    check_only = '--check' in args
    html = INDEX.read_text(encoding='utf-8')
    stamps = STAMP_RE.findall(html)
    if len(stamps) != 1:
        fail(f'index.html must have exactly one version stamp span, found {len(stamps)}')
    cur = int(stamps[0][1])
    if not re.search(r'data-appver>\\s\*גרסה\\s\+\(\\d\+\)', html):
        fail('index.html: the update check no longer reads the "גרסה NN" stamp (updVerHtml)')
    if not re.search(r'whatsnew\.json', html):
        fail('index.html: the update prompt no longer reads whatsnew.json')
    _, newest = check_whatsnew()
    if newest < cur:
        fail(f'whatsnew.json has no entry for the new version (newest {newest}, index.html is already {cur})')
    target = newest
    if check_only:
        if target != cur:
            fail(f'index.html is stamped {cur} but whatsnew.json says {target}: run python3 dev/build.py')
        if stamp_hash(html) != stamps[0][3]:
            fail('index.html changed after the build: run python3 dev/build.py again')
    else:
        day = today_il()
        h = stamp_hash(html)   # the hash of everything except the stamp itself
        html = STAMP_RE.sub(lambda m: f'{m.group(1)}גרסה {target} · {day:%d/%m/%Y} · {h}{m.group(5)}', html)
        INDEX.write_text(html, encoding='utf-8')
        VERSION_FILE.write_text(json.dumps({'version': target, 'date': day.isoformat(), 'hash': h,
                                            'stamp': f'גרסה {target} · {day:%d/%m/%Y} · {h}'}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        print(f'stamped: גרסה {target} · {day:%d/%m/%Y} · {h}' + ('' if target != cur else '  (rebuild of the same version)'))
    files, hits = leak_check()
    if hits:
        fail('possible private data in published files:\n  ' + '\n  '.join(hits[:50]))
    print(f'leak check: OK ({len(files)} files, {len(load_leaks()["terms"])} private terms, e-mail/phone/IBAN patterns)')
    print('whatsnew.json: OK')
    print('BUILD OK' if not check_only else 'CHECK OK')


if __name__ == '__main__':
    main()
