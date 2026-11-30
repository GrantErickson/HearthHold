/**
 * The score: adaptive music, synthesized like the sound effects (no audio files).
 *
 * - Menu: the HearthHold theme on flute and harp, with a cello.
 * - Build phase: a village tune in three arrangements (flute over harp and
 *   cello; clarinet over picked lute; flute and clarinet together with horns,
 *   tambourine and a walking bass). In the last seconds of the countdown,
 *   timpani, a snare roll and a cymbal swell lead into the horn.
 * - Waves: battle music in the minor. Its layers follow the danger on the field:
 *   drums and bass first, then a string ostinato, brass, choir and tremolo
 *   strings as enemies close in and the keep takes damage. When the hero leads
 *   a sally, the brass takes up the battle theme over a snare march.
 * - Bosses get their own theme (Phrygian, choir, heavier drums).
 * - A fanfare when a wave is cleared, hits when a boss or a camp falls, a lament
 *   on defeat and a march for the final victory.
 * - Each act plays in its own key. Pausing or losing the hero muffles the music.
 *
 * Notes are scheduled a little ahead on the audio clock (`Score.update`), so the
 * music keeps time when frames drop. The same Score renders offline for tests
 * (`renderScore`).
 */
import { musicHost, makeNoise, makeDesk } from './audio';
import { on } from './events';
import { mulberry32 } from './util';

export type Scene = 'title' | 'build' | 'battle' | 'defeat' | 'victory' | 'silent';

/** What the game tells the music every frame. */
export interface MusicState {
  scene: Scene;
  /** 0–1, from threats.ts. */
  danger: number;
  boss: boolean;
  sally: boolean;
  heroDown: boolean;
  paused: boolean;
  /** Real seconds until the next wave (Infinity while the timer isn't running). */
  countdown: number;
  act: number;
}

const IDLE: MusicState = { scene: 'silent', danger: 0, boss: false, sally: false, heroDown: false, paused: false, countdown: Infinity, act: 1 };

type Sec = 'title' | 'build' | 'battle' | 'boss' | 'clear' | 'defeat' | 'victory' | 'silent';
type Mode = 'major' | 'minor' | 'phrygian';
const SCALES: Record<Mode, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
};

// ───────────────────────────── Harmony ─────────────────────────────

type Q = 'M' | 'm' | '7';
/** A chord: root in semitones above the key note, and its quality. */
interface Chord {
  r: number;
  q: Q;
}
const QUAL: Record<Q, number[]> = { M: [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10] };
const ch = (r: number, q: Q = 'M'): Chord => ({ r, q });
const K = {
  I: ch(0), iii: ch(4, 'm'), IV: ch(5), V: ch(7), V7: ch(7, '7'), vi: ch(9, 'm'),
  i: ch(0, 'm'), bII: ch(1), III: ch(3), iv: ch(5, 'm'), v: ch(7, 'm'), VI: ch(8), VII: ch(10),
};
/** One or two chords per bar (two = half a bar each). */
type Prog = Chord[][];
const P_A: Prog = [[K.I], [K.vi], [K.IV], [K.V]];
const P_B: Prog = [[K.I], [K.iii], [K.IV, K.V7], [K.I]];
const P_C: Prog = [[K.vi], [K.IV], [K.I], [K.V]];
const P_BATTLE: Prog = [[K.i], [K.VI], [K.III], [K.VII], [K.i], [K.iv], [K.VI], [K.V]];
const P_BOSS: Prog = [[K.i], [K.bII], [K.VII], [K.i], [K.i], [K.bII], [K.iv], [K.V]];
const P_LAMENT: Prog = [[K.i], [K.VI], [K.iv], [K.V]];

// ───────────────────────────── Tunes ─────────────────────────────

/** Melody note: scale degree (0 = key note, 7 = an octave up), start and length in 16ths, optional sharp. */
type N = [deg: number, at: number, len: number, acc?: number];

/** The HearthHold theme: a question (A), its answer (B) and a lift (C), four bars each. */
const THEME_A: N[] = [
  [0, 0, 6], [4, 6, 2], [4, 8, 4], [5, 12, 2], [4, 14, 2],
  [2, 16, 8], [1, 24, 4], [0, 28, 4],
  [3, 32, 6], [4, 38, 2], [5, 40, 4], [7, 44, 4],
  [6, 48, 12], [4, 60, 4],
];
const THEME_B: N[] = [
  [0, 0, 6], [4, 6, 2], [4, 8, 4], [5, 12, 2], [4, 14, 2],
  [2, 16, 8], [3, 24, 4], [4, 28, 4],
  [5, 32, 4], [4, 36, 4], [3, 40, 4], [1, 44, 4],
  [0, 48, 16],
];
const THEME_C: N[] = [
  [5, 0, 6], [6, 6, 2], [7, 8, 4], [5, 12, 4],
  [3, 16, 6], [4, 22, 2], [5, 24, 8],
  [4, 32, 6], [2, 38, 2], [4, 40, 4], [7, 44, 4],
  [8, 48, 8], [6, 56, 4], [4, 60, 4],
];
/** The theme in the minor, for battle (eight bars over P_BATTLE). */
const BATTLE: N[] = [
  [0, 0, 6], [4, 6, 2], [4, 8, 4], [5, 12, 2], [4, 14, 2],
  [2, 16, 8], [3, 24, 4], [5, 28, 4],
  [4, 32, 6], [2, 38, 2], [4, 40, 4], [6, 44, 4],
  [6, 48, 8], [4, 56, 4], [1, 60, 4],
  [0, 64, 6], [4, 70, 2], [4, 72, 4], [5, 76, 2], [4, 78, 2],
  [5, 80, 8], [3, 88, 4], [4, 92, 4],
  [5, 96, 4], [7, 100, 4], [9, 104, 4], [7, 108, 4],
  [6, 112, 8, 1], [4, 120, 8],
];
/** The boss: a low, circling figure around the flat second. */
const BOSS: N[] = [
  [0, 0, 4], [0, 4, 4], [1, 8, 4], [0, 12, 4],
  [1, 16, 12], [-1, 28, 4],
  [-1, 32, 8], [-4, 40, 8],
  [0, 48, 16],
  [0, 64, 4], [0, 68, 4], [1, 72, 4], [0, 76, 4],
  [1, 80, 8], [3, 88, 8],
  [5, 96, 8], [3, 104, 8],
  [4, 112, 8], [6, 120, 8, 1],
];
/** Theme A in the minor, slow, for the fallen keep. */
const LAMENT: N[] = THEME_A.map((n): N => (n[0] === 6 ? [6, n[1], n[2], 1] : n));
const FANFARE: N[] = [[0, 0, 2], [0, 2, 1], [0, 3, 1], [4, 4, 4], [7, 8, 8]];
/** The cello's countermelody under A, B and C (an octave below the tune's register). */
const CELLO_A: N[] = [[9, 0, 8], [7, 8, 8], [7, 16, 12], [6, 28, 4], [5, 32, 8], [7, 40, 8], [8, 48, 8], [6, 56, 8]];
const CELLO_B: N[] = [[7, 0, 8], [9, 8, 8], [9, 16, 12], [8, 28, 4], [7, 32, 8], [6, 40, 8], [7, 48, 16]];
const CELLO_C: N[] = [[5, 0, 8], [7, 8, 8], [7, 16, 8], [5, 24, 8], [4, 32, 12], [6, 44, 4], [8, 48, 8], [6, 56, 8]];
/** The clarinet steps down into the tune again (over the V chord). */
const LEAD_IN: N[] = [[4, 4, 4], [3, 8, 4], [1, 12, 4]];

/** A tune written in 8th notes, one row per bar; `null` holds the note before. */
function eighths(rows: (number | null)[][]): N[] {
  const out: N[] = [];
  rows.forEach((row, b) =>
    row.forEach((d, i) => {
      if (d === null) out[out.length - 1][2] += 2;
      else out.push([d, b * 16 + i * 2, 2]);
    }),
  );
  return out;
}

/** The reel: the theme's opening (up the chord, step down) turned into running 8ths. */
const REEL = eighths([
  [0, 2, 4, 2, 4, 5, 4, 2],
  [0, 4, 7, 4, 5, 4, 2, 1],
  [3, 5, 7, 5, 8, 7, 5, 3],
  [4, 6, 8, 6, 4, 6, 4, 1],
  [0, 2, 4, 2, 4, 5, 4, 2],
  [0, 4, 7, 9, 7, 4, 2, 4],
  [5, 3, 5, 7, 6, 4, 1, -1],
  [0, null, null, null, 4, 2, 1, -1],
]);
const P_REEL: Prog = [[K.I], [K.I], [K.IV], [K.V], [K.I], [K.I], [K.IV, K.V], [K.I]];
/** Theme A at half speed, for the pastorale's cello. */
const THEME_SLOW: N[] = THEME_A.map(([d, at, len, acc]): N => [d, at * 2, len * 2, acc]);
const P_PASTORALE: Prog = [[K.I], [K.I], [K.vi], [K.vi], [K.IV], [K.IV], [K.V], [K.V]];
const P_LIFT: Prog = [[K.IV], [K.I], [K.IV], [K.V]];
/** The ballad in the minor: Theme A over i VI iv V, then B, then C (a modal v at the end of C). */
const P_BALLAD: Prog = [[K.i], [K.VI], [K.iv], [K.V], [K.i], [K.III], [K.iv, K.V], [K.i]];
const P_BALLAD_C: Prog = [[K.VI], [K.iv], [K.i], [K.v]];
const P_BALLAD_END: Prog = [[K.i], [K.VI], [K.iv], [K.v]];

interface Piece {
  id: 'hearth' | 'reel' | 'pastorale' | 'festival' | 'ballad';
  bars: number;
  bpm: number;
  /** Semitones from the act's key. */
  shift: number;
}
/** The peace pieces, in the order they come round. */
const PIECES: Piece[] = [
  { id: 'hearth', bars: 16, bpm: 96, shift: 0 },
  { id: 'reel', bars: 16, bpm: 116, shift: 0 },
  { id: 'pastorale', bars: 16, bpm: 72, shift: -5 },
  { id: 'festival', bars: 16, bpm: 108, shift: -7 },
  { id: 'ballad', bars: 16, bpm: 84, shift: -3 },
];

// ───────────────────────────── Improvising ─────────────────────────────

/** Notes in MIDI: [note, start 16th, length in 16ths]. */
type Riff = [m: number, at: number, len: number][];

