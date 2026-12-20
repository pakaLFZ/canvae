#!/usr/bin/env bash
# Windows counterpart of build.sh: stages the canvae server with bun.exe beside it, then builds an NSIS installer.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/.."
# The running app and its server lock files the build replaces: close the app, stop the server of the default workspace.
taskkill //IM canvae-desktop.exe //F >/dev/null 2>&1 || true
(cd "$root" && bun src/cli/main.ts stop "$HOME/canvae-boards" >/dev/null 2>&1) || true
(cd "$root" && bun install --frozen-lockfile)
(cd "$root/web" && bun install --frozen-lockfile && bunx vite build)
rm -rf "$here/app"
mkdir -p "$here/app/web"
cp -R "$root/src" "$root/skill" "$root/package.json" "$root/bun.lock" "$root/LICENSE" "$here/app/"
cp -R "$root/web/dist" "$here/app/web/dist"
(cd "$here/app" && bun install --production --frozen-lockfile)
cp "$(command -v bun)" "$here/app/bun.exe"
cd "$here"
bun install
bunx tauri build "$@"
