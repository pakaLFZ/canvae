/**
 * Whether this page draws the one top row itself: a board in a browser tab of a computer. The desktop app has put its own
 * there before the page runs; the home page and a phone have none (the phone keeps the tools at the foot, where the thumb is), nor have a frame and the server's pictures (?shot).
 */
import { TOKEN } from "./model";

const page = window as unknown as { __canvaeTitlebar?: boolean; __canvaeBrowserRow?: boolean };
const picture = new URLSearchParams(location.search).has("shot");
page.__canvaeBrowserRow = Boolean(TOKEN) && window.top === window && !page.__canvaeTitlebar && !picture && matchMedia("(min-width: 640px) and (pointer: fine)").matches;