/** Rhythms for one beat (in 16ths), and how busy each is (0 calm … 1 busy). */
const CELLS: [number[], number][] = [[[4], 0], [[2, 2], 0.3], [[3, 1], 0.4], [[1, 3], 0.45], [[2, 1, 1], 0.7], [[1, 1, 2], 0.7], [[1, 1, 1, 1], 1]];

function pickCell(rnd: () => number, busy: number): number[] {
  const w = CELLS.map(([, b]) => Math.exp(-((b - busy) ** 2) / 0.08));
  let r = rnd() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < w.length; i++) if ((r -= w[i]) <= 0) return CELLS[i][0];
  return CELLS[0][0];
}

const hash = (s: string): number => {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
};

/**
 * Make up a solo over `bars` of chords, the way a folk player would: chord
 * tones on the beat, steps of the scale between, the line turning now and
 * then; often the second bar answers the first a step away; it ends by
 * landing on the chord's root or third and holding it.
 */
function improvise(rnd: () => number, key: number, mode: Mode, bars: Chord[][], lo: number, hi: number, start: number, busy: number): Riff {
  const scale: number[] = [];
  for (let m = lo - 3; m <= hi + 3; m++) if (SCALES[mode].includes(mod(m - key, 12))) scale.push(m);
  const near = (m: number): number => {
    let b = 0;
    for (let i = 1; i < scale.length; i++) if (Math.abs(scale[i] - m) < Math.abs(scale[b] - m)) b = i;
    return b;
  };
  const chordAt = (pos: number): Chord => {
    const c = bars[Math.min(bars.length - 1, pos >> 4)];
    return c.length > 1 && (pos & 15) >= 8 ? c[1] : c[0];
  };
  const toneNear = (target: number, c: Chord, pcs = QUAL[c.q]): number => {
    let best = target;
    let bd = 99;
    for (const m of scale) {
      if (m < lo || m > hi || !pcs.some((x) => mod(key + c.r + x - m, 12) === 0)) continue;
      if (Math.abs(m - target) < bd) {
        bd = Math.abs(m - target);
        best = m;
      }
    }
    return best;
  };
  const total = bars.length * 16;
  const out: Riff = [];
  let cur = toneNear(start, chordAt(0));
  let dir = rnd() < 0.5 ? 1 : -1;
  const answer = bars.length > 2 && rnd() < 0.5;
  for (let p0 = 0; p0 < total; p0 += 4) {
    if (p0 >= total - 8) {
      // Land: root or third, held to the end.
      const c = chordAt(p0);
      out.push([toneNear(cur, c, QUAL[c.q].slice(0, 2)), p0, total - p0]);
      break;
    }
    if (answer && p0 >= 16 && p0 < 32) {
      // The second bar answers the first, moved to fit its chord.
      if (p0 === 16) {
        const first = out.filter((n) => n[1] < 16);
        const delta = toneNear(first[0][0] + dir * 2, chordAt(16)) - first[0][0];
        for (const [m, at, len] of first) out.push([Math.max(lo, Math.min(hi, scale[near(m + delta)])), at + 16, len]);
        cur = out[out.length - 1][0];
      }
      continue;
    }
    if (p0 > 0 && rnd() < 0.15 * (1 - busy)) continue;
    let pos = p0;
    for (const len of pickCell(rnd, busy)) {
      if (pos % 4 === 0) cur = toneNear(cur + dir * (1 + Math.floor(rnd() * 3)), chordAt(pos));
      else cur = scale[Math.max(0, Math.min(scale.length - 1, near(cur) + dir * (rnd() < 0.2 ? 2 : 1)))];
      cur = Math.max(lo, Math.min(hi, cur));
      if (cur >= hi) dir = -1;
      else if (cur <= lo) dir = 1;
      else if (rnd() < 0.25) dir = -dir;
      out.push([cur, pos, len]);
      pos += len;
    }
  }
  return out;
}

/** Ornament a phrase: turns on long notes, runs into leaps, long-short lilts on pairs of 8ths. */
function varyTheme(ph: N[], rnd: () => number, amount: number): N[] {
  const out: N[] = [];
  for (let i = 0; i < ph.length; i++) {
    const [d, at, len, acc] = ph[i];
    const next = ph[i + 1];
    const r = rnd();
    if (len >= 4 && r < 0.3 * amount) {
      out.push([d, at, 1, acc], [d + 1, at + 1, 1], [d, at + 2, len - 2, acc]);
    } else if (len >= 4 && next && next[1] === at + len && Math.abs(next[0] - d) >= 2 && r < 0.65 * amount) {
      const sg = Math.sign(next[0] - d);
      out.push([d, at, len - 2, acc], [next[0] - 2 * sg, at + len - 2, 1], [next[0] - sg, at + len - 1, 1]);
    } else if (len === 2 && next && next[2] === 2 && next[1] === at + 2 && r < 0.4 * amount) {
      out.push([d, at, 3, acc], [next[0], at + 3, 1, next[3]]);
      i++;
    } else out.push([d, at, len, acc]);
  }
  return out;
}

/** Key note per act (MIDI): D, E, F, B, C. The menu is in D, the final victory in C. */
const ACT_KEY = [62, 64, 65, 59, 60];
const TITLE_KEY = 62;
const VICTORY_KEY = 60;

/** Lute picking order over a four-note chord. */
const ARP = [0, 2, 1, 2, 3, 2, 1, 2];
/** A lilting lute pattern: [16th, chord tone]. */
const LILT: [number, number][] = [[0, 0], [3, 2], [6, 1], [8, 3], [11, 2], [14, 1]];
/** String ostinato over five chord tones, one per 16th. */
const OST = [0, 1, 2, 1, 3, 2, 1, 2, 0, 1, 2, 1, 4, 3, 2, 1];
/** Battle bass by 8th note: root, octave and fifth. */
const BASS8 = [0, 0, 12, 0, 0, 0, 12, 7];

const mtof = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);
const mod = (a: number, n: number): number => ((a % n) + n) % n;
const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));

/** `n` chord tones going up from `lo`. */
function tones(key: number, c: Chord, lo: number, n: number): number[] {
  const pcs = QUAL[c.q].map((x) => mod(key + c.r + x, 12));
  const out: number[] = [];
  for (let m = lo; out.length < n && m < lo + 48; m++) if (pcs.includes(mod(m, 12))) out.push(m);
  return out;
}

/** A voicing of `c` inside lo–hi that moves as little as possible from `prev`. */
function voiceLead(prev: number[], key: number, c: Chord, lo: number, hi: number, n: number): number[] {
  let best: number[] = [];
  let bestCost = Infinity;
  for (let start = lo; start < lo + 12; start++) {
    const v = tones(key, c, start, n);
    if (v[0] !== start || v[v.length - 1] > hi) continue;
    const cost = prev.length ? v.reduce((a, m, j) => a + Math.abs(m - (prev[j] ?? m)), 0) : Math.abs(start - lo - 4);
    if (cost < bestCost) {
      bestCost = cost;
      best = v;
    }
  }
  return best.length ? best : tones(key, c, lo, n);
}

// ───────────────────────────── Plucked strings ─────────────────────────────

interface PluckSample {
  m: number;
  /** The sample's real pitch. */
  f: number;
  buf: AudioBuffer;
}

/** Karplus–Strong: a burst of soft noise through a decaying delay line tuned to the note. */
function pluckSample(ctx: BaseAudioContext, m: number): PluckSample {
  const sr = ctx.sampleRate;
  const N = Math.max(2, Math.round(sr / mtof(m) - 0.5));
  const f = sr / (N + 0.5);
  const t60 = Math.min(3, Math.max(0.6, 1.8 * Math.pow(262 / f, 0.4)));
  const len = Math.floor(sr * Math.min(2.6, t60 + 0.3));
  const damp = Math.pow(0.001, 1 / (f * t60));
  const d = new Float32Array(len);
  let lp = 0;
  let mean = 0;
  for (let i = 0; i < N; i++) {
    lp += (Math.random() * 2 - 1 - lp) * 0.55;
    d[i] = lp;
    mean += lp;
  }
  mean /= N;
  for (let i = 0; i < N; i++) d[i] -= mean;
  // Pluck a fifth of the way along the string.
  const pick = Math.max(1, Math.round(N * 0.2));
  for (let i = N - 1; i >= pick; i--) d[i] -= d[i - pick] * 0.6;
  d[N] = damp * d[0];
  for (let n = N + 1; n < len; n++) d[n] = damp * 0.5 * (d[n - N] + d[n - N - 1]);
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
  const fade = Math.floor(sr * 0.03);
  for (let i = 0; i < len; i++) d[i] *= (0.9 / (peak || 1)) * Math.min(1, (len - i) / fade);
  const buf = ctx.createBuffer(1, len, sr);
  buf.getChannelData(0).set(d);
  return { m, f, buf };
}

// ───────────────────────────── The score ─────────────────────────────

/** How far ahead notes are scheduled: enough to ride out a slow frame on a phone. */
const LOOKAHEAD = 0.5;
const LAYERS = [
  'pad', 'pluck', 'harp', 'flute', 'reed', 'cello', 'horn', 'fiddle', 'whistle', 'dulc', 'drone',
  'bassS', 'bassH', 'str', 'brass', 'lead', 'choir', 'bell', 'drums', 'folk', 'trem',
] as const;
type LayerName = (typeof LAYERS)[number];
/** Mix level, reverb send, echo send, pan. */
const MIX: Record<LayerName, [number, number, number, number]> = {
  pad: [0.36, 0.35, 0, 0],
  pluck: [0.5, 0.55, 0.14, -0.3],
  harp: [0.5, 0.6, 0.18, 0.35],
  flute: [0.62, 0.4, 0.2, 0.12],
  reed: [1, 0.4, 0.1, -0.15],
  cello: [1, 0.4, 0, -0.12],
  horn: [0.75, 0.6, 0, 0.18],
  fiddle: [1.3, 0.35, 0.08, -0.22],
  whistle: [1.25, 0.4, 0.2, 0.25],
  dulc: [0.5, 0.45, 0.12, 0.3],
  drone: [0.4, 0.45, 0, 0],
  bassS: [0.55, 0.05, 0, 0],
  bassH: [0.5, 0.05, 0, 0],
  str: [0.55, 0.25, 0, -0.15],
  brass: [0.5, 0.3, 0, 0.12],
  lead: [1, 0.35, 0.1, 0],
  choir: [0.36, 0.5, 0, 0],
  bell: [0.32, 0.5, 0.25, 0.2],
  drums: [0.85, 0.3, 0, 0],
  folk: [0.7, 0.25, 0, 0.1],
  trem: [0.45, 0.35, 0, 0.2],
};

