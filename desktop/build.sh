#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/.."
export PATH="$HOME/.bun/bin:$HOME/.cargo/bin:/usr/local/bin:$PATH"
(cd "$root" && bun install --frozen-lockfile)
(cd "$root/web" && bun install --frozen-lockfile && bunx vite build)
rm -rf "$here/app"
mkdir -p "$here/app/web"
cp -R "$root/src" "$root/skill" "$root/package.json" "$root/bun.lock" "$root/LICENSE" "$here/app/"
cp -R "$root/web/dist" "$here/app/web/dist"
(cd "$here/app" && bun install --production --frozen-lockfile)
cp "$(command -v bun)" "$here/app/bun"
cd "$here"
bun install
[ -f src-tauri/icons/icon.icns ] || (bun -e 'require("sharp")("icon.svg",{density:300}).resize(1024,1024).png().toFile("icon.png")' && bunx tauri icon icon.png)
bunx tauri build --bundles app,dmg "$@"
