#!/bin/sh
# Builds a universal (Apple Silicon + Intel), ad-hoc signed Roshi.app and publishes it as a GitHub
# release tagged with the version in src-tauri/tauri.conf.json. install.sh downloads its Roshi.zip,
# and the app updates itself from its latest.json and Roshi.app.tar.gz.
#
# Needs: rustup targets aarch64-apple-darwin and x86_64-apple-darwin, `gh` logged in, HEAD pushed,
# a "## <version> — <date>" section in CHANGELOG.md, and the updater's signing key at
# ~/.tauri/roshi.key. It asks for the key's passphrase, unless TAURI_SIGNING_PRIVATE_KEY_PASSWORD
# has it. With --build it only builds the zip, which needs no key.
#
# The key was made with `pnpm tauri signer generate -w ~/.tauri/roshi.key`, and its public half is
# in tauri.conf.json. Installed apps only accept updates signed with it, so keep a backup.
set -eu
cd "$(dirname "$0")/.."

version="$(node -p 'require("./src-tauri/tauri.conf.json").version')"
tag="v$version"
key="$HOME/.tauri/roshi.key"
bundle="src-tauri/target/universal-apple-darwin/release/bundle"
app="$bundle/macos/Roshi.app"
tarball="$app.tar.gz"
zip="$bundle/Roshi.zip"
only_build=""
[ "${1:-}" = "--build" ] && only_build=1
# Only Roshi's key signs Roshi, not one that the shell exports for another app.
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PATH

if [ -n "$(git status --porcelain)" ]; then
  echo "Commit your changes first: the release is tagged at HEAD." >&2
  exit 1
fi
if ! grep -q "^## $version " CHANGELOG.md; then
  echo "Describe $version in CHANGELOG.md first (a \"## $version — <date>\" section)." >&2
  exit 1
fi

if [ -z "$only_build" ]; then
  git fetch -q origin main
  if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
    echo "Push first: HEAD isn't what's on main." >&2
    exit 1
  fi
  if gh release view "$tag" >/dev/null 2>&1; then
    echo "Release $tag exists already: bump the version in src-tauri/tauri.conf.json." >&2
    exit 1
  fi
  if [ ! -f "$key" ]; then
    echo "The updater's signing key $key is missing." >&2
    exit 1
  fi
  if [ -z "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD+set}" ]; then
    if [ ! -t 0 ]; then
      echo "Run this in a terminal: it asks for the signing key's passphrase." >&2
      exit 1
    fi
    printf "Passphrase for %s: " "$key"
    trap 'stty echo' EXIT
    trap 'exit 1' INT TERM
    stty -echo
    read -r TAURI_SIGNING_PRIVATE_KEY_PASSWORD
    stty echo
    echo
  fi
  export TAURI_SIGNING_PRIVATE_KEY_PASSWORD
  # A wrong passphrase or key fails now, not after the build, or worse, in the installed apps.
  check="$(mktemp -d)"
  echo "check" > "$check/file"
  if ! out="$(pnpm tauri signer sign -f "$key" "$check/file" 2>&1)"; then
    rm -rf "$check"
    printf 'Signing a test file with %s failed. Is the passphrase right?\n%s\n' "$key" "$out" >&2
    exit 1
  fi
  # A signature and a public key both name their key in bytes 2 to 10.
  if ! node -e '
    const id = (text) => Buffer.from(Buffer.from(text, "base64").toString().split("\n")[1] ?? "", "base64").subarray(2, 10).toString("hex");
    const own = id(require("./src-tauri/tauri.conf.json").plugins.updater.pubkey);
    process.exit(own && own === id(require("fs").readFileSync(process.argv[1], "utf8")) ? 0 : 1);
  ' "$check/file.sig"; then
    rm -rf "$check"
    echo "$key doesn't belong to the public key in src-tauri/tauri.conf.json: installed apps would refuse the update." >&2
    exit 1
  fi
  rm -rf "$check"
  # Only for the build, as `signer sign` takes the key as -f.
  export TAURI_SIGNING_PRIVATE_KEY="$key"
fi

pnpm install --frozen-lockfile
# Keeps the paths of this Mac out of the program.
export RUSTFLAGS="--remap-path-prefix=$HOME=~"
updater=true
[ -n "$only_build" ] && updater=false
pnpm tauri build --target universal-apple-darwin --bundles app \
  --config "{\"bundle\":{\"createUpdaterArtifacts\":$updater}}" -- --locked
codesign --verify --strict "$app"
rm -f "$zip"
ditto -c -k --keepParent "$app" "$zip"
echo "Built $zip"
[ -n "$only_build" ] && exit 0
node scripts/release-files.mjs "$version" "$tarball" "$bundle"

# gh publishes a release only once its files are uploaded, and deletes its draft if that fails, so
# after a dropped connection this can start over.
tries=3
try=1
until gh release create "$tag" "$zip" "$tarball" "$bundle/latest.json" \
  --title "Roshi $version" --notes-file "$bundle/notes.md" --target "$(git rev-parse HEAD)"; do
  # It was published after all, and only the answer got lost.
  if gh release view "$tag" >/dev/null 2>&1; then
    break
  fi
  if [ "$try" -ge "$tries" ]; then
    echo "Uploading the release failed $tries times. The build is still in $bundle: run this script's last gh release create by hand to publish it." >&2
    exit 1
  fi
  try=$((try + 1))
  echo "Uploading the release failed. Trying again in 10 seconds ($try of $tries)…" >&2
  sleep 10
done