interface Layer {
  bus: GainNode;
  level: number;
  /** Gain last sent to the bus. */
  set: number;
}
type Drum = 'taiko' | 'low' | 'tom' | 'click' | 'snare' | 'crash' | 'timp' | 'frame' | 'shaker' | 'tamb' | 'bodh' | 'bodhTap';
/** Melody instruments. */
type Inst = 'flute' | 'reed' | 'cello' | 'lead' | 'bell' | 'horn' | 'fiddle' | 'whistle' | 'dulc' | 'pluck';
type Accent = 'boss' | 'camp';

export class Score {
  readonly ctx: BaseAudioContext;
  sec: Sec = 'silent';
  /** Only these layers are heard (offline tests). */
  solo: LayerName[] | null = null;
  private mix: GainNode;
  private lpf: BiquadFilterNode;
  private echo: GainNode;
  private L = {} as Record<LayerName, Layer>;
  private white: AudioBuffer;
  private plucks: PluckSample[] = [];
  private pend: { sec: Sec; beat: boolean } | null = null;
  private step = 0;
  private nextT = 0;
  private bpm = 96;
  /** Seconds per 16th. */
  private sd = 60 / 96 / 4;
  private key = TITLE_KEY;
  private st: MusicState = IDLE;
  private dangerS = 0;
  private prevPad: number[] = [];
  private prevChoir: number[] = [];
  private leadOn = false;
  private swell = false;
  private accent: Accent | null = null;
  private clearNext = false;
  private muf = 0;
  /** The peace piece playing (PIECES), the one after it, and the bar it started on. */
  private piece = 0;
  private nextPiece = 0;
  private pieceAt = 0;
  /** Pieces started so far (seeds the improvising), and how many times "Hearth" came round (its arrangement). */
  private plays = 0;
  private hearths = 0;
  private riffs = new Map<string, Riff>();
  private variants = new Map<string, N[]>();
  /** The countdown is close: peace basses drive in 8ths. */
  private drive = false;
  /** Times the scheduler fell behind and dropped notes (a frame took longer than the lookahead). */
  private late = 0;

  constructor(ctx: BaseAudioContext, out: AudioNode, verb: AudioNode | null) {
    this.ctx = ctx;
    this.white = makeNoise(ctx, 'white');
    this.mix = ctx.createGain();
    this.lpf = ctx.createBiquadFilter();
    this.lpf.type = 'lowpass';
    this.lpf.frequency.value = 18000;
    this.mix.connect(this.lpf);
    this.lpf.connect(out);
    // A soft echo for the flute and bells.
    this.echo = ctx.createGain();
    const dl = ctx.createDelay(1);
    dl.delayTime.value = 0.33;
    const fb = ctx.createGain();
    fb.gain.value = 0.3;
    const dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass';
    dlp.frequency.value = 2600;
    this.echo.connect(dl);
    dl.connect(dlp);
    dlp.connect(fb);
    fb.connect(dl);
    dlp.connect(this.mix);
    const lp = (f: number, q = 0.7): BiquadFilterNode => {
      const b = ctx.createBiquadFilter();
      b.type = 'lowpass';
      b.frequency.value = f;
      b.Q.value = q;
      return b;
    };
    const chains: Partial<Record<LayerName, [AudioNode, AudioNode]>> = {};
    for (const [n, f, q] of [
      ['pad', 1700, 0.5], ['pluck', 3000, 0.6], ['harp', 5000, 0.6], ['cello', 1600, 0.6], ['horn', 1500, 0.6],
      ['bassS', 900, 0.7], ['bassH', 520, 2.5], ['str', 2400, 0.7], ['trem', 3800, 0.7],
    ] as const) {
      const b = lp(f, q);
      chains[n] = [b, b];
    }
    chains.choir = this.formants();
    for (const [n, f] of [['dulc', 6500], ['drone', 950]] as const) {
      const b = lp(f, 0.7);
      chains[n] = [b, b];
    }
    // The fiddle's wooden body: no rumble, a bright resonance, no fizz.
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 230;
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 2700;
    body.Q.value = 1.1;
    body.gain.value = 5;
    const top = lp(4800, 0.7);
    hp.connect(body);
    body.connect(top);
    chains.fiddle = [hp, top];
    for (const n of LAYERS) {
      const bus = ctx.createGain();
      bus.gain.value = 0;
      let node: AudioNode = bus;
      const chain = chains[n];
      if (chain) {
        bus.connect(chain[0]);
        node = chain[1];
      }
      const [, wet, echo, pan] = MIX[n];
      if (pan) {
        const p = ctx.createStereoPanner();
        p.pan.value = pan;
        node.connect(p);
        node = p;
      }
      node.connect(this.mix);
      if (verb && wet) {
        const s = ctx.createGain();
        s.gain.value = wet;
        node.connect(s);
        s.connect(verb);
      }
      if (echo) {
        const s = ctx.createGain();
        s.gain.value = echo;
        node.connect(s);
        s.connect(this.echo);
      }
      this.L[n] = { bus, level: 0, set: 0 };
    }
    for (let m = 45; m <= 93; m += 6) this.plucks.push(pluckSample(ctx, m));
  }

  /** Vowel "ah": three formant band-passes plus a little body. */
  private formants(): [AudioNode, AudioNode] {
    const c = this.ctx;
    const input = c.createGain();
    const output = c.createGain();
    for (const [f, q, g] of [[700, 4, 3], [1150, 5, 1.8], [2700, 7, 1]] as const) {
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = q;
      const gn = c.createGain();
      gn.gain.value = g;
      input.connect(bp);
      bp.connect(gn);
      gn.connect(output);
    }
    const body = c.createBiquadFilter();
    body.type = 'lowpass';
    body.frequency.value = 500;
    const bg = c.createGain();
    bg.gain.value = 0.35;
    input.connect(body);
    body.connect(bg);
    bg.connect(output);
    return [input, output];
  }

  /** For the debug console: section, tempo, key, bar. */
  info(): string {
    const piece = this.sec === 'build' ? `:${PIECES[this.piece].id}` : '';
    return `${this.sec}${piece} ${this.bpm}bpm key ${this.key} bar ${Math.floor(this.step / 16)} danger ${this.dangerS.toFixed(2)} late ${this.late}`;
  }

  /** Tests: the next build phase starts on this peace piece. */
  cuePiece(i: number): void {
    this.nextPiece = mod(i, PIECES.length);
  }

  /** Something happened that the music should mark. */
  cue(kind: 'clear' | Accent): void {
    if (kind === 'clear') this.clearNext = true;
    else this.accent = kind;
  }

  private want(): Sec {
    const s = this.st.scene;
    if (s === 'battle') return this.st.boss ? 'boss' : 'battle';
    return s;
  }

  update(dt: number, st: MusicState, now: number): void {
    this.st = st;
    this.dangerS += (st.danger - this.dangerS) * Math.min(1, dt * (st.danger > this.dangerS ? 0.8 : 0.35));

    // What should be playing. Fights start on the next beat; calmer changes wait for the bar.
    if (this.clearNext) {
      this.clearNext = false;
      if (this.sec === 'battle' || this.sec === 'boss') this.pend = { sec: 'clear', beat: true };
    }
    if (this.sec !== 'clear' && this.pend?.sec !== 'clear') {
      const w = this.want();
      if (w === this.sec) this.pend = null;
      else if (this.pend?.sec !== w) {
        const beat = this.sec === 'silent' || this.sec === 'title' || w === 'battle' || w === 'defeat' || w === 'victory' || (w === 'boss' && this.sec !== 'battle');
        this.pend = { sec: w, beat };
      }
    }

    // Layers fade in fast and out slowly.
    const T = this.targets();
    for (const n of LAYERS) {
      const l = this.L[n];
      const tg = this.solo && !this.solo.includes(n) ? 0 : T[n];
      l.level += (tg - l.level) * Math.min(1, dt * (tg > l.level ? 6 : 1));
      const g = l.level * MIX[n][0];
      if (Math.abs(g - l.set) > 0.002 || (g === 0 && l.set !== 0)) {
        l.bus.gain.setTargetAtTime(g, now, 0.04);
        l.set = g;
      }
    }

    // Muffled while paused or while the hero is down.
    const fight = this.sec === 'build' || this.sec === 'battle' || this.sec === 'boss';
    const muf = st.paused ? 2 : st.heroDown && fight ? 1 : 0;
    if (muf !== this.muf) {
      this.muf = muf;
      this.lpf.frequency.setTargetAtTime([18000, 900, 650][muf], now, 0.25);
      this.mix.gain.setTargetAtTime([1, 0.7, 0.5][muf], now, 0.25);
    }

    if (this.nextT < now) {
      if (this.nextT > 0) this.late++;
      this.nextT = now + 0.05;
    }
    while (this.nextT < now + LOOKAHEAD) {
      this.tick(this.nextT);
      this.nextT += this.sd;
    }
  }

  private targets(): Record<LayerName, number> {
    const T = {
      pad: 0, pluck: 0, harp: 0, flute: 0, reed: 0, cello: 0, horn: 0, fiddle: 0, whistle: 0, dulc: 0, drone: 0,
      bassS: 0, bassH: 0, str: 0, brass: 0, lead: 0, choir: 0, bell: 0, drums: 0, folk: 0, trem: 0,
    };
    const L = this.dangerS;
    switch (this.sec) {
      case 'title':
        return { ...T, pad: 1, harp: 1, flute: 1, cello: 1, bassS: 1, bell: 1 };
      case 'build':
        return {
          ...T, pad: 0.8, pluck: 1, harp: 1, flute: 1, reed: 1, cello: 1, horn: 1, fiddle: 1, whistle: 1, dulc: 1, drone: 1,
          bassS: 0.7, bell: 1, folk: 1, drums: 1,
        };
      case 'battle':
      case 'boss': {
        const boss = this.sec === 'boss';
        return {
          ...T, pad: 1, bassH: 1, drums: 1, lead: 1, bell: 1,
          str: boss || L > 0.3 ? 1 : 0,
          brass: boss || L > 0.5 ? 1 : 0,
          choir: boss || L > this.choirAt() ? 1 : 0,
          trem: L > (boss ? 0.6 : 0.78) ? 1 : 0,
        };
      }
      case 'clear':
        return { ...T, pad: 1, bassH: 1, drums: 1, lead: 1, brass: 1, bell: 1 };
      case 'victory':
        return { ...T, pad: 1, pluck: 1, flute: 1, bassS: 1, drums: 1, lead: 1, bell: 1 };
      case 'defeat':
        return { ...T, pad: 1, choir: 1, flute: 1, bassS: 1, drums: 1 };
      default:
        return T;
    }
  }

