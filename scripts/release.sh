#!/bin/sh
# Builds a universal (Apple Silicon + Intel), ad-hoc signed Roshi.app and publishes it as a GitHub
# release tagged with the version in src-tauri/tauri.conf.json. install.sh downloads its Roshi.zip.
#
# Needs: rustup targets aarch64-apple-darwin and x86_64-apple-darwin, `gh` logged in, HEAD pushed,
# and a "## <version> — <date>" section in CHANGELOG.md. With --build it only builds the zip.
set -eu
cd "$(dirname "$0")/.."

version="$(node -p 'require("./src-tauri/tauri.conf.json").version')"
tag="v$version"
bundle="src-tauri/target/universal-apple-darwin/release/bundle"
zip="$bundle/Roshi.zip"

if [ -n "$(git status --porcelain)" ]; then
  echo "Commit your changes first: the release is tagged at HEAD." >&2
  exit 1
fi
notes="$(awk -v v="$version" '/^## /{on=($2==v);next} on' CHANGELOG.md)"
if [ -z "$notes" ]; then
  echo "Describe $version in CHANGELOG.md first (a \"## $version — <date>\" section)." >&2
  exit 1
fi

pnpm install --frozen-lockfile
# Keeps the paths of this Mac out of the program.
export RUSTFLAGS="--remap-path-prefix=$HOME=~"
pnpm tauri build --target universal-apple-darwin --bundles app -- --locked
codesign --verify --strict "$bundle/macos/Roshi.app"
rm -f "$zip"
ditto -c -k --keepParent "$bundle/macos/Roshi.app" "$zip"
echo "Built $zip"
[ "${1:-}" = "--build" ] && exit 0

git fetch -q origin main
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  echo "Push first: HEAD isn't what's on main." >&2
  exit 1
fi
gh release create "$tag" "$zip" --title "Roshi $version" --notes "$notes" --target "$(git rev-parse HEAD)"
