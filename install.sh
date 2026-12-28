#!/bin/sh
# Installs (or updates) Roshi from the latest GitHub release:
#   curl -fsSL https://raw.githubusercontent.com/jannikb9/roshi/main/install.sh | sh
#
# The app goes to /Applications, where the prompts that Roshi gives to agents expect it, and the
# `roshi` command is linked into ~/.local/bin. Boards are kept elsewhere, and stay as they are.
set -eu

url="https://github.com/jannikb9/roshi/releases/latest/download/Roshi.zip"
apps="/Applications"
bin="$HOME/.local/bin"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Roshi runs on macOS only." >&2
  exit 1
fi
if [ ! -w "$apps" ]; then
  echo "You can't write to $apps, and Roshi has to be there. Run this as an administrator of this Mac." >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

echo "Downloading Roshi…"
curl -fSL --progress-bar "$url" -o "$tmp/Roshi.zip"
ditto -x -k "$tmp/Roshi.zip" "$tmp"
codesign --verify --strict "$tmp/Roshi.app"

# Replace the bundle rather than copying over it: macOS kills a binary that was overwritten in place.
rm -rf "$apps/Roshi.app"
mv "$tmp/Roshi.app" "$apps/Roshi.app"

mkdir -p "$bin"
ln -sf "$apps/Roshi.app/Contents/MacOS/roshi" "$bin/roshi"

echo "Installed $apps/Roshi.app and $bin/roshi"
case ":$PATH:" in
  *":$bin:"*) ;;
  *) echo "Add $bin to your PATH to use the roshi command yourself. Agents don't need it." ;;
esac
if pgrep -xq roshi; then
  echo "Roshi is running: quit and reopen it to use the new version."
fi