  /** The dead sing earlier. */
  private choirAt(): number {
    return this.st.act === 3 || this.st.act === 5 ? 0.4 : 0.7;
  }

  private baseBpm(sec: Sec): number {
    const L = this.dangerS;
    switch (sec) {
      case 'title': return 72;
      case 'battle': return Math.round(108 + L * 20 + (this.st.act >= 5 ? 6 : 0));
      case 'boss': return Math.round(126 + L * 10);
      case 'clear': return 100;
      case 'victory': return 104;
      case 'defeat': return 58;
      case 'build': return PIECES[this.piece].bpm;
      default: return 96;
    }
  }

  private actKey(): number {
    return ACT_KEY[Math.max(0, Math.min(4, this.st.act - 1))];
  }

  private enter(sec: Sec, t: number): void {
    const from = this.sec;
    this.sec = sec;
    this.step = 0;
    this.pend = null;
    this.prevPad = [];
    this.prevChoir = [];
    this.key = sec === 'title' ? TITLE_KEY : sec === 'victory' ? VICTORY_KEY : this.actKey();
    if (sec === 'build') this.swell = false;
    if (sec === 'boss' || (sec === 'battle' && from !== 'boss')) {
      this.hit('crash', t, 0.8);
      this.hit('low', t, 1);
      this.hit('taiko', t, 0.8);
    }
    if (sec === 'victory') this.hit('crash', t, 0.7);
  }

  private tick(t: number): void {
    if (this.sec === 'clear' && this.step >= 16 && !this.pend) this.pend = { sec: this.want(), beat: false };
    if (this.pend && this.step % (this.pend.beat ? 4 : 16) === 0) this.enter(this.pend.sec, t);
    const s = this.step % 16;
    const bar = Math.floor(this.step / 16);
    if (s === 0) {
      if (this.sec === 'build') this.pieceTurn(bar, t);
      this.bpm = this.baseBpm(this.sec);
      this.sd = 60 / this.bpm / 4;
    }
    if (this.accent && s % 4 === 0 && (this.sec === 'battle' || this.sec === 'boss')) this.playAccent(t);
    switch (this.sec) {
      case 'title': this.sTitle(t, bar, s); break;
      case 'build': this.sBuild(t, bar, s); break;
      case 'battle': this.sBattle(t, bar, s, false); break;
      case 'boss': this.sBattle(t, bar, s, true); break;
      case 'clear': this.sClear(t, s); break;
      case 'victory': this.sVictory(t, bar, s); break;
      case 'defeat': this.sDefeat(t, bar, s); break;
      default: break;
    }
    this.step++;
  }

  // ───────────── Sections ─────────────

  private sTitle(t: number, bar: number, s: number): void {
    // Sixteen bars: the harp alone, then the flute plays A, B and C.
    const cyc = bar % 16;
    const ph = cyc >> 2;
    const pb = cyc & 3;
    const cs = [P_A, P_A, P_B, P_C][ph][pb];
    const c = this.at(cs, s);
    if (s === 0 || (s === 8 && cs.length > 1)) {
      const len = cs.length > 1 ? 8 : 16;
      this.padChord(c, t, len, 0.7);
      this.bassS(this.bassOf(c), t, len * this.sd, 0.6);
    }
    if (s % 2 === 0) this.pluck(tones(this.key, c, 50, 6)[[0, 1, 2, 3, 4, 5, 4, 3][s >> 1]], t, s === 0 ? 0.7 : 0.5, 2.4, 'harp');
    if (ph > 0) this.mel([THEME_A, THEME_A, THEME_B, THEME_C][ph], pb * 16 + s, t, 'flute', 'major', 12, 0.75);
    if (ph > 1) this.mel([CELLO_A, CELLO_A, CELLO_B, CELLO_C][ph], pb * 16 + s, t, 'cello', 'major', -12, 0.6);
    if (ph === 3 && s % 8 === 4) this.bell(tones(this.key, c, 79, 3)[(s >> 3) + 1], t, 0.45);
  }

  // ───────────── Peace: the build phase ─────────────

  /** At the top of each bar: start the next piece when the build phase begins or the current piece ends. */
  private pieceTurn(bar: number, t: number): void {
    if (bar > 0 && bar - this.pieceAt < PIECES[this.piece].bars) return;
    this.piece = this.nextPiece;
    this.nextPiece = (this.piece + 1) % PIECES.length;
    this.pieceAt = bar;
    this.plays++;
    this.riffs.clear();
    this.variants.clear();
    this.key = this.actKey() + PIECES[this.piece].shift;
    this.prevPad = [];
    if (PIECES[this.piece].id === 'hearth') this.hearths++;
    // Moving on in the middle of a build phase: a harp glissando and a bell to turn the page.
    if (bar > 0) {
      tones(this.key, K.I, this.key - 5, 9).forEach((m, i) => this.pluck(m, t + i * 0.035, 0.32, 2, 'harp'));
      this.bell(this.key + 24, t + 0.32, 0.35);
    }
  }

  /**
   * The build phase is a medley of village pieces, all built on the theme. Each
   * build phase starts on the next piece and a long one moves on to the piece
   * after it; inside a piece, improvised solos and ornaments on the theme are
   * new every time it comes round.
   */
  private sBuild(t: number, bar: number, s: number): void {
    const st = this.st;
    const pb = bar - this.pieceAt;
    // 0 → 1 over the last ten seconds of the countdown; past halfway the bass drives in 8ths.
    const cd = clamp01(1 - st.countdown / 10);
    this.drive = cd > 0.5;
    switch (PIECES[this.piece].id) {
      case 'hearth': this.pHearth(t, pb, s); break;
      case 'reel': this.pReel(t, pb, s); break;
      case 'pastorale': this.pPastorale(t, pb, s); break;
      case 'festival': this.pFestival(t, pb, s); break;
      case 'ballad': this.pBallad(t, pb, s); break;
    }
    // The Frozen North glitters.
    if (st.act === 4 && s % 8 === 4 && pb % 4 !== 3) this.bell(this.key + 22 + (s >> 3) * 5, t, 0.22);
    // The countdown: timpani, then a snare roll and a cymbal swell into the horn.
    if (cd > 0) {
      if (s === 0 || (cd > 0.4 && s % 4 === 0)) this.hit('timp', t, 0.4 + 0.6 * cd);
      if (cd > 0.75 && s >= 8) this.hit('snare', t, 0.15 + 0.55 * cd * ((s - 8) / 8));
    }
    if (!this.swell && st.countdown < 2.4 && st.countdown > 0.6) {
      this.swell = true;
      this.swellTo(t, st.countdown);
    }
  }

  /** "Hearth": the theme itself, in three arrangements that take turns, ornamented more each time round. */
  private pHearth(t: number, bar: number, s: number): void {
    // Phrases A, B, C, then four bars of interlude.
    const ph = bar >> 2;
    const pb = bar & 3;
    const pos = pb * 16 + s;
    // 0 the flute over harp and cello, 1 the clarinet over picked lute,
    // 2 everyone, the flute and clarinet in tenths, horns on the lift.
    const round = (this.hearths - 1) % 3;
    // It opens softly: harp, pad and the tune.
    const intro = bar < 4;
    const cs = [P_A, P_B, P_C, P_A][ph][pb];
    const c = this.at(cs, s);
    this.harmony(cs, s, t, intro ? 0.45 : 0.55, this.drive, round === 2 && !intro);

    // Harp ripples at the start of each bar; the lute picks in a different way each round.
    if ((round === 0 || intro || ph === 3) && (s === 0 || (intro && s === 8))) this.roll(c, t, 62, 5, intro ? 0.5 : 0.42);
    const lute = tones(this.key, c, 55, 4);
    if (!intro) {
      if (round === 0) {
        if (s % 4 === 0) this.pluck(lute[[0, 2, 1, 3][s >> 2]], t, s === 0 ? 0.55 : 0.42);
      } else if (round === 1) {
        if (s % 2 === 0) this.pluck(lute[ARP[s >> 1]], t, s % 8 === 0 ? 0.6 : 0.42);
      } else {
        for (const [at, i] of LILT) if (at === s) this.pluck(lute[i], t, s === 0 ? 0.6 : 0.45);
      }
    }

    // Frame drum, shaker, and a tambourine when everyone plays.
    if (!intro) {
      if (s === 0) this.hit('frame', t, 0.65, 'folk');
      if (round > 0 && ph < 3) {
        if (s === 6 || s === 10) this.hit('frame', t, 0.32, 'folk');
        if (s === 8) this.hit('frame', t, 0.5, 'folk');
      }
      if (s % 4 === 2) this.hit('shaker', t, round === 0 ? 0.4 : 0.55, 'folk');
      if (round === 2 && ph > 0 && ph < 3 && (s === 4 || s === 12)) this.hit('tamb', t, 0.6, 'folk');
    }

    // The tune (ornamented once it has been heard plainly), and the cello's countermelody under it.
    if (ph < 3) {
      const plain = [THEME_A, THEME_B, THEME_C][ph];
      const tune = round === 0 && this.hearths <= 3 ? plain : this.varied('hearth' + ph, plain, round === 1 ? 0.5 : 0.85);
      const counter = [CELLO_A, CELLO_B, CELLO_C][ph];
      if (round === 0) {
        this.mel(tune, pos, t, 'flute', 'major', 12, 0.7);
        if (ph > 0) this.mel(counter, pos, t, 'cello', 'major', -12, 0.55);
      } else if (round === 1) {
        if (ph < 2) this.mel(tune, pos, t, 'reed', 'major', 0, 0.75);
        else this.mel(tune, pos, t, 'flute', 'major', 12, 0.7);
        this.mel(counter, pos, t, 'cello', 'major', -12, 0.6);
        if (ph === 2 && s === 0) for (const m of tones(this.key, c, 53, 2)) this.horn(m, t, 12 * this.sd, 0.4);
      } else {
        if (ph === 0) this.mel(tune, pos, t, 'flute', 'major', 12, 0.72);
        else if (ph === 1) {
          this.mel(tune, pos, t, 'reed', 'major', 0, 0.75);
          this.mel(tune, pos, t, 'flute', 'major', 12, 0.45, 2);
        } else {
          this.mel(tune, pos, t, 'flute', 'major', 12, 0.75);
          this.mel(tune, pos, t, 'reed', 'major', 0, 0.5, -2);
          if (s === 0) for (const m of tones(this.key, c, 53, 3)) this.horn(m, t, 16 * this.sd, 0.5);
          if (s % 4 === 0) this.bell(tones(this.key, c, 81, 3)[(s >> 2) % 3], t, 0.3);
        }
        if (ph !== 1) this.mel(counter, pos, t, 'cello', 'major', -12, 0.6);
      }
    } else {
      // Interlude: bells; later times round the whistle improvises, and the clarinet leads back in.
      if (s % 8 === 0) this.bell(tones(this.key, c, 76, 3)[s === 0 ? 2 : 1], t, 0.4);
      if (round > 0 && pb < 3) this.playRiff(this.riff('hearth-solo', (r) => improvise(r, this.key, 'major', P_A.slice(0, 3), this.key + 12, this.key + 26, this.key + 16, 0.55)), pos, t, 'whistle', 0.6);
      if (pb === 3 && round > 0) this.mel(LEAD_IN, s, t, 'reed', 'major', 0, 0.55);
    }
  }

