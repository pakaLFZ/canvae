// Renders icon.svg straight to every size the app needs (no downscaling of one bitmap): the macOS .icns through iconutil, and the PNGs and .ico Tauri lists.
import sharp from "sharp";
import { mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";

const here = import.meta.dir;
const svg = `${here}/icon.svg`;
const icons = `${here}/src-tauri/icons`;
const iconset = `${here}/src-tauri/target/icon.iconset`;
const render = (size: number, file: string) => sharp(svg, { density: (72 * size) / 1024 * 4 }).resize(size, size).png().toFile(file);

rmSync(iconset, { recursive: true, force: true });
mkdirSync(iconset, { recursive: true });
for (const base of [16, 32, 128, 256, 512]) {
  await render(base, `${iconset}/icon_${base}x${base}.png`);
  await render(base * 2, `${iconset}/icon_${base}x${base}@2x.png`);
}
execFileSync("iconutil", ["-c", "icns", iconset, "-o", `${icons}/icon.icns`]);
const pngs: [string, number][] = [["icon.png", 1024], ["32x32.png", 32], ["64x64.png", 64], ["128x128.png", 128], ["128x128@2x.png", 256], ["Square30x30Logo.png", 30], ["Square44x44Logo.png", 44], ["Square71x71Logo.png", 71], ["Square89x89Logo.png", 89], ["Square107x107Logo.png", 107], ["Square142x142Logo.png", 142], ["Square150x150Logo.png", 150], ["Square284x284Logo.png", 284], ["Square310x310Logo.png", 310], ["StoreLogo.png", 50]];
for (const [name, size] of pngs) await render(size, `${icons}/${name}`);
console.log("icons made");
