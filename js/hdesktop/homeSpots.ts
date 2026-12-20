/*
 * Where things stand on the Home desktop: down a column from the right edge,
 * and the next column to the left when one is full. Apart from the page (its
 * size is given), so its rules are tested: js/test/homeSpots.test.ts.
 */

export interface Spot { x: number; y: number }
export interface Area { width: number; height: number }

/** Nearer than this, two things stand on each other. */
const APART = 100;
/** The grid: a column's width, a row's height, where the first stands, and how much room a thing takes. */
const COLUMN = 120, ROW = 120, TOP = 64, RIGHT = 140, TALL = 110;

export function overlaps(a: Spot, b: Spot): boolean {
  return Math.abs(a.x - b.x) < APART && Math.abs(a.y - b.y) < APART;
}

/**
 * A place nothing of `taken` stands on. The columns go left as they fill;
 * the leftmost (at the edge) goes on down past the bottom, so there's always one.
 */
export function freeSpot(taken: readonly Spot[], area: Area): Spot {
  for (let x = Math.max(0, area.width - RIGHT); ; x = Math.max(0, x - COLUMN)) {
    const last = x === 0;
    for (let y = TOP; last || y + TALL <= area.height; y += ROW) {
      const at = { x, y };
      if (!taken.some(t => overlaps(t, at))) return at;
    }
  }
}

/** Places for `n` things, one after another, none on another or on what's `taken`. */
export function freeSpots(n: number, taken: readonly Spot[], area: Area): Spot[] {
  const now = [...taken];
  return Array.from({ length: n }, () => { const at = freeSpot(now, area); now.push(at); return at; });
}