  /** "Reel": a fast fiddle tune on the theme's opening, a whistle on the lift, then the fiddle lets loose. */
  private pReel(t: number, bar: number, s: number): void {
    const sec = bar >> 2;
    const prog = sec < 2 ? P_REEL : sec === 2 ? P_C : P_A;
    const cs = prog[bar & (sec < 2 ? 7 : 3)];
    const c = this.at(cs, s);
    if (s === 0 || (s === 8 && cs.length > 1)) this.padChord(c, t, cs.length > 1 ? 8 : 16, 0.32);
    // Oom-pah: bass on the beat, the dulcimer struck off it; the bodhrán drives in 8ths.
    this.bassPart(c, s, t, 'two', cs.length > 1);
    if (s === 4 || s === 12) this.strum(c, t, this.key - 2, 3, 0.55, 'dulc');
    if (s % 2 === 0) this.hit('bodh', t, [0.9, 0.3, 0.6, 0.35][(s >> 1) % 4] * (s === 0 ? 1.1 : 1), 'folk');
    if ((bar & 3) === 3 && s >= 12) this.hit('bodhTap', t, 0.5 + (s - 12) * 0.1, 'folk');
    if (sec >= 2 && (s === 4 || s === 12)) this.hit('tamb', t, 0.5, 'folk');
    const pos = (bar & 3) * 16 + s;
    if (sec < 2) {
      // The tune twice; the second time round it is ornamented.
      const tune = sec === 0 ? REEL : this.varied('reel', REEL, 0.6);
      this.mel(tune, (bar & 7) * 16 + s, t, 'fiddle', 'major', 0, 0.8);
      if (sec === 1) this.mel(tune, (bar & 7) * 16 + s, t, 'whistle', 'major', 12, 0.35, 2);
    } else if (sec === 2) {
      this.mel(this.varied('reel-c', THEME_C, 0.7), pos, t, 'whistle', 'major', 12, 0.75);
      this.mel(CELLO_C, pos, t, 'fiddle', 'major', 0, 0.5);
    } else {
      this.playRiff(this.riff('reel-solo', (r) => improvise(r, this.key, 'major', P_A, this.key - 3, this.key + 17, this.key + 7, 0.85)), pos, t, 'fiddle', 0.8);
    }
  }

  /** "Pastorale": slow and open — a drone, rolling harp, the cello sings the theme at half speed, birds. */
  private pPastorale(t: number, bar: number, s: number): void {
    const prog = bar < 8 ? P_PASTORALE : bar < 12 ? P_LIFT : P_B;
    const cs = prog[bar < 8 ? bar : bar & 3];
    const c = this.at(cs, s);
    if (bar % 4 === 0 && s === 0) this.drone(this.key - 12, t, 64 * this.sd, 0.8);
    if (s === 0 || (s === 8 && cs.length > 1)) this.padChord(c, t, cs.length > 1 ? 8 : 16, 0.3);
    this.bassPart(c, s, t, 'pedal', cs.length > 1);
    // Harp in 8ths, up and back down the chord.
    if (s % 2 === 0) this.pluck(tones(this.key, c, this.key - 3, 6)[[0, 1, 2, 3, 4, 5, 4, 3][s >> 1]], t, s === 0 ? 0.5 : 0.36, 2.4, 'harp');
    if (bar < 8) this.mel(THEME_SLOW, bar * 16 + s, t, 'cello', 'major', -12, 0.85);
    else if (bar < 12) this.playRiff(this.riff('past-solo', (r) => improvise(r, this.key, 'major', P_LIFT, this.key, this.key + 14, this.key + 4, 0.3)), (bar - 8) * 16 + s, t, 'reed', 0.65);
    else {
      this.mel(this.varied('past-b', THEME_B, 0.4), (bar - 12) * 16 + s, t, 'flute', 'major', 12, 0.65);
      this.mel(CELLO_B, (bar - 12) * 16 + s, t, 'cello', 'major', -12, 0.5);
    }
    // Birds, and a bell now and then.
    if ((bar === 2 || bar === 5 || bar === 9 || bar === 13) && s === 6) this.chirp(t, 0.5);
    if (bar % 2 === 1 && s === 8) this.bell(tones(this.key, c, this.key + 19, 3)[bar % 3], t, 0.3);
  }

  /** "Ballad": the theme in the relative minor over fingerpicked lute; the horn takes the lift, the clarinet improvises. */
  private pBallad(t: number, bar: number, s: number): void {
    const sec = bar >> 2;
    const prog = sec < 2 ? P_BALLAD : sec === 2 ? P_BALLAD_C : P_BALLAD_END;
    const cs = prog[sec < 2 ? bar & 7 : bar & 3];
    const c = this.at(cs, s);
    if (s === 0) this.padChord(c, t, 16, 0.4);
    this.bassPart(c, s, t, 'two', false);
    // Fingerpicking: the low string on the beat, the chord above it.
    if (s % 2 === 0) {
      const v = tones(this.key, c, this.key - 7, 4);
      this.pluck(s % 8 === 0 ? v[0] : v[[0, 2, 3, 1][(s >> 1) % 4]], t, s % 8 === 0 ? 0.55 : 0.38);
    }
    if (s === 0 || s === 8) this.hit('frame', t, s === 0 ? 0.5 : 0.3, 'folk');
    if (sec >= 2 && s % 4 === 2) this.hit('shaker', t, 0.35, 'folk');
    const pos = (bar & 3) * 16 + s;
    if (sec === 0) this.mel(LAMENT, pos, t, 'whistle', 'minor', 12, 0.6);
    else if (sec === 1) this.mel(this.varied('ballad-b', THEME_B, 0.5), pos, t, 'flute', 'minor', 12, 0.65);
    else if (sec === 2) {
      this.mel(THEME_C, pos, t, 'horn', 'minor', 0, 0.75);
      this.mel(CELLO_C, pos, t, 'cello', 'minor', -12, 0.55);
    } else this.playRiff(this.riff('ballad-solo', (r) => improvise(r, this.key, 'minor', P_BALLAD_END, this.key, this.key + 15, this.key + 7, 0.45)), pos, t, 'reed', 0.7);
  }

  /** "Festival": a dance with everyone in, call and response, and a lift up a step for the last four bars. */
  private pFestival(t: number, bar: number, s: number): void {
    const sec = bar >> 2;
    if (bar === 12 && s === 0) {
      this.key += 2;
      this.hit('crash', t, 0.6);
    }
    const prog = [P_A, P_B, P_A, P_C][sec];
    const cs = prog[bar & 3];
    const c = this.at(cs, s);
    if (s === 0 || (s === 8 && cs.length > 1)) this.padChord(c, t, cs.length > 1 ? 8 : 16, 0.4);
    this.bassPart(c, s, t, 'walk', cs.length > 1);
    // Strummed dulcimer and lute: down on the beat, a light upstroke between.
    if (s % 4 === 0) this.strum(c, t, this.key - 2, 4, 0.5, 'dulc');
    if (s % 4 === 2) this.strum(c, t, this.key - 5, 3, 0.3, 'pluck', true);
    if (s === 0 || s === 8) this.hit('frame', t, s === 0 ? 0.7 : 0.5, 'folk');
    if (s === 4 || s === 12) this.hit('tamb', t, 0.65, 'folk');
    if (bar === 11 && s >= 8) this.hit('snare', t, 0.2 + (s - 8) * 0.07);
    const pos = (bar & 3) * 16 + s;
    if (sec === 0) {
      const tune = this.varied('fest-a', THEME_A, 0.8);
      this.mel(tune, pos, t, 'horn', 'major', 0, 0.6);
      this.mel(tune, pos, t, 'flute', 'major', 12, 0.65);
    } else if (sec === 1) {
      this.mel(THEME_B, pos, t, 'fiddle', 'major', 0, 0.75);
      this.mel(THEME_B, pos, t, 'whistle', 'major', 12, 0.4, 2);
    } else if (sec === 2) {
      // Call and response: the fiddle plays a phrase, the whistle answers it an octave up.
      const r = this.riff('fest-call', (rr) => improvise(rr, this.key, 'major', P_A, this.key, this.key + 14, this.key + 4, 0.75));
      for (const [m, at, len] of r) {
        if ((at & 15) >= 8) continue;
        if (at === pos) this.note('fiddle', m, t, Math.min(len, 8 - (at & 15)) * this.sd, 0.75);
        if (at + 8 === pos) this.note('whistle', m + 12, t, Math.min(len, 8 - (at & 15)) * this.sd, 0.55);
      }
    } else {
      this.mel(THEME_C, pos, t, 'flute', 'major', 12, 0.75);
      this.mel(THEME_C, pos, t, 'fiddle', 'major', 0, 0.6);
      if (s === 0) for (const m of tones(this.key, c, this.key - 9, 3)) this.horn(m, t, 16 * this.sd, 0.5);
      if (s % 4 === 0) this.bell(tones(this.key, c, this.key + 19, 3)[(s >> 2) % 3], t, 0.28);
    }
  }

  /** Bass for the peace pieces: two to a bar, walking, or one held note — and 8ths once the countdown is near. */
  private bassPart(c: Chord, s: number, t: number, style: 'two' | 'walk' | 'pedal', split: boolean): void {
    const root = this.bassOf(c);
    if (this.drive) {
      if (s % 2 === 0) this.bassS(s % 8 === 4 ? root + 12 : root, t, 1.7 * this.sd, s % 4 === 0 ? 0.8 : 0.6);
    } else if (style === 'walk') {
      if (s % 4 === 0) this.bassS(root + [0, 7, 12, 7][s >> 2], t, 3.4 * this.sd, s === 0 ? 0.8 : 0.6);
    } else if (style === 'two') {
      if (s === 0) this.bassS(root, t, 7 * this.sd, 0.85);
      else if (s === 8) this.bassS(split ? root : root + 7, t, 6 * this.sd, 0.65);
    } else if (s === 0 || (split && s === 8)) this.bassS(root, t, (split ? 7 : 15) * this.sd, 0.7);
  }

