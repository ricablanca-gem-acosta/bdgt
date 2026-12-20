#!/bin/sh
# Runs the core tests from the command line with whichever JavaScript engine is available.
cd "$(dirname "$0")/.." || exit 1
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
if command -v node >/dev/null 2>&1; then
  OUTPUT=$(node --input-type=module -e "await import('$(pwd)/tests/run.js')" 2>&1)
elif [ -x "$JSC" ]; then
  OUTPUT=$("$JSC" -m tests/run.js 2>&1)
else
  echo "No Node.js or macOS jsc found. Open tests/index.html through a local web server instead."
  exit 1
fi
echo "$OUTPUT"
case "$OUTPUT" in *" passed, 0 failed"*) exit 0 ;; *) exit 1 ;; esac
