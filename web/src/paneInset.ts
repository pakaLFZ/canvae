/** How far (px) the side panes stand in from the window's edge: the stylesheet's --inset, which the desktop app sets to 0. */
export const paneInset = (): number => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--inset")) || 0;