  /** A solo made up once per piece (the same every time it's asked for), new the next time the piece plays. */
  private riff(name: string, make: (rnd: () => number) => Riff): Riff {
    let r = this.riffs.get(name);
    if (!r) {
      r = make(mulberry32(this.plays * 7919 + hash(name)));
      this.riffs.set(name, r);
    }
    return r;
  }

  /** The theme phrase `ph` with ornaments, different each time the piece plays. */
  private varied(name: string, ph: N[], amount: number): N[] {
    let v = this.variants.get(name);
    if (!v) {
      v = varyTheme(ph, mulberry32(this.plays * 104729 + hash(name)), amount);
      this.variants.set(name, v);
    }
    return v;
  }

  private playRiff(r: Riff, pos: number, t: number, inst: Inst, vel: number): void {
    for (const [m, at, len] of r) if (at === pos) this.note(inst, m, t, len * this.sd, vel * (pos % 16 === 0 ? 1 : 0.88));
  }

  private sBattle(t: number, bar: number, s: number, boss: boolean): void {
    const st = this.st;
    const L = this.dangerS;
    const pb = bar & 7;
    const c = (boss ? P_BOSS : P_BATTLE)[pb][0];
    const sd = this.sd;
    if (s === 0) {
      this.padChord(c, t, 16, 0.55 + 0.3 * L, 48, 64);
      if (boss || L > this.choirAt()) this.choirChord(c, t, 16, 0.55 + 0.4 * L);
      if (L > (boss ? 0.6 : 0.78)) for (const m of tones(this.key, c, 69, 2)) this.trem(m, t, 16 * sd, 0.7);
      // The battle theme: as the wave opens, for a sally or a boss, and every other eight bars when it's tense.
      this.leadOn = boss || st.sally || bar < 8 || (L > 0.45 && Math.floor(bar / 8) % 2 === 1);
    }

    // Drums.
    const v = Math.min(1, 0.45 + L * 0.7);
    if (boss) {
      if (s % 4 === 0) this.hit(s === 0 ? 'low' : 'taiko', t, v);
      if (s === 6 || s === 14) this.hit('taiko', t, v * 0.7);
      if (s % 2 === 0) this.hit('click', t, v * 0.45);
      if (bar % 2 === 1 && s >= 12) this.hit('tom', t, v * (0.5 + (s - 12) * 0.15));
    } else {
      if (s === 0 || s === 8) this.hit(s === 0 && L > 0.5 ? 'low' : 'taiko', t, v);
      if (L > 0.28 && (s === 6 || s === 11 || s === 14)) this.hit('tom', t, v * 0.8);
      if (L > 0.5 && (s === 3 || s === 10)) this.hit('taiko', t, v * 0.75);
      if (L > 0.55 && s % 2 === 0) this.hit('click', t, v * 0.5);
      if (L > 0.72 && bar % 2 === 1 && s >= 12) this.hit('tom', t, v * (0.5 + (s - 12) * 0.15));
      // Following the hero out: a march.
      if (st.sally) {
        if (s === 4 || s === 12) this.hit('snare', t, 0.7);
        if (s === 14 || s === 15) this.hit('snare', t, 0.35);
      }
    }

    // Bass: driving 8ths, galloping when it's tense.
    const root = this.bassOf(c);
    const gallop = boss || L > 0.6;
    if (gallop ? s % 4 !== 1 : s % 2 === 0) this.bassH(root + BASS8[s >> 1], t, (gallop ? 0.9 : 1.8) * sd, s % 8 === 0 ? 0.9 : 0.7);

    // String ostinato.
    if (boss || L > 0.3) {
      const fast = boss || L > 0.55;
      if (fast || s % 2 === 0) this.stac(tones(this.key, c, 50, 5)[OST[s]], t, s % 4 === 0 ? 0.9 : 0.65);
    }

    // Brass stabs, kept low under the tune.
    if (boss || L > 0.5) {
      const len = s === 0 ? 6 : s === 10 ? 2 : s === 12 ? 4 : 0;
      if (len && !(this.leadOn && s !== 0)) for (const m of tones(this.key, c, 48, 3)) this.brass(m, t, len * sd * 0.9, 0.55 + 0.4 * L);
    }

    if (this.leadOn) {
      const pos = pb * 16 + s;
      if (boss) {
        this.mel(BOSS, pos, t, 'lead', 'phrygian', -12, 0.95);
        this.mel(BOSS, pos, t, 'lead', 'phrygian', 0, 0.5);
      } else this.mel(BATTLE, pos, t, 'lead', 'minor', 0, st.sally ? 0.95 : 0.8);
    }

    // The Frozen North glitters.
    if (st.act === 4 && s % 4 === 2) this.bell(tones(this.key, c, 79, 3)[(s >> 2) % 3], t, 0.3);
  }

  private sClear(t: number, s: number): void {
    const c = K.I;
    if (s === 0) {
      this.hit('crash', t, 0.9);
      this.hit('low', t, 0.9);
      this.hit('taiko', t, 0.7);
      for (const m of tones(this.key, c, 55, 3)) this.brass(m, t, 12 * this.sd, 0.85);
      this.padChord(c, t, 16, 0.7);
      this.bassH(this.bassOf(c), t, 8 * this.sd, 0.9);
    }
    this.mel(FANFARE, s, t, 'lead', 'major', 0, 0.95);
    if (s >= 8 && s % 2 === 0) this.bell(tones(this.key, c, 74, 4)[((s - 8) >> 1) % 4], t, 0.45);
    if (s === 8) this.hit('taiko', t, 0.6);
    if (s === 12) this.hit('timp', t, 0.6);
  }

  private sVictory(t: number, bar: number, s: number): void {
    const cyc = bar % 16;
    const ph = cyc >> 2;
    const pb = cyc & 3;
    const cs = [P_A, P_B, P_C, P_B][ph][pb];
    const c = this.at(cs, s);
    this.harmony(cs, s, t, 0.7, false);
    if (s % 2 === 0) this.pluck(tones(this.key, c, 55, 4)[ARP[s >> 1]], t, s % 8 === 0 ? 0.7 : 0.5);
    // A march.
    if (s === 0) this.hit('taiko', t, 0.8);
    if (s === 8) this.hit('taiko', t, 0.6);
    if (s === 4 || s === 12) this.hit('snare', t, 0.55);
    if (pb === 3 && s >= 12) this.hit('snare', t, 0.3 + (s - 12) * 0.1);
    if (cyc === 0 && s === 0) this.hit('crash', t, 0.7);
    const pos = pb * 16 + s;
    if (ph === 2) {
      this.mel(THEME_C, pos, t, 'flute', 'major', 12, 0.8);
      if (s % 8 === 4) this.bell(tones(this.key, c, 79, 3)[(s >> 3) + 1], t, 0.4);
    } else this.mel(ph === 0 ? THEME_A : THEME_B, pos, t, 'lead', 'major', 0, 0.85);
  }

  private sDefeat(t: number, bar: number, s: number): void {
    // A bar of quiet, then the theme in the minor, then four bars of chords.
    if (bar === 0) {
      if (s === 0) this.hit('timp', t, 0.9);
      if (s === 8) this.padChord(K.i, t, 8, 0.5);
      return;
    }
    const cyc = (bar - 1) % 8;
    const pb = cyc & 3;
    const c = P_LAMENT[pb][0];
    if (s === 0) {
      this.padChord(c, t, 16, 0.6);
      this.choirChord(c, t, 16, 0.55);
      this.bassS(this.bassOf(c), t, 16 * this.sd, 0.55);
    }
    if (cyc < 4) this.mel(LAMENT, pb * 16 + s, t, 'flute', 'minor', 12, 0.65);
  }

  private playAccent(t: number): void {
    const a = this.accent;
    this.accent = null;
    if (a === 'boss') {
      this.hit('crash', t, 1);
      this.hit('low', t, 1);
      this.hit('taiko', t, 0.8);
      // A major chord: the tide turns.
      for (const m of tones(this.key, K.I, 55, 3)) this.brass(m, t, 8 * this.sd, 0.9, 'lead');
    } else if (a === 'camp') {
      this.hit('crash', t, 0.6);
      this.hit('taiko', t, 0.8);
    }
  }

  // ───────────── Helpers ─────────────

  private at(cs: Chord[], s: number): Chord {
    return cs.length > 1 && s >= 8 ? cs[1] : cs[0];
  }

  private bassOf(c: Chord): number {
    return 36 + mod(this.key + c.r - 36, 12);
  }

  private deg(mode: Mode, d: number, acc: number): number {
    return this.key + 12 * Math.floor(d / 7) + SCALES[mode][mod(d, 7)] + acc;
  }

  /** Pad chord at each chord change; bass on 1 and 3, walking quarters, or driving 8ths. */
  private harmony(cs: Chord[], s: number, t: number, padVel: number, drive: boolean, walk = false): void {
    const c = this.at(cs, s);
    if (s === 0 || (s === 8 && cs.length > 1)) this.padChord(c, t, cs.length > 1 ? 8 : 16, padVel);
    const root = this.bassOf(c);
    if (drive) {
      if (s % 2 === 0) this.bassS(s % 8 === 4 ? root + 12 : root, t, 1.7 * this.sd, s % 4 === 0 ? 0.8 : 0.6);
    } else if (walk) {
      if (s % 4 === 0) this.bassS(root + [0, 7, 12, 7][s >> 2], t, 3.4 * this.sd, s === 0 ? 0.8 : 0.6);
    } else if (s === 0) this.bassS(root, t, 7 * this.sd, 0.85);
    else if (s === 8) this.bassS(cs.length > 1 ? root : root + 7, t, 6 * this.sd, 0.65);
  }

  /** Play every note of `ph` that starts at `pos`; `shift` moves it up or down the scale (to play in thirds). */
  private mel(ph: N[], pos: number, t: number, inst: Inst, mode: Mode, oct: number, vel: number, shift = 0): void {
    for (const n of ph) {
      if (n[1] !== pos) continue;
      this.note(inst, this.deg(mode, n[0] + shift, n[3] ?? 0) + oct, t, n[2] * this.sd, vel * (pos % 16 === 0 ? 1 : 0.85));
    }
  }

