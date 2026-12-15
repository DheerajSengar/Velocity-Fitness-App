import type { Bounds } from '../community/api';

/** The server refuses wider requests, and territories are specks when zoomed out this far anyway. */
export const MAX_VIEW_DEGREES = 1;

const contains = (outer: Bounds, b: Bounds) => outer[0] <= b[0] && outer[1] <= b[1] && outer[2] >= b[2] && outer[3] >= b[3];

/**
 * What to request so `view` is covered: null when `loaded` already covers it or it is zoomed out too far.
 * Half a screen of margin is added on each side so small pans need no new request.
 */
export function boundsToLoad(view: Bounds, loaded: Bounds | null): Bounds | null {
  const w = view[2] - view[0];
  const h = view[3] - view[1];
  if (!(w > 0 && h > 0) || w > MAX_VIEW_DEGREES || h > MAX_VIEW_DEGREES) return null;
  if (loaded && contains(loaded, view)) return null;
  const px = Math.min(w / 2, (MAX_VIEW_DEGREES - w) / 2) * 0.999;
  const py = Math.min(h / 2, (MAX_VIEW_DEGREES - h) / 2) * 0.999;
  return [Math.max(-180, view[0] - px), Math.max(-85, view[1] - py), Math.min(180, view[2] + px), Math.min(85, view[3] + py)];
}
