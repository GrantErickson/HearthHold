import { DIFFS, DEFAULT_DIFF, type DiffDef } from './config';
import { G } from './state';
import { S } from './structures';
import { hero } from './hero';
import { on, emit } from './events';
import { Save } from './save';

/**
 * The difficulty setting (see DIFFS in config.ts) and the two nudges:
 *  - cruising: after several waves in a row where nothing was hurt, offer a harder siege once (a "no" is kept for
 *    the rest of that game);
 *  - struggling: after losing the same wave twice, or three times in all, the game-over screen offers an easier one.
 * The setting itself belongs to the device, like the volume: `?diff=N` overrides it for one visit (tests, autotest).
 */

const KEY = 'hearthold-difficulty';
const params = new URLSearchParams(location.search);
/** Autotest only: `&rich=1.5` multiplies the bot's income, standing in for a player who plays the economy better. */
const rich = params.has('autotest') ? Number(params.get('rich')) || 1 : 1;

const valid = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= DIFFS.length;

function load(): number {
  const q = Number(params.get('diff'));
  if (valid(q)) return q;
  try {
    const v = Number(localStorage.getItem(KEY));
    if (valid(v)) return v;
  } catch {
    /* ignore */
  }
  return DEFAULT_DIFF;
}

let level = load();

// Autotest only: `&tune=hp:1.3,dmg:1.2` overrides numbers of the chosen level (for balancing runs).
if (params.has('autotest') && params.get('tune')) {
  const d = DIFFS[level - 1] as unknown as Record<string, number>;
  for (const pair of (params.get('tune') ?? '').split(',')) {
    const [k, v] = pair.split(':');
    if (k in d && Number.isFinite(Number(v))) d[k] = Number(v);
  }
}

/**
 * The harder settings ease in over Act I (a third of the extra at wave 1, all of it from wave 25), so the first boss
 * isn't a brick wall while the village is still a few huts. The easier settings help in full from the start.
 */
const ramp = (w: number): number => Math.min(1, 0.3 + (0.7 * Math.max(0, w - 1)) / 24);
/** Fields where more is harder, and where less is. `camps` starts at wave 21, so it needs no easing. */
const UP: (keyof DiffDef)[] = ['hp', 'dmg', 'hurt', 'speed', 'count', 'elite', 'tunnels', 'ward', 'steal'];
const DOWN: (keyof DiffDef)[] = ['coins', 'build'];

const cache = new Map<number, DiffDef>();
function eased(w: number): DiffDef {
  const base = DIFFS[level - 1];
  const r = ramp(w);
  if (r >= 1) return base;
  let d = cache.get(w);
  if (!d) {
    const v: Record<string, unknown> = { ...base };
    for (const k of UP) if ((base[k] as number) > 1) v[k] = 1 + ((base[k] as number) - 1) * r;
    for (const k of DOWN) if ((base[k] as number) < 1) v[k] = 1 - (1 - (base[k] as number)) * r;
    d = v as unknown as DiffDef;
    cache.set(w, d);
  }
  return d;
}

/** The wave being fought, or the next one between waves. */
const currentWave = (): number => (G.phase === 'wave' ? G.wave : G.wavesCleared + 1);

/** Waves in a row that count as "cruising" before the harder siege is offered. */
export const EASY_STREAK = 5;
/** Waves before this one never count toward the streak (they're the tutorial). */
const STREAK_FROM = 3;

export const Diff = {
  get level(): number {
    return level;
  },
  /** The setting as listed (names, icons; full-strength numbers). */
  get def(): DiffDef {
    return DIFFS[level - 1];
  },
  get max(): number {
    return DIFFS.length;
  },
  /** Any level's listing, for the pickers and offers. */
  of(n: number): DiffDef {
    return DIFFS[Math.min(DIFFS.length, Math.max(1, n)) - 1];
  },
  /** The numbers in play for wave `w` (default: the current one), eased in during Act I. */
  now(w = currentWave()): DiffDef {
    return eased(w);
  },
  /** Coin multiplier for wave `w` (and the autotest's &rich). */
  coins(w = currentWave()): number {
    return eased(w).coins * rich;
  },
  set(n: number): void {
    n = Math.min(DIFFS.length, Math.max(1, Math.round(n)));
    if (n === level) return;
    level = n;
    cache.clear();
    if (!G.autotest) {
      try {
        localStorage.setItem(KEY, String(n));
      } catch {
        /* ignore */
      }
      // A ?diff= in the address would win again on the next reload (retry reloads the page): drop it.
      if (params.has('diff')) {
        params.delete('diff');
        const u = new URL(location.href);
        u.searchParams.delete('diff');
        history.replaceState(history.state, '', u.href);
      }
    }
    // A new difficulty starts both nudges over (in the checkpoint too, so a retry or Continue sees it).
    G.losses = 0;
    G.retries = 0;
    G.easyStreak = 0;
    Save.patchCounts();
    emit('difficulty', n);
  },
};

// ───────────────────────────── How each wave went ─────────────────────────────

/** The current (or last) wave: lowest keep and wall health, defenses lost, hero falls. */
export const waveLog = { minKeep: 1, minWall: 1, lost: 0, downs: 0 };
let heroUp = true;

on('waveStart', () => {
  waveLog.minKeep = 1;
  waveLog.minWall = 1;
  waveLog.lost = 0;
  waveLog.downs = 0;
  heroUp = hero.alive;
});
on('structureLost', () => {
  if (G.phase === 'wave') waveLog.lost++;
});

/** Every tick: track the wave for the nudges. */
export function watchWave(): void {
  if (G.phase !== 'wave') return;
  const k = S.keep;
  if (k) waveLog.minKeep = Math.min(waveLog.minKeep, k.hp / k.maxHp);
  for (const w of S.walls) if (w?.alive) waveLog.minWall = Math.min(waveLog.minWall, w.hp / w.maxHp);
  if (heroUp && !hero.alive) waveLog.downs++;
  heroUp = hero.alive;
}

/** Cruising: nothing lost, the keep untouched, no wall below half, and the hero never fell. */
const cruised = (): boolean => waveLog.lost === 0 && waveLog.downs === 0 && waveLog.minKeep >= 0.95 && waveLog.minWall >= 0.5;

// Runs before the checkpoint is written (waves.ts emits waveClear, then starts the build phase and saves).
on('waveClear', (info) => {
  const w = (info as { wave: number }).wave;
  G.retries = 0;
  if (w >= STREAK_FROM) G.easyStreak = cruised() ? G.easyStreak + 1 : 0;
});

/** Time to offer a harder siege? Only once per game if the answer is no. */
export function offerHarder(): boolean {
  return !G.autotest && level < DIFFS.length && !G.flags.noHarder && G.easyStreak >= EASY_STREAK;
}

/** The player said yes (`harder`) or no to a harder siege. */
export function answerHarder(harder: boolean): void {
  if (harder) Diff.set(level + 1);
  else {
    G.flags.noHarder = true;
    G.easyStreak = 0;
    Save.patchCounts();
  }
}

/** The keep fell: count it (the checkpoint doesn't see a lost wave, so it's written in directly). */
export function noteLoss(): void {
  G.losses++;
  G.retries++;
  Save.patchCounts();
}

/** Lost this wave twice, or three times since the difficulty last changed: offer an easier one on the game-over screen. */
export function offerEasier(): boolean {
  return level > 1 && (G.retries >= 2 || G.losses >= 3);
}
