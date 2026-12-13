"""Builds one wheel per platform into dist-pypi/: the web app, then a single-file canvae executable per platform (bun build --compile), packed with the web app, the manual and the Python launcher in pypi/canvae."""
import base64
import csv
import hashlib
import io
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "dist-pypi"
BUILD = ROOT / ".build-pypi"
VERSION = json.loads((ROOT / "package.json").read_text())["version"]
TARGETS = {
    "bun-linux-x64-baseline": "manylinux_2_17_x86_64.manylinux2014_x86_64",
    "bun-linux-arm64": "manylinux_2_17_aarch64.manylinux2014_aarch64",
    "bun-darwin-x64": "macosx_13_0_x86_64",
    "bun-darwin-arm64": "macosx_13_0_arm64",
    "bun-windows-x64-baseline": "win_amd64",
}
only = sys.argv[1:]

subprocess.run(["bun", "install", "--frozen-lockfile"], cwd=ROOT, check=True)
subprocess.run(["bun", "install", "--frozen-lockfile"], cwd=ROOT / "web", check=True)
subprocess.run(["bunx", "vite", "build"], cwd=ROOT / "web", check=True)
OUT.mkdir(exist_ok=True)

shared = []
for path in sorted((ROOT / "web" / "dist").rglob("*")):
    if path.is_file():
        shared.append((path, "canvae/app/web/dist/" + path.relative_to(ROOT / "web" / "dist").as_posix()))
for name in ["SKILL.md", "llms.txt"]:
    shared.append((ROOT / "skill" / name, "canvae/app/skill/" + name))
for path in sorted((ROOT / "pypi" / "canvae").glob("*.py")):
    shared.append((path, "canvae/" + path.name))
shared.append((ROOT / "LICENSE", f"canvae-{VERSION}.dist-info/licenses/LICENSE"))

metadata = "\n".join([
    "Metadata-Version: 2.4",
    "Name: canvae",
    f"Version: {VERSION}",
    "Summary: Live research boards: script cards, charts, tables, viewers, controls and comments on a canvas, driven from the command line",
    "License-Expression: Apache-2.0",
    "License-File: LICENSE",
    "Requires-Python: >=3.8",
    "Project-URL: Source, https://github.com/pakaLFZ/canvae",
    "Description-Content-Type: text/markdown",
    "",
    (ROOT / "README.md").read_text(),
])
entry_points = "[console_scripts]\ncanvae = canvae.__main__:main\n"

for target, tag in TARGETS.items():
    if only and target not in only:
        continue
    executable = "canvae.exe" if "windows" in target else "canvae"
    build = BUILD / target
    shutil.rmtree(build, ignore_errors=True)
    build.mkdir(parents=True)
    subprocess.run(["bun", "build", "--compile", "--minify", "--external", "playwright", f"--target={target}", "--outfile", str(build / executable), "src/cli/main.ts"], cwd=ROOT, check=True)
    wheel_file = OUT / f"canvae-{VERSION}-py3-none-{tag}.whl"
    dist_info = f"canvae-{VERSION}.dist-info"
    wheel_text = f"Wheel-Version: 1.0\nGenerator: canvae build-wheels.py\nRoot-Is-Purelib: false\nTag: py3-none-{tag}\n"
    files = list(shared)
    files.append((build / executable, f"canvae/app/{executable}"))
    written = {
        f"{dist_info}/METADATA": metadata.encode(),
        f"{dist_info}/WHEEL": wheel_text.encode(),
        f"{dist_info}/entry_points.txt": entry_points.encode(),
    }
    records = []
    with zipfile.ZipFile(wheel_file, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as wheel:
        for source, name in files:
            data = source.read_bytes()
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            mode = 0o755 if name.endswith("/" + executable) else 0o644
            info.external_attr = (0o100000 | mode) << 16
            wheel.writestr(info, data)
            digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
            records.append([name, f"sha256={digest}", str(len(data))])
        for name, data in written.items():
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = (0o100000 | 0o644) << 16
            wheel.writestr(info, data)
            digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode()
            records.append([name, f"sha256={digest}", str(len(data))])
        records.append([f"{dist_info}/RECORD", "", ""])
        record = io.StringIO()
        csv.writer(record, lineterminator="\n").writerows(records)
        info = zipfile.ZipInfo(f"{dist_info}/RECORD", date_time=(2026, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = (0o100000 | 0o644) << 16
        wheel.writestr(info, record.getvalue())
    print(f"{wheel_file.name}  {wheel_file.stat().st_size / 1e6:.1f} MB")

shutil.rmtree(BUILD, ignore_errors=True)