  /** One melody note on any instrument, lasting `dur` seconds (slightly detached where the instrument breathes or bows). */
  private note(inst: Inst, m: number, t: number, dur: number, v: number): void {
    switch (inst) {
      case 'flute': return this.flute(m, t, dur * 0.97, v);
      case 'reed': return this.reed(m, t, dur * 0.95, v);
      case 'cello': return this.cello(m, t, dur, v);
      case 'lead': return this.brass(m, t, dur * 0.92, v, 'lead');
      case 'horn': return this.horn(m, t, dur * 0.95, v);
      case 'fiddle': return this.fiddle(m, t, dur * 0.94, v);
      case 'whistle': return this.whistle(m, t, dur * 0.92, v);
      case 'dulc': return this.dulcimer(m, t, v);
      case 'pluck': return this.pluck(m, t, v, Math.max(dur, 0.6));
      default: return this.bell(m, t, v);
    }
  }

  /** The harp spreads a chord upward. */
  private roll(c: Chord, t: number, lo: number, n: number, vel: number): void {
    tones(this.key, c, lo, n).forEach((m, i) => this.pluck(m, t + i * this.sd * 0.5, vel * (1 - i * 0.07), 2.4, 'harp'));
  }

  private padChord(c: Chord, t: number, steps: number, vel: number, lo = 52, hi = 72): void {
    const v = voiceLead(this.prevPad, this.key, c, lo, hi, 4);
    this.prevPad = v;
    for (const m of v) this.pad(m, t, steps * this.sd, vel);
  }

  private choirChord(c: Chord, t: number, steps: number, vel: number): void {
    const v = voiceLead(this.prevChoir, this.key, c, 57, 76, 3);
    this.prevChoir = v;
    for (const m of v) this.choir(m, t, steps * this.sd, vel);
  }

  // ───────────── Instruments ─────────────

  private osc(type: OscillatorType, f: number, t: number, end: number, detune = 0): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    if (detune) o.detune.value = detune;
    o.start(t);
    o.stop(end);
    return o;
  }

  /** Attack to `peak`, decay toward `sus`×peak, release after `hold`. */
  private env(t: number, a: number, peak: number, hold: number, rel: number, sus = 1, decay = 0.2): GainNode {
    const g = this.ctx.createGain();
    const p = g.gain;
    p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(peak, t + a);
    if (sus < 1) p.setTargetAtTime(peak * sus, t + a, decay);
    p.setTargetAtTime(0, t + Math.max(a, hold), rel / 5);
    return g;
  }

  /** Vibrato on `params`, fading in after `delay`. */
  private vib(t: number, end: number, rate: number, depth: number, delay: number, params: AudioParam[]): void {
    const lfo = this.osc('sine', rate, t, end);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(depth, t + delay);
    lfo.connect(g);
    for (const p of params) g.connect(p);
  }

  private to(g: AudioNode, layer: LayerName): void {
    g.connect(this.L[layer].bus);
  }

  /** Warm strings: two detuned saws, slow in and out. */
  private pad(m: number, t: number, dur: number, vel: number): void {
    const f = mtof(m);
    const end = t + dur + 1.4;
    const g = this.env(t, 0.45, vel * 0.13, dur, 1.2);
    for (const d of [-8, 8]) this.osc('sawtooth', f, t, end, d).connect(g);
    this.to(g, 'pad');
  }

  /** Lute, harp or dulcimer string: a Karplus–Strong sample played at the note's pitch (`detune` × rate). */
  private pluck(m: number, t: number, vel: number, len = 2, layer: 'pluck' | 'harp' | 'dulc' = 'pluck', detune = 1): void {
    let b = this.plucks[0];
    for (const p of this.plucks) if (Math.abs(p.m - m) < Math.abs(b.m - m)) b = p;
    const rate = (mtof(m) / b.f) * detune;
    const src = this.ctx.createBufferSource();
    src.buffer = b.buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vel * 0.9, t);
    g.gain.setTargetAtTime(0, t + len, 0.08);
    src.connect(g);
    this.to(g, layer);
    src.start(t);
    src.stop(t + Math.min(len + 0.5, b.buf.duration / rate));
  }

  /** Sine and triangle with a breath at the start and vibrato that grows. */
  private flute(m: number, t: number, dur: number, vel: number): void {
    const f = mtof(m);
    const end = t + dur + 0.4;
    const g = this.env(t, 0.06, vel * 0.2, dur, 0.25, 0.85, 0.15);
    const o = this.osc('sine', f, t, end);
    const o2 = this.osc('triangle', f, t, end);
    const g2 = this.ctx.createGain();
    g2.gain.value = 0.35;
    o.connect(g);
    o2.connect(g2);
    g2.connect(g);
    if (dur > 0.3) this.vib(t, end, 5.2, f * 0.006, Math.min(0.5, dur), [o.frequency, o2.frequency]);
    this.to(g, 'flute');
    this.nz(t, 0.1, 0.05 * vel, 'bandpass', f * 2, 1.2, 'flute', undefined, 0.02);
  }

  /** Fiddle: two bright saws with a bowed attack and vibrato on held notes; the layer gives it a wooden body. */
  private fiddle(m: number, t: number, dur: number, vel: number): void {
    const f = mtof(m);
    const end = t + dur + 0.3;
    const g = this.env(t, 0.03, vel * 0.09, dur, 0.14, 0.85, 0.15);
    const oscs = [-5, 5].map((d) => this.osc('sawtooth', f, t, end, d));
    for (const o of oscs) o.connect(g);
    if (dur > 0.25) this.vib(t, end, 5.8, f * 0.006, 0.12, oscs.map((o) => o.frequency));
    this.to(g, 'fiddle');
  }

  /** Tin whistle: a pure, high tone with a breathy chiff at the start and a quick vibrato. */
  private whistle(m: number, t: number, dur: number, vel: number): void {
    const f = mtof(m);
    const end = t + dur + 0.2;
    const g = this.env(t, 0.02, vel * 0.13, dur, 0.1, 0.9, 0.1);
    const o = this.osc('sine', f, t, end);
    const o2 = this.osc('sine', f * 2, t, end);
    const g2 = this.ctx.createGain();
    g2.gain.value = 0.12;
    o.connect(g);
    o2.connect(g2);
    g2.connect(g);
    if (dur > 0.3) this.vib(t, end, 6.2, f * 0.007, 0.18, [o.frequency]);
    this.to(g, 'whistle');
    this.nz(t, 0.05, 0.05 * vel, 'bandpass', f * 1.5, 2, 'whistle', undefined, 0.005);
  }

  /** Hammered dulcimer: two strings a hair apart (a shimmer) and a bright tick from the hammer. */
  private dulcimer(m: number, t: number, vel: number): void {
    for (const d of [1, 1.0035]) this.pluck(m, t, vel * 0.55, 1.6, 'dulc', d);
    const o = this.osc('sine', mtof(m) * 2, t, t + 0.3);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.05 * vel, t);
    g.gain.setTargetAtTime(0, t, 0.05);
    o.connect(g);
    this.to(g, 'dulc');
  }

  /** A strummed chord: `n` chord tones from `lo`, a few milliseconds apart (upward, or down for an upstroke). */
  private strum(c: Chord, t: number, lo: number, n: number, vel: number, layer: 'pluck' | 'dulc', up = false): void {
    const ns = tones(this.key, c, lo, n);
    if (up) ns.reverse();
    ns.forEach((m, i) => (layer === 'dulc' ? this.dulcimer(m, t + i * 0.018, vel) : this.pluck(m, t + i * 0.018, vel, 0.5)));
  }

  /** Hurdy-gurdy drone: the key note, its fifth and the octave below, swelling slowly. */
  private drone(m: number, t: number, dur: number, vel: number): void {
    const f = mtof(m);
    const end = t + dur + 1.6;
    const g = this.env(t, 0.9, vel * 0.06, dur, 1.4);
    for (const [r, d] of [[1, -4], [1.5, 3], [0.5, 0]] as const) this.osc('sawtooth', f * r, t, end, d).connect(g);
    this.to(g, 'drone');
  }

  /** A bird: two or three quick rising chirps. */
  private chirp(t: number, vel: number): void {
    const n = 2 + Math.floor(Math.random() * 2);
    const f0 = 2600 + Math.random() * 600;
    for (let i = 0; i < n; i++) {
      const tt = t + i * 0.11;
      const o = this.osc('sine', f0, tt, tt + 0.12);
      o.frequency.exponentialRampToValueAtTime(f0 * 1.35, tt + 0.07);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, tt);
      g.gain.linearRampToValueAtTime(0.05 * vel, tt + 0.01);
      g.gain.setTargetAtTime(0, tt + 0.04, 0.02);
      o.connect(g);
      this.to(g, 'whistle');
    }
  }

  /** Clarinet: a hollow square wave that brightens as it speaks, a breath, late vibrato. */
  private reed(m: number, t: number, dur: number, vel: number): void {
    const c = this.ctx;
    const f = mtof(m);
    const end = t + dur + 0.4;
    const o = this.osc('square', f, t, end);
    const filt = c.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = 0.8;
    filt.frequency.setValueAtTime(f * 1.5, t);
    filt.frequency.linearRampToValueAtTime(Math.min(4000, f * (2.5 + 2 * vel)), t + 0.08);
    const g = this.env(t, 0.05, vel * 0.1, dur, 0.2, 0.85, 0.2);
    o.connect(filt);
    filt.connect(g);
    if (dur > 0.3) this.vib(t, end, 5, f * 0.004, Math.min(0.5, dur), [o.frequency]);
    this.to(g, 'reed');
    this.nz(t, 0.08, 0.03 * vel, 'bandpass', f * 3, 1.5, 'reed', undefined, 0.02);
  }

  /** Cello: two saws under a slow bow, vibrato coming in late. */
  private cello(m: number, t: number, dur: number, vel: number): void {
    const f = mtof(m);
    const end = t + dur + 0.8;
    const g = this.env(t, 0.16, vel * 0.11, dur, 0.5, 0.8, 0.3);
    const oscs = [-4, 5].map((d) => this.osc('sawtooth', f, t, end, d));
    for (const o of oscs) o.connect(g);
    this.vib(t, end, 5.3, f * 0.005, 0.35, oscs.map((o) => o.frequency));
    this.to(g, 'cello');
  }

  /** French horn, far off: a dark swell that opens a little as it grows. */
  private horn(m: number, t: number, dur: number, vel: number): void {
    const c = this.ctx;
    const f = mtof(m);
    const end = t + dur + 0.7;
    const filt = c.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = 0.9;
    filt.frequency.setValueAtTime(f * 1.4, t);
    filt.frequency.linearRampToValueAtTime(f * (2.4 + 1.5 * vel), t + 0.5);
    const g = this.env(t, 0.35, vel * 0.13, dur, 0.6, 0.85, 0.4);
    for (const [type, d] of [['sawtooth', -3], ['triangle', 4]] as const) this.osc(type, f, t, end, d).connect(filt);
    filt.connect(g);
    this.to(g, 'horn');
  }

  /** Two saws through a low-pass that opens with the attack: louder is brighter. */
  private brass(m: number, t: number, dur: number, vel: number, layer: 'brass' | 'lead' = 'brass'): void {
    const c = this.ctx;
    const f = mtof(m);
    const end = t + dur + 0.5;
    const filt = c.createBiquadFilter();
    filt.type = 'lowpass';
    filt.Q.value = 1.4;
    const fp = filt.frequency;
    fp.setValueAtTime(f * 1.2, t);
    fp.linearRampToValueAtTime(Math.min(7000, f * (3 + 6 * vel)), t + 0.06);
    fp.setTargetAtTime(Math.min(5000, f * (2 + 3 * vel)), t + 0.06, 0.2);
    fp.setTargetAtTime(f, t + dur, 0.08);
    const g = this.env(t, 0.035, 0.14 * vel, dur, 0.22, 0.75, 0.25);
    const oscs = [-6, 6].map((d) => this.osc('sawtooth', f, t, end, d));
    for (const o of oscs) o.connect(filt);
    if (layer === 'lead' && dur > 0.35) this.vib(t, end, 5.5, f * 0.004, 0.3, oscs.map((o) => o.frequency));
    filt.connect(g);
    this.to(g, layer);
  }

  /** A short bowed note for the ostinato. */
  private stac(m: number, t: number, vel: number): void {
    const f = mtof(m);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.2 * vel, t + 0.008);
    g.gain.setTargetAtTime(0, t + 0.01, 0.05);
    for (const d of [-5, 7]) this.osc('sawtooth', f, t, t + 0.3, d).connect(g);
    this.to(g, 'str');
  }

  private bassS(m: number, t: number, dur: number, vel: number): void {
    const f = mtof(m);
    const end = t + dur + 0.4;
    const g = this.env(t, 0.01, vel * 0.32, dur, 0.15, 0.55, 0.25);
    this.osc('triangle', f, t, end).connect(g);
    const s = this.ctx.createGain();
    s.gain.value = 0.5;
    this.osc('sine', f, t, end).connect(s);
    s.connect(g);
    this.to(g, 'bassS');
  }

  private bassH(m: number, t: number, dur: number, vel: number): void {
    const f = mtof(m);
    const end = t + dur + 0.2;
    const g = this.env(t, 0.005, vel * 0.3, dur, 0.06, 0.5, 0.12);
    this.osc('sawtooth', f, t, end).connect(g);
    const s = this.ctx.createGain();
    s.gain.value = 0.6;
    this.osc('sine', f, t, end).connect(s);
    s.connect(g);
    this.to(g, 'bassH');
  }

  private choir(m: number, t: number, dur: number, vel: number): void {
    const f = mtof(m);
    const end = t + dur + 1.2;
    const g = this.env(t, 0.4, vel * 0.11, dur, 0.9);
    const oscs = [-9, 9].map((d) => this.osc('sawtooth', f, t, end, d));
    for (const o of oscs) o.connect(g);
    this.vib(t, end, 4.6, f * 0.005, 0.5, oscs.map((o) => o.frequency));
    this.to(g, 'choir');
  }

  /** Celesta-like FM bell. */
  private bell(m: number, t: number, vel: number): void {
    const c = this.ctx;
    const f = mtof(m);
    const end = t + 1.8;
    const car = this.osc('sine', f, t, end);
    const md = this.osc('sine', f * 4, t, end);
    const mg = c.createGain();
    mg.gain.setValueAtTime(f * 1.4, t);
    mg.gain.setTargetAtTime(0, t, 0.25);
    md.connect(mg);
    mg.connect(car.frequency);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.1 * vel, t + 0.004);
    g.gain.setTargetAtTime(0, t + 0.01, 0.4);
    car.connect(g);
    this.to(g, 'bell');
  }

  /** Strings bowed fast: a held note with its volume shaking. */
  private trem(m: number, t: number, dur: number, vel: number): void {
    const c = this.ctx;
    const f = mtof(m);
    const end = t + dur + 0.6;
    const g = this.env(t, 0.3, vel * 0.08, dur, 0.5);
    const am = c.createGain();
    am.gain.value = 0.55;
    const lfo = this.osc('sine', 12, t, end);
    const lg = c.createGain();
    lg.gain.value = 0.45;
    lfo.connect(lg);
    lg.connect(am.gain);
    for (const d of [-4, 4]) this.osc('sawtooth', f, t, end, d).connect(am);
    am.connect(g);
    this.to(g, 'trem');
  }

  private thump(t: number, f0: number, f1: number, dur: number, vol: number, layer: LayerName, type: OscillatorType = 'sine'): void {
    const o = this.osc(type, f0, t, t + dur + 0.1);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.003);
    g.gain.setTargetAtTime(0, t + 0.004, dur / 4);
    o.connect(g);
    this.to(g, layer);
  }

  private nz(t: number, dur: number, vol: number, type: BiquadFilterType, f: number, q: number, layer: LayerName, f2?: number, attack = 0.002): void {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.white;
    const filt = c.createBiquadFilter();
    filt.type = type;
    filt.frequency.setValueAtTime(f, t);
    if (f2) filt.frequency.exponentialRampToValueAtTime(f2, t + dur);
    filt.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.setTargetAtTime(0, t + attack, dur / 4);
    src.connect(filt);
    filt.connect(g);
    this.to(g, layer);
    src.start(t, Math.random() * 1.2);
    src.stop(t + dur + 0.05);
  }

  private hit(kind: Drum, t: number, vel: number, layer: LayerName = 'drums'): void {
    switch (kind) {
      case 'taiko':
        this.thump(t, 82, 44, 0.45, 0.55 * vel, layer);
        this.nz(t, 0.09, 0.28 * vel, 'lowpass', 700, 0.7, layer, 200);
        break;
      case 'low':
        this.thump(t, 58, 34, 0.6, 0.6 * vel, layer);
        this.nz(t, 0.12, 0.2 * vel, 'lowpass', 300, 0.7, layer);
        break;
      case 'tom':
        this.thump(t, 150, 95, 0.22, 0.3 * vel, layer);
        this.nz(t, 0.05, 0.14 * vel, 'bandpass', 900, 1.2, layer);
        break;
      case 'click':
        this.nz(t, 0.03, 0.12 * vel, 'highpass', 3500, 0.7, layer);
        break;
      case 'snare':
        this.thump(t, 200, 165, 0.1, 0.14 * vel, layer, 'triangle');
        this.nz(t, 0.14, 0.28 * vel, 'bandpass', 2400, 0.6, layer);
        break;
      case 'crash':
        this.nz(t, 1.6, 0.2 * vel, 'highpass', 4200, 0.5, layer);
        this.nz(t, 0.7, 0.09 * vel, 'bandpass', 7500, 1.5, layer);
        break;
      case 'timp': {
        const f = mtof(this.key - 24);
        this.thump(t, f * 1.04, f, 1.1, 0.5 * vel, layer);
        this.thump(t, f * 1.5 * 1.03, f * 1.5, 0.6, 0.15 * vel, layer);
        this.nz(t, 0.06, 0.12 * vel, 'lowpass', 500, 0.7, layer);
        break;
      }
      case 'frame':
        this.thump(t, 130, 80, 0.22, 0.3 * vel, layer);
        this.nz(t, 0.05, 0.1 * vel, 'bandpass', 700, 1, layer);
        break;
      case 'shaker':
        this.nz(t, 0.06, 0.06 * vel, 'bandpass', 6500, 1.5, layer, undefined, 0.015);
        break;
      case 'bodh':
        // Bodhrán: a deep goatskin frame drum.
        this.thump(t, 118, 58, 0.3, 0.38 * vel, layer);
        this.nz(t, 0.06, 0.12 * vel, 'lowpass', 520, 0.7, layer);
        break;
      case 'bodhTap':
        this.thump(t, 210, 165, 0.08, 0.2 * vel, layer);
        this.nz(t, 0.03, 0.08 * vel, 'bandpass', 1500, 1.2, layer);
        break;
      case 'tamb':
        this.nz(t, 0.14, 0.07 * vel, 'highpass', 7000, 0.7, layer, undefined, 0.003);
        this.nz(t, 0.06, 0.05 * vel, 'bandpass', 10500, 2, layer);
        break;
    }
  }

  /** A reversed-cymbal swell that peaks `dur` seconds after `t`. */
  private swellTo(t: number, dur: number): void {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.white;
    src.loop = true;
    const filt = c.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.value = 2500;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.06);
    src.connect(filt);
    filt.connect(g);
    this.to(g, 'drums');
    src.start(t);
    src.stop(t + dur + 0.1);
  }
}

