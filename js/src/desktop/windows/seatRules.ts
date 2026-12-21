/*
 * Who may sit where in a window's seats (seats.ts), apart from the page, so
 * the rules are tested: js/test/seatRules.test.ts.
 *
 * A seat is free when it's empty, or its sitter has left the room (it's then
 * up for taking: a game isn't stuck because someone closed their tab). One
 * seat a person: sitting somewhere else is getting up from where you were.
 */

/** Someone in a seat: enough to show them when they're not around. */
export interface Sitter { user: string; name: string; avatar?: string | null }

export type SeatList = readonly (Sitter | null)[];

/** Is seat `i` free for `me`? (Theirs already counts: moving to it changes nothing.) */
export function isFree(now: SeatList, i: number, isHere: (user: string) => boolean): boolean {
  const s = now[i];
  return s === null || s === undefined || !isHere(s.user);
}

/** Is anyone who's here seated? (Those who left hold nothing: the window isn't theirs to keep from the others.) */
export function isHeld(now: SeatList, isHere: (user: string) => boolean): boolean {
  return now.some((_, i) => !isFree(now, i, isHere));
}

/** The seat `me` gets: `wanted`, if it's free; else, not saying, the first free one. -1: none. */
export function seatFor(now: SeatList, isHere: (user: string) => boolean, wanted?: number): number {
  const i = wanted ?? now.findIndex((_, n) => isFree(now, n, isHere));
  return i >= 0 && i < now.length && isFree(now, i, isHere) ? i : -1;
}

/** The seats once `me` sits in seat `i`: there, and nowhere else. */
export function sitDown(now: SeatList, me: Sitter, i: number): (Sitter | null)[] {
  return now.map((s, n) => n === i ? me : s?.user === me.user ? null : s);
}

/** My seat; -1 if I have none. */
export function seatOf(now: SeatList, user: string): number {
  return now.findIndex(s => s?.user === user);
}
