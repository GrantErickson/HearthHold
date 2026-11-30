/**
 * How enemies find their way round things: flow fields.
 *
 * The map is a grid of 1-unit cells. For each goal (the keep, the market, the way out north)
 * a field holds, for every cell, the distance to the goal round the buildings, and the
 * direction that shortens it; an enemy just reads the direction where it stands. The distances
 * come from fast marching (second order), so on open ground the way is a straight line, not a
 * zig-zag of grid steps, and round a building it bends smoothly.
 *
 * Walls are not in the fields: a wall between an enemy and its target is battered, climbed or
 * slipped through a gap by rules of their own (units.ts). The fields lead the way where there
 * is no wall in between: inside the walls, and out on the field.
 *
 * Fields are rebuilt only when a building goes up or comes down, and only when next asked for.
 */

export interface Box {
  x: number;
  z: number;
  hw: number;
  hd: number;
}
export type Goal = 'keep' | 'market' | 'exit';
/** Reach the edge of a box, or anywhere north of a line. */
export type GoalShape = { box: Box } | { northOf: number };

export interface NavWorld {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Buildings: nobody walks through these. */
  blocks(): readonly Box[];
  goal(g: Goal): GoalShape;
}

const CELL = 1;
/** Paths keep this far off buildings (more than the box: they don't scrape along the walls of houses). */
const BLOCK_PAD = 0.35;
/** Cells this far round a goal start from their exact distance to it. */
const SEED_BAND = 3.5;

interface Field {
  version: number;
  t: Float64Array;
  dx: Float32Array;
  dz: Float32Array;
}

let world: NavWorld | null = null;
let nx = 0;
let nz = 0;
let minX = 0;
let minZ = 0;
let version = 0;
let gridVersion = -1;
let blocked = new Uint8Array(0);
let known = new Uint8Array(0);
const fields = new Map<Goal, Field>();
const stats = { builds: 0, ms: 0 };

// A binary min-heap of (cost, cell); stale entries are skipped when popped.
let hk = new Float64Array(0);
let hv = new Int32Array(0);
let hn = 0;
function hpush(k: number, v: number): void {
  if (hn >= hk.length) {
    const k2 = new Float64Array(Math.max(1024, hk.length * 2));
    const v2 = new Int32Array(k2.length);
    k2.set(hk);
    v2.set(hv);
    hk = k2;
    hv = v2;
  }
  let i = hn++;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (hk[p] <= k) break;
    hk[i] = hk[p];
    hv[i] = hv[p];
    i = p;
  }
  hk[i] = k;
  hv[i] = v;
}
/** Pops the cheapest cell (its cost is left in `popped`). */
let popped = 0;
function hpop(): number {
  const top = hv[0];
  popped = hk[0];
  const k = hk[--hn];
  const v = hv[hn];
  let i = 0;
  for (;;) {
    let c = 2 * i + 1;
    if (c >= hn) break;
    if (c + 1 < hn && hk[c + 1] < hk[c]) c++;
    if (hk[c] >= k) break;
    hk[i] = hk[c];
    hv[i] = hv[c];
    i = c;
  }
  hk[i] = k;
  hv[i] = v;
  return top;
}

/** Calls `f` for every cell whose centre lies in the box grown by `pad`. */
function eachCell(b: Box, pad: number, f: (c: number) => void): void {
  const i0 = Math.max(0, Math.ceil((b.x - b.hw - pad - minX) / CELL - 0.5));
  const i1 = Math.min(nx - 1, Math.floor((b.x + b.hw + pad - minX) / CELL - 0.5));
  const k0 = Math.max(0, Math.ceil((b.z - b.hd - pad - minZ) / CELL - 0.5));
  const k1 = Math.min(nz - 1, Math.floor((b.z + b.hd + pad - minZ) / CELL - 0.5));
  for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) f(k * nx + i);
}

function buildGrid(): void {
  const w = world!;
  minX = w.minX;
  minZ = w.minZ;
  nx = Math.ceil((w.maxX - w.minX) / CELL);
  nz = Math.ceil((w.maxZ - w.minZ) / CELL);
  const n = nx * nz;
  if (blocked.length !== n) {
    blocked = new Uint8Array(n);
    known = new Uint8Array(n);
  }
  blocked.fill(0);
  for (const b of w.blocks()) eachCell(b, BLOCK_PAD, (c) => (blocked[c] = 1));
  gridVersion = version;
}

