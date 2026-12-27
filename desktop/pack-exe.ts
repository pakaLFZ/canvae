// Makes the portable exe: the app's program with the folder it runs on behind it in the same file (src-tauri/src/portable.rs
// unpacks it on the first start). Usage: bun pack-exe.ts <program.exe> <folder> <result.exe>
// The footer: length of the payload and size it unpacks to (8 bytes each), the first 16 digits of its SHA-256, and a mark.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, createWriteStream, existsSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { constants, createZstdCompress } from "node:zlib";

const MARK = "ONEEXE01";
const FOOTER = 40;
const [program, folder, result] = process.argv.slice(2);
if (!program || !folder || !result) throw new Error("usage: bun pack-exe.ts <program.exe> <folder> <result.exe>");
const last = readFileSync(program).subarray(-8).toString("latin1");
if (last === MARK) throw new Error(`${program} already carries a folder`);

/** Counts the bytes that pass, and hands each piece to `see`. */
const counted = (see: (piece: Buffer) => void) => new Transform({ transform(piece, _, next) { see(piece); next(null, piece); } });

const payload = `${result}.payload`;
let unpacked = 0;
const hash = createHash("sha256");
// Windows' own tar, by its full path: Git's takes C: for the name of a machine.
const tar = spawn(`${process.env.SystemRoot}\\System32\\tar.exe`, ["-c", "-f", "-", "--format", "pax", "-C", folder, "."], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
const ended = new Promise<void>((good, bad) => tar.on("close", (code) => (code ? bad(new Error(`tar stopped with ${code}`)) : good())));
const squeeze = createZstdCompress({ params: { [constants.ZSTD_c_compressionLevel]: 19, [constants.ZSTD_c_windowLog]: 25, [constants.ZSTD_c_enableLongDistanceMatching]: 1, [constants.ZSTD_c_checksumFlag]: 1, [constants.ZSTD_c_nbWorkers]: 4 } });
await Promise.all([ended, pipeline(tar.stdout!, counted((piece) => (unpacked += piece.length)), squeeze, counted((piece) => hash.update(piece)), createWriteStream(payload))]);

const footer = Buffer.alloc(FOOTER);
const length = statSync(payload).size;
footer.writeBigUInt64LE(BigInt(length), 0);
footer.writeBigUInt64LE(BigInt(unpacked), 8);
footer.write(hash.digest("hex").slice(0, 16), 16, "latin1");
footer.write(MARK, 32, "latin1");
const part = `${result}.part`;
copyFileSync(program, part);
await pipeline(createReadStream(payload), createWriteStream(part, { flags: "a" }));
await pipeline([footer], createWriteStream(part, { flags: "a" }));
rmSync(payload);
if (existsSync(result)) rmSync(result);
renameSync(part, result);
const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;
console.log(`${result}: ${mb(statSync(result).size)}, the folder is ${mb(unpacked)} unpacked and ${mb(length)} packed, id ${footer.toString("latin1", 16, 32)}`);
