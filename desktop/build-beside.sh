#!/usr/bin/env bash
# Builds the Windows app under another name, beside one that is running: nothing is stopped, and no file the running app
# holds is written (build-windows.sh ends the app first, since it builds over it). Usage: ./build-beside.sh [name]
# Result: desktop/beside/<name>/<name>.exe with its own app folder, whose runtime and packages are hard links to desktop/app
# (made by build-windows.sh), so a copy takes a few MB. The compiler's files are deleted afterwards; the build stops when
# less than MIN_FREE_MB is left on the disk.
set -euo pipefail
name="${1:-canvae-next}"
here="$(cd "$(dirname "$0")" && pwd)"
root="$here/.."
out="$here/beside/$name"
work="$here/src-tauri/target/beside-build"
min="${MIN_FREE_MB:-200}"
# Two crates at a time: more fill the memory, and Windows then grows its page file by several GB on the same disk.
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}" CARGO_PROFILE_RELEASE_DEBUG=0 CARGO_PROFILE_RELEASE_STRIP=symbols
[ -f "$here/app/bun.exe" ] || { echo "desktop/app is missing: run build-windows.sh once first" >&2; exit 1; }
trap 'rm -rf "$work"' EXIT

mkdir -p "$work"
(cd "$root/web" && bunx vite build)
# null, not {}: the setting is merged over tauri.conf.json, and {} would leave its 200 MB of resources to be copied.
cd "$here"
bunx tauri build --no-bundle --config '{"bundle":{"resources":null}}' -- --target-dir "$work" &
build=$!
while kill -0 "$build" 2>/dev/null; do
  free="$(df -m "$here" | awk 'NR==2 {print $4}')"
  if [ "$free" -lt "$min" ]; then
    echo "stopped: only $free MB free on the disk" >&2
    taskkill //PID "$(cat /proc/$build/winpid)" //T //F >/dev/null 2>&1 || kill "$build"
    wait "$build" || true
    exit 1
  fi
  sleep 3
done
wait "$build"

rm -rf "$out/app"
mkdir -p "$out"
cp -al "$here/app" "$out/app"
rm -rf "$out/app/src" "$out/app/skill" "$out/app/web"
mkdir -p "$out/app/web"
cp -R "$root/src" "$root/skill" "$out/app/"
cp -R "$root/web/dist" "$out/app/web/dist"
cp "$work/release/canvae-desktop.exe" "$out/$name.exe"
echo "built $out/$name.exe"