// ───────────────────────────── Game hook-up ─────────────────────────────

let score: Score | null = null;

export const Music = {
  /** Every frame, with the game's state. */
  update(dt: number, st: MusicState): void {
    const h = musicHost();
    if (!h) return;
    try {
      score ??= new Score(h.ctx, h.out, h.verb);
      score.update(dt, st, h.ctx.currentTime);
    } catch (e) {
      // Music must never break the game.
      if (import.meta.env.DEV) console.warn('music', e);
    }
  },
  info(): string {
    return score ? score.info() : 'off';
  },
};

on('waveClear', () => score?.cue('clear'));
on('bossKilled', () => score?.cue('boss'));
on('threat', (a) => {
  if ((a as { kind?: string } | undefined)?.kind === 'campDown') score?.cue('camp');
});

/** Offline render for tests: `script` changes the state (and cues) at given times. */
export async function renderScore(
  secs: number,
  script: { at: number; st?: Partial<MusicState>; cue?: 'clear' | Accent }[],
  solo: LayerName[] | null = null,
  sr = 44100,
  piece = 0,
): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(secs * sr), sr);
  const desk = makeDesk(ctx);
  const sc = new Score(ctx, desk.music, desk.musicVerb);
  sc.solo = solo;
  sc.cuePiece(piece);
  let st: MusicState = { ...IDLE };
  let k = 0;
  const dt = 1 / 30;
  for (let t = 0; t < secs; t += dt) {
    while (k < script.length && script[k].at <= t) {
      st = { ...st, ...script[k].st };
      const cue = script[k].cue;
      if (cue) sc.cue(cue);
      k++;
    }
    sc.update(dt, st, t);
  }
  return ctx.startRendering();
}
