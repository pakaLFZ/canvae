/**
 * The board's figure and group numbers on disk, `numbers.json` beside board.json: each number is written when it is first given, so it stays with its card however the board changes (src/core/numbers.ts). A board with no such file is numbered by its cards' places the first time it is read.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { parseRecord } from "../core/board.js";
import { fillNumbers, noNumbers, type Numbers } from "../core/numbers.js";
import { writeAtomic, type BoardStore } from "./store.js";

const numbersFile = z
  .object({
    figures: z.record(z.string(), z.number().int().positive()),
    groups: z.record(z.string(), z.string().regex(/^\d+(\.\d+)*$/)),
    last: z.record(z.string(), z.number().int().nonnegative()),
  })
  .strict();

export class NumberBook {
  private numbers: Numbers;
  private readonly path: string;

  constructor(private readonly store: BoardStore) {
    this.path = join(store.root, "numbers.json");
    this.numbers = existsSync(this.path) ? parseRecord(numbersFile, JSON.parse(readFileSync(this.path, "utf8")), this.path, `fix ${this.path}, or delete it to number the board afresh`) : noNumbers();
  }

  /** Every number of the board; cards and sections without one are given theirs, and kept. Figures are numbered only while the board shows figure numbers. */
  current(): Numbers {
    const pages = this.store.board.pages.map((id) => ({ id, cards: this.store.cardsOf(id) }));
    if (fillNumbers(this.numbers, pages, !!this.store.board.figureNumbers)) this.write();
    return this.numbers;
  }

  /** Number the board afresh by the cards' places; returns the numbers before and after, so the change can be undone. */
  renumber(): { before: Numbers; after: Numbers } {
    const before = this.current();
    this.numbers = noNumbers();
    const after = this.current();
    this.write();
    return { before, after };
  }

  /** Put back numbers that `renumber` returned. */
  replace(raw: unknown): Numbers {
    this.numbers = parseRecord(numbersFile, raw, "the numbers", "send the numbers a renumbering returned");
    this.write();
    return this.current();
  }

  private write(): void {
    writeAtomic(this.path, `${JSON.stringify(this.numbers, null, 2)}\n`);
  }
}
