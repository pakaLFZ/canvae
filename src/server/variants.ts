/**
 * Narrower copies of a board's raster pictures (card images, covers, posters), so a browser decodes the pixels a picture fills on screen and not the full 450 dpi file. A copy is made once per source and width, at one of PICTURE_WIDTHS (the narrowest that covers the width asked for), and kept as `<state>/variants/<sha256 of the source bytes>-<width>.<extension>`; a source no wider than that width is sent as it is.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import sharp from "sharp";

export const PICTURE_WIDTHS = [256, 512, 1024, 2048];
const RESIZABLE = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const made = new Map<string, Promise<string>>();

export const isResizable = (file: string) => RESIZABLE.has(extname(file).toLowerCase());

/** The file to send for `file` shown `wanted` device pixels wide: its copy at the snapped width, made now if needed, or the file itself when it is not a PNG, JPEG or WebP, is no wider, or `wanted` is past the widest copy. */
export function pictureFor(file: string, wanted: number, variantsDir: string): Promise<string> {
  const width = PICTURE_WIDTHS.find((w) => w >= wanted);
  if (!width || !isResizable(file) || !existsSync(file)) return Promise.resolve(file);
  const stat = statSync(file);
  const key = `${file}:${stat.mtimeMs}:${stat.size}:${width}`;
  let copy = made.get(key);
  if (!copy) {
    copy = makeCopy(file, width, variantsDir).catch(() => file);
    made.set(key, copy);
  }
  return copy;
}

async function makeCopy(file: string, width: number, variantsDir: string): Promise<string> {
  const source = readFileSync(file);
  const target = join(variantsDir, `${createHash("sha256").update(source).digest("hex")}-${width}${extname(file).toLowerCase()}`);
  if (existsSync(target)) return target;
  const { width: sourceWidth } = await sharp(source).metadata();
  if (!sourceWidth || sourceWidth <= width) return file;
  const picture = await sharp(source).resize({ width }).toBuffer();
  mkdirSync(variantsDir, { recursive: true });
  writeFileSync(`${target}.part`, picture);
  renameSync(`${target}.part`, target);
  return target;
}