/** Settled cost at (i, k), or Infinity. */
function settled(t: Float64Array, i: number, k: number): number {
  if (i < 0 || k < 0 || i >= nx || k >= nz) return Infinity;
  const c = k * nx + i;
  return known[c] ? t[c] : Infinity;
}

// One axis of the update, upwind: its weight and the value it pulls toward (scratch).
let dirA = 0;
let dirB = 0;
/**
 * The upwind side along (di, dk) from (i, k). Second order when two settled cells line up on
 * that side: the first-order scheme alone lets every way drift a degree or so, which put
 * enemies a unit and a half off the straight line by the time they'd crossed the field.
 * False when neither side is settled.
 */
function upwind(t: Float64Array, i: number, k: number, di: number, dk: number): boolean {
  const a1 = settled(t, i - di, k - dk);
  const b1 = settled(t, i + di, k + dk);
  const s = a1 <= b1 ? -1 : 1;
  const t1 = Math.min(a1, b1);
  if (t1 === Infinity) return false;
  const t2 = settled(t, i + 2 * s * di, k + 2 * s * dk);
  if (t2 <= t1) {
    dirA = 9 / (4 * CELL * CELL);
    dirB = (4 * t1 - t2) / 3;
  } else {
    dirA = 1 / (CELL * CELL);
    dirB = t1;
  }
  return true;
}

/** The upwind solution of |grad T| = 1 at cell c, from its settled neighbours. */
function solve(t: Float64Array, c: number): number {
  const i = c % nx;
  const k = (c - i) / nx;
  const hasX = upwind(t, i, k, 1, 0);
  const a1 = dirA;
  const b1 = dirB;
  const hasZ = upwind(t, i, k, 0, 1);
  const a2 = dirA;
  const b2 = dirB;
  if (!hasX && !hasZ) return Infinity;
  if (!hasX) return b2 + 1 / Math.sqrt(a2);
  if (!hasZ) return b1 + 1 / Math.sqrt(a1);
  // Both axes: a1 (T - b1)^2 + a2 (T - b2)^2 = 1, the larger root, if it's upwind of both.
  const A = a1 + a2;
  const B = -2 * (a1 * b1 + a2 * b2);
  const C = a1 * b1 * b1 + a2 * b2 * b2 - 1;
  const disc = B * B - 4 * A * C;
  if (disc >= 0) {
    const v = (-B + Math.sqrt(disc)) / (2 * A);
    if (v >= Math.max(b1, b2)) return v;
  }
  return Math.min(b1 + 1 / Math.sqrt(a1), b2 + 1 / Math.sqrt(a2));
}

