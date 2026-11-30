/**
 * Which game is being played: the 100-wave Classic siege, or the March North (src/march/), the
 * second mode being built alongside it. The world is laid out for one of them at boot, so
 * switching reloads the page: `?march` (or `?classic`) in the address, or the menu's choice,
 * remembered for the rest of the tab session.
 */
export type Mode = 'classic' | 'march';

const KEY = 'hearthold-mode';

function pick(): Mode {
  if (typeof location === 'undefined') return 'classic';
  const p = new URLSearchParams(location.search);
  if (p.has('march')) return 'march';
  if (p.has('classic')) return 'classic';
  try {
    return sessionStorage.getItem(KEY) === 'march' ? 'march' : 'classic';
  } catch {
    return 'classic';
  }
}

export const MODE: Mode = pick();
export const isMarch = MODE === 'march';

/** Load this mode on the next reload (the page drops `?march` / `?classic` so the choice sticks). */
export function setNextMode(m: Mode): void {
  try {
    sessionStorage.setItem(KEY, m);
  } catch {
    /* ignore */
  }
}
