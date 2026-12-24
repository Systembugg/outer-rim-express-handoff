#!/bin/sh
# Uses Node if present, otherwise Python 3. Then open http://localhost:5173
cd "$(dirname "$0")" || exit 1
echo "Open http://localhost:5173 in Chrome or Edge. Press Ctrl+C to stop."
if command -v node >/dev/null 2>&1; then exec node serve.mjs 5173; else exec python3 -m http.server 5173; fi
