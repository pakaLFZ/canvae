"""Runs the canvae executable shipped in this wheel, passing every argument through."""
import os
import subprocess
import sys
from pathlib import Path


def main() -> None:
    app = Path(__file__).resolve().parent / "app"
    executable = app / ("canvae.exe" if os.name == "nt" else "canvae")
    if os.name == "nt":
        sys.exit(subprocess.call([str(executable), *sys.argv[1:]]))
    os.execv(executable, [str(executable), *sys.argv[1:]])


if __name__ == "__main__":
    main()
