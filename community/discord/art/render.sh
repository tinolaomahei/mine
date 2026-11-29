#!/bin/sh
# Renders every Discord asset from art.html with headless Chrome.
cd "$(dirname "$0")"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
ART="file:///$(pwd -W 2>/dev/null || pwd)/art.html"
OUT="$(pwd -W 2>/dev/null || pwd)/../assets"

shot() { # name w h scale
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 \
    --force-device-scale-factor="$4" --window-size="$2,$3" --virtual-time-budget=3000 \
    --screenshot="$OUT/$1.png" "$ART#$1,$2,$3" 2>/dev/null
}

shot icon 1024 1024 1
shot emoji-mark 128 128 4
shot emoji-m 128 128 4
shot banner 960 540 2
shot splash 1920 1080 1
shot welcome 1200 420 2
shot rules 1200 420 2
shot help 1200 420 2
shot readme-banner 1280 440 2
ls -la "$OUT"
