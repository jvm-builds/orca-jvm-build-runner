#!/usr/bin/env sh
# Redraws the pictures of resources/ from the plugin's own view code, with sample data:
# cover.png, screenshot.png, screenshot-light.png, screenshot-idea.png and debugger.png.
#
# Usage, from anywhere: sh scripts/pictures/make.sh
# Needs Node (npx fetches esbuild) and a Chromium browser: Edge, Chrome or Chromium,
# found by itself or given as BROWSER=/path/to/browser. On Windows, run it in Git Bash.
set -e

# Windows programs want C:/… paths: cygpath gives them in Git Bash.
win() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(win "$(cd "$HERE/../.." && pwd)")
OUT=$(mktemp -d)
WOUT=$(win "$OUT")
trap 'rm -rf "$OUT"' EXIT

if [ -z "$BROWSER" ]; then
  for one in \
    "/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" \
    "/c/Program Files/Google/Chrome/Application/chrome.exe" \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
    "$(command -v chromium 2>/dev/null)" "$(command -v google-chrome 2>/dev/null)" "$(command -v microsoft-edge 2>/dev/null)"; do
    if [ -n "$one" ] && [ -x "$one" ]; then BROWSER=$one; break; fi
  done
fi
[ -n "$BROWSER" ] || { echo "No Chromium browser found: set BROWSER=/path/to/browser" >&2; exit 1; }

bundle() { npx -y esbuild "$@" --bundle --log-level=error; }
bundle "$REPO/src/code/main.ts" --outfile="$WOUT/code.js"
for one in cover screenshots debugger; do
  bundle "$HERE/$one.ts" --platform=node --format=esm --outfile="$WOUT/$one.mjs"
  node "$WOUT/$one.mjs" "$REPO" "$WOUT"
done

case $WOUT in /*) URL="file://$WOUT" ;; *) URL="file:///$WOUT" ;; esac
# shot <name> <width> <height> <scale>
shot() {
  "$BROWSER" --headless=new --disable-gpu --no-first-run --user-data-dir="$WOUT/browser" --hide-scrollbars \
    --virtual-time-budget=3000 --force-device-scale-factor="$4" --window-size="$2,$3" \
    --screenshot="$WOUT/$1.png" "$URL/$1.html" >/dev/null 2>&1
  cp "$OUT/$1.png" "$REPO/resources/$1.png"
  echo "resources/$1.png"
}
shot cover 1600 1000 1
shot screenshot 1440 900 2
shot screenshot-light 1440 900 2
shot screenshot-idea 1440 900 2
shot debugger 1440 860 2