function compute(goal: Goal, f: Field): void {
  const t0 = performance.now();
  const n = nx * nz;
  const t = f.t;
  t.fill(Infinity);
  known.fill(0);
  hn = 0;
  const shape = world!.goal(goal);
  if ('northOf' in shape) {
    const kMax = Math.min(nz - 1, Math.floor((shape.northOf - minZ) / CELL - 0.5));
    for (let k = 0; k <= kMax; k++) {
      for (let i = 0; i < nx; i++) {
        const c = k * nx + i;
        if (blocked[c]) continue;
        t[c] = 0;
        hpush(0, c);
      }
    }
  } else {
    // A band of open cells round the goal starts from its exact distance to the goal's edge
    // (the keep itself is a building, so it's the edge they make for).
    const g = shape.box;
    eachCell(g, SEED_BAND, (c) => {
      if (blocked[c]) return;
      const i = c % nx;
      const k = (c - i) / nx;
      const dx = Math.max(0, Math.abs(minX + (i + 0.5) * CELL - g.x) - g.hw);
      const dz = Math.max(0, Math.abs(minZ + (k + 0.5) * CELL - g.z) - g.hd);
      const d = Math.hypot(dx, dz);
      if (d < t[c]) {
        t[c] = d;
        hpush(d, c);
      }
    });
  }
  while (hn > 0) {
    const c = hpop();
    if (known[c] || popped > t[c]) continue;
    known[c] = 1;
    const i = c % nx;
    for (let s = 0; s < 4; s++) {
      let j: number;
      if (s === 0) {
        if (i === 0) continue;
        j = c - 1;
      } else if (s === 1) {
        if (i === nx - 1) continue;
        j = c + 1;
      } else if (s === 2) {
        if (c < nx) continue;
        j = c - nx;
      } else {
        if (c + nx >= n) continue;
        j = c + nx;
      }
      if (known[j] || blocked[j]) continue;
      const v = solve(t, j);
      if (v < t[j]) {
        t[j] = v;
        hpush(v, j);
      }
    }
  }
  // The way downhill from every cell. A component that would walk into a building is dropped,
  // so a unit beside one slides along it instead of pressing into it.
  for (let c = 0; c < n; c++) {
    const tc = t[c];
    f.dx[c] = 0;
    f.dz[c] = 0;
    if (tc === Infinity) continue;
    const i = c % nx;
    const l = i > 0 ? t[c - 1] : Infinity;
    const r = i < nx - 1 ? t[c + 1] : Infinity;
    const u = c >= nx ? t[c - nx] : Infinity;
    const d = c + nx < n ? t[c + nx] : Infinity;
    const gx = l < Infinity && r < Infinity ? (r - l) / 2 : r < Infinity ? r - tc : l < Infinity ? tc - l : 0;
    const gz = u < Infinity && d < Infinity ? (d - u) / 2 : d < Infinity ? d - tc : u < Infinity ? tc - u : 0;
    let dx = -gx;
    let dz = -gz;
    if ((dx > 0 && r === Infinity) || (dx < 0 && l === Infinity)) dx = 0;
    if ((dz > 0 && d === Infinity) || (dz < 0 && u === Infinity)) dz = 0;
    if (Math.hypot(dx, dz) < 0.5) {
      // Flatter than open ground allows: a ridge, where going round either side of a building
      // costs the same and the two pulls cancel (straight into it). Head for the cheapest
      // neighbour: pick a side.
      const k = (c - i) / nx;
      let best = 0;
      for (let dk = -1; dk <= 1; dk++) {
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          const kk = k + dk;
          if ((!di && !dk) || ii < 0 || kk < 0 || ii >= nx || kk >= nz) continue;
          // Downhill per unit of distance (a diagonal step is longer).
          const per = (tc - t[kk * nx + ii]) / (di && dk ? Math.SQRT2 : 1);
          if (per > best) {
            best = per;
            dx = di;
            dz = dk;
          }
        }
      }
    }
    const L = Math.hypot(dx, dz);
    if (L > 1e-9) {
      f.dx[c] = dx / L;
      f.dz[c] = dz / L;
    }
  }
  f.version = version;
  stats.builds++;
  stats.ms += performance.now() - t0;
}

function field(goal: Goal): Field {
  if (gridVersion !== version) buildGrid();
  let f = fields.get(goal);
  const n = nx * nz;
  if (!f || f.t.length !== n) {
    f = { version: -1, t: new Float64Array(n), dx: new Float32Array(n), dz: new Float32Array(n) };
    fields.set(goal, f);
  }
  if (f.version !== version) compute(goal, f);
  return f;
}

const _d = { x: 0, z: 0 };

export const Nav = {
  bind(w: NavWorld): void {
    world = w;
    version++;
  },

  /** A building went up or came down: every field is out of date. */
  invalidate(): void {
    version++;
  },

  /**
   * Which way to walk from (x, z) toward the goal, as a unit vector (shared: copy it), or null
   * where the field has nothing to say (off the map, or boxed in).
   */
  dir(x: number, z: number, goal: Goal): { x: number; z: number } | null {
    if (!world) return null;
    const f = field(goal);
    const u = (x - minX) / CELL - 0.5;
    const v = (z - minZ) / CELL - 0.5;
    const i0 = Math.floor(u);
    const k0 = Math.floor(v);
    const fu = u - i0;
    const fv = v - k0;
    let sx = 0;
    let sz = 0;
    for (let dk = 0; dk < 2; dk++) {
      const k = k0 + dk;
      if (k < 0 || k >= nz) continue;
      for (let di = 0; di < 2; di++) {
        const i = i0 + di;
        if (i < 0 || i >= nx) continue;
        const c = k * nx + i;
        const w = (di ? fu : 1 - fu) * (dk ? fv : 1 - fv);
        sx += f.dx[c] * w;
        sz += f.dz[c] * w;
      }
    }
    const L = Math.hypot(sx, sz);
    if (L < 1e-6) return null;
    _d.x = sx / L;
    _d.z = sz / L;
    return _d;
  },

  /** Debug: fields built so far and the time they took. */
  stats(): { builds: number; ms: number } {
    return { builds: stats.builds, ms: Math.round(stats.ms * 10) / 10 };
  },
};
