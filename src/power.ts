/**
 * Battery: how often the game draws, and the battery saver.
 *
 * - Playing: on every display refresh, but no more than about 60 a second. A 120 Hz phone
 *   would otherwise draw every picture twice for no visible gain.
 * - Behind the menus: 30 a second. A paused game draws until the picture settles, then stops
 *   (main.ts).
 * - Battery saver (pause menu): 30 a second while playing too, fewer pixels and no bloom.
 */

const SAVER_KEY = 'hearthold-saver';
let saver = false;
try {
  saver = localStorage.getItem(SAVER_KEY) === '1';
} catch {
  /* storage blocked: off */
}
const listeners: (() => void)[] = [];

/** The display's time between refreshes (ms), learned from requestAnimationFrame. */
let vsync = 1000 / 60;
let lastRaf = -1;
let tick = 0;

export const Power = {
  get saver(): boolean {
    return saver;
  },

  setSaver(on: boolean): void {
    if (on === saver) return;
    saver = on;
    try {
      localStorage.setItem(SAVER_KEY, on ? '1' : '0');
    } catch {
      /* ignore */
    }
    for (const f of listeners) f();
  },

  onChange(f: () => void): void {
    listeners.push(f);
  },

  /** Device pixels per CSS pixel to draw at. */
  pixelRatio(touch: boolean): number {
    return Math.min(window.devicePixelRatio || 1, saver ? 1.25 : touch ? 1.75 : 2);
  },

  /**
   * Call on every animation frame with its timestamp: whether to run this one, drawing at most
   * `fps` a second. Runs every n-th refresh, so the pace stays even (120 Hz at 60 fps: every other
   * one). Rounded a little down, so a 90 Hz screen keeps all its frames rather than dropping to 45.
   */
  due(now: number, fps: number): boolean {
    if (lastRaf >= 0) {
      const d = now - lastRaf;
      // Learn the time between frames, ignoring stalls (a hidden tab). A device too slow to keep up
      // learns its own slower pace, so it is never made to skip frames on top of that.
      if (d > 3 && d < 250) vsync += (d - vsync) * 0.05;
    }
    lastRaf = now;
    const every = Math.max(1, Math.round(1000 / fps / vsync - 0.2));
    if (++tick < every) return false;
    tick = 0;
    return true;
  },
};
