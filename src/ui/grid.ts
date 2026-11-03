/**
 * Item lists as a grid instead of the stock sideways carousel, as src/game/PROGRAM/INTERFACE/potc_grid.c in the
 * patch draws them. It reads the lists the screens already build and keeps the list's .current, which is what
 * the screens' code uses, so buying, selling and fitting work exactly as before. All in the interface's 640x480.
 */

export const GRID_CELL = 62;
export const GRID_PAD = 4;

export type GridCounts = "store" | "trader" | "caliber";

export interface GridSpec {
  x: number;
  y: number;
  cols: number;
  rows: number;
  /** Which imgN and texN hold the icon. */
  layer: number;
  /** A small corner icon's layer, or 0. */
  flag: number;
  /** A click on the selected cell acts on it, by this command or event. Otherwise clicks only select. */
  act?: { command: string } | { event: string } | { button: string } | { box: "one" | "two" };
  /** Which numbers the owner of the screens fills in. Trade screens also get the line that explains them. */
  counts?: GridCounts;
  /** The list attribute that names the selected entry, shown under the grid as the carousel showed it. */
  caption?: string;
  /** The grid's own lines replace the screen's help line. */
  noHelp?: boolean;
}

const TRADE = { x: 10, y: 39, cols: 10, rows: 2, noHelp: true };

const GRIDS: Record<string, Record<string, GridSpec>> = {
  "store.ini": { scrollitems: { ...TRADE, layer: 2, flag: 3, counts: "store" } },
  "itemstrade.ini": { itemslist: { ...TRADE, layer: 1, flag: 0, counts: "trader" } },
  "items.ini": { itemslist: { x: 10, y: 39, cols: 10, rows: 2, layer: 1, flag: 2, noHelp: true, act: { button: "EQUIP_BUTTON" } } },
  "shipyard.ini": { scrollitems: { x: 10, y: 39, cols: 10, rows: 2, layer: 2, flag: 0, caption: "img2", act: { command: "activate" } } },
  "itemsbox.ini": {
    one_itemslist: { x: 136, y: 39, cols: 8, rows: 2, layer: 1, flag: 0, act: { box: "one" } },
    two_itemslist: { x: 136, y: 302, cols: 8, rows: 2, layer: 1, flag: 0, act: { box: "two" } },
  },
  "cannons.ini": { scrollcannons: { x: 10, y: 39, cols: 10, rows: 2, layer: 2, flag: 0, caption: "str1", counts: "caliber", noHelp: true, act: { event: "installSelect" } } },
};

export function gridFor(screen: string, node: string): GridSpec | null {
  return GRIDS[screen.toLowerCase()]?.[node.toLowerCase()] ?? null;
}

/** The last row start that still fills the page, or 0. */
function lastFirst(spec: GridSpec, size: number): number {
  const over = (spec.cols - (size % spec.cols)) % spec.cols;
  return Math.max(0, size - spec.cols * spec.rows + over);
}

/** Keeps the selection on the page, a whole row at a time. */
export function keepInView(spec: GridSpec, first: number, current: number, size: number): number {
  const page = spec.cols * spec.rows;
  const row = current - current % spec.cols;
  let next = first;
  if (current < next) next = row;
  if (current >= next + page) next = row - (spec.rows - 1) * spec.cols;
  return Math.max(0, Math.min(next, lastFirst(spec, size)));
}

/** The wheel moves by whole rows and brings the selection along. */
export function wheelGrid(spec: GridSpec, first: number, current: number, size: number, delta: number): { first: number; current: number } {
  const next = Math.max(0, Math.min(first + delta * spec.cols, lastFirst(spec, size)));
  const inPage = Math.max(next, Math.min(current, next + spec.cols * spec.rows - 1));
  return { first: next, current: Math.min(inPage, size - 1) };
}

/** The list index under a point, or -1. */
export function cellAt(spec: GridSpec, first: number, size: number, x: number, y: number): number {
  const gx = x - spec.x;
  const gy = y - spec.y;
  if (gx < 0 || gy < 0) return -1;
  const col = Math.floor(gx / GRID_CELL);
  const row = Math.floor(gy / GRID_CELL);
  if (col >= spec.cols || row >= spec.rows) return -1;
  const index = first + row * spec.cols + col;
  return index < size ? index : -1;
}

/** "row 2 of 4", or nothing when everything fits. */
export function rowText(spec: GridSpec, first: number, size: number): string {
  if (size <= spec.cols * spec.rows) return "";
  const total = Math.floor((size + spec.cols - 1) / spec.cols) - spec.rows + 1;
  return `row ${Math.floor(first / spec.cols) + 1} of ${total}`;
}

/** A quantity from a list entry's text, which the carousel marks with #. */
export function countOf(text: string): string {
  return text.startsWith("#") ? text.slice(1) : "";
}
