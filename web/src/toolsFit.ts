/**
 * The tools at the foot of the browser window keep between the open panels: in the window's middle while there is room, else as near it as the panels allow, and what doesn't fit folds into "..." (desktop/inject/fold.js). Where not even the first five tools fit, the panels have the foot to themselves, as the comments' sheet has in a small window. In the desktop app the tools stand in the window's top row, which fits them itself (desktop/inject/top-row.js).
 */
import { useLayoutEffect, useRef } from "react";
import "../../desktop/inject/fold.js";

interface Fold {
  STEPS: string[][];
  tool(label: string): string;
  create(steps: string[][]): { more: HTMLButtonElement; fit(fits: () => boolean): boolean; mark(): void };
}

const GAP = 12;
const { __canvaeFold: fold, __canvaeRow: inTopRow } = window as unknown as { __canvaeFold?: Fold; __canvaeRow?: boolean };

/** An open panel that reaches down to the tools, where it stands once it has slid in; null for a closed one. */
function beside(selector: string, width: string, tools: HTMLElement): { left: number; right: number } | null {
  const panel = document.querySelector<HTMLElement>(selector);
  const open = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(width)) > 0;
  if (!panel || !open || panel.offsetTop + panel.offsetHeight <= tools.offsetTop) return null;
  return { left: panel.offsetLeft, right: panel.offsetLeft + panel.offsetWidth };
}

export function useToolsFit() {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tools = row.current;
    if (!tools || !fold || inTopRow) return;
    const { more, fit, mark } = fold.create([[fold.tool("Delete")], ...fold.STEPS]);
    more.classList.add("icon-button");
    tools.append(more);
    const refit = () => {
      const left = (beside(".rail", "--rail-w", tools)?.right ?? 0) + GAP;
      const right = (beside(".side-panel", "--panel-w", tools)?.left ?? innerWidth) - GAP;
      const fits = fit(() => tools.offsetWidth <= right - left);
      const half = tools.offsetWidth / 2;
      tools.style.left = `${Math.max(left + half, Math.min(innerWidth / 2, right - half))}px`;
      tools.toggleAttribute("data-no-room", !fits);
    };
    const sizes = new ResizeObserver(refit);
    sizes.observe(tools);
    const panels = new MutationObserver(refit);
    panels.observe(document.documentElement, { attributeFilter: ["style"] });
    const marks = new MutationObserver(mark);
    marks.observe(tools, { subtree: true, attributeFilter: ["aria-pressed"] });
    addEventListener("resize", refit);
    refit();
    return () => {
      sizes.disconnect();
      panels.disconnect();
      marks.disconnect();
      removeEventListener("resize", refit);
      more.remove();
    };
  }, []);
  return row;
}
