#!/usr/bin/env bash
# Runs the whole Yudale dev suite (Playwright + Chromium). Exits non-zero when any test fails.
#   dev/tests/run_all.sh            all tests
#   dev/tests/run_all.sh backup     only tests whose name contains "backup"
#   UPDATE_SNAPSHOTS=1 dev/tests/run_all.sh   re-write the snapshots (only after checking the differences are intended)
set -euo pipefail
cd "$(dirname "$0")"
export NODE_PATH="${NODE_PATH:-$(npm root -g)}"
exec node run_all.js "$@"
