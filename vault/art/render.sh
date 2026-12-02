#!/bin/sh
# Renders the vault's README artwork from art.html with headless Chrome.
cd "$(dirname "$0")"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
ART="file:///$(pwd -W 2>/dev/null || pwd)/art.html"
OUT="$(pwd -W 2>/dev/null || pwd)/../assets"
mkdir -p ../assets

shot() { # name w h scale
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files --default-background-color=00000000 \
    --force-device-scale-factor="$4" --window-size="$2,$3" --virtual-time-budget=3000 \
    --screenshot="$OUT/$1.png" "$ART#$1" 2>/dev/null
}

shot banner 1280 440 2
shot how 1280 640 2
ls -la "$OUT"
