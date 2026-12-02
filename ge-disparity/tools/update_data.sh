#!/usr/bin/env bash
# Rebuilds data.js (the full tradeable item list + bundled offline price snapshot).
# Only needed occasionally (new items) — prices already refresh live every time the page opens.
set -euo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
UA="Mozilla/5.0 (X11; Linux) ge-disparity-local/1.0"
API="https://prices.runescape.wiki/api/v2/rs"
for p in mapping latest 1h 24h; do curl -sf -A "$UA" "$API/$p" -o "$WORK/$p.json"; done
curl -sf -A "$UA" "https://runescape.wiki/w/Module:GEPrices/data.json?action=raw" -o "$WORK/geprices.json"
python3 -I "$APP/tools/make_datajs.py" "$WORK" "$APP/data.js"
echo "Done. Reload the page."
