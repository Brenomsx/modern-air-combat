#!/usr/bin/env bash
# Structure, path and syntax checks. Run from the repository root.
set -euo pipefail
test -f index.html || { echo "index.html is missing from the root"; exit 1; }
count=0
for src in $(grep -oE '<script[^>]+src="[^"]+"' index.html | sed -E 's/.*src="([^"]+)"/\1/'); do
  case "$src" in /*|http*) echo "not a relative path: $src"; exit 1;; esac
  test -f "$src" || { echo "missing file: $src"; exit 1; }
  count=$((count+1))
done
test "$count" -gt 0 || { echo "no scripts found in index.html"; exit 1; }
for f in js/*.js; do
  node --check "$f"
  grep -q "src=\"$f\"" index.html || { echo "not loaded by index.html: $f"; exit 1; }
done
echo "OK: $count scripts present, loaded and syntactically valid"
