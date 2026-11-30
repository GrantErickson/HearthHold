/**
 * The March North's ground: Classic's valley, then one land after another to the north, each
 * ending in a fortress. Take it, and the front moves up to a new wall line behind it.
 *
 *   z  39 … -20   the village, behind the first wall line (Classic's)
 *   then, for each land r = 1, 2, …, REGION deep:
 *     44          the field the enemy crosses; waves form up at its far end
 *     20          the fortress (one hold, or two side by side where the road forks)
 *     10          the yard behind the next wall line
 *
 * The lands are laid out as they open (region.ts), so the map is as long as the march has gone.
 */
import { CFG } from '../config';
import type { Layout, PostDef, WallSlot } from '../layout';

const M = CFG.map;

/** From one front line to the next. */
export const REGION = 74;
export const FIELD = 44;
export const FORT_DEPTH = 20;
/** The wall line of front k (0: the valley's). */
export const lineZ = (k: number): number => M.wallZ - REGION * k;
/** The south (gate) wall of land r's fortress, and its north wall (r ≥ 1). */
export const fortS = (r: number): number => lineZ(r - 1) - FIELD;
export const fortN = (r: number): number => fortS(r) - FORT_DEPTH;
/** Where waves form up while the front is line k: just short of the next fortress. */
export const spawnAt = (k: number): number => fortS(k + 1) + 3.5;
/** The ground laid out at boot reaches this far north (the valley and the first land). */
export const BASE_NORTH = lineZ(1) - 1;

/** One hold of a fortress: the whole width, or one of two where the road forks. */
export interface Hold {
  /** 'r3' (one hold) or 'r3w' / 'r3e'. */
  id: string;
  region: number;
  /** -1 west, 1 east, 0 the only one. */
  side: -1 | 0 | 1;
  cx: number;
  /** Half its width. */
  hw: number;
  s: number;
  n: number;
}

export function holdsOf(r: number, fork: boolean): Hold[] {
  const s = fortS(r);
  const n = fortN(r);
  if (!fork) return [{ id: `r${r}`, region: r, side: 0, cx: 0, hw: 13, s, n }];
  return [
    { id: `r${r}w`, region: r, side: -1, cx: -16, hw: 11, s, n },
    { id: `r${r}e`, region: r, side: 1, cx: 16, hw: 11, s, n },
  ];
}

/** A point in a hold: `dx` across from its middle (laid out for the full-width one, squeezed to fit), `dz` in from the gate. */
export const holdAt = (h: Hold, dx: number, dz: number): { x: number; z: number } => ({ x: h.cx + (dx * h.hw) / 13, z: h.s - dz });

/** Where things stand in a hold (dx, dz from the gate). */
export const SPOT = {
  towers: [-5.4, 5.4],
  claim: [0, 4.2],
  trade: [-6.4, 4.6],
  hall: [0, 11.5],
  hallSize: { hw: 3.6, hd: 2.6 },
  // The forward base, once it's yours: pads, and the building each puts up behind it.
  camp: [-10.4, 3.0],
  campAt: [-10.4, 6.4],
  barracks: [10.4, 3.0],
  barracksAt: [10.4, 6.5],
  road: [6.4, 4.6],
  hiring: [-10.4, 9.6],
  hiringAt: [-10.4, 13.2],
  workshop: [10.4, 9.6],
  workshopAt: [10.4, 13.2],
  wagonAt: [-3.2, 1.6],
  cannons: [-6.6, 6.6],
  cannonZ: 17.6,
  cannonPadZ: 14.4,
  tents: [[-10.6, 16.6, 0.4], [10.6, 16.8, -0.3]],
  fires: [[-3.2, 17.2], [3.2, 17.4]],
} as const;

const segCenter = (i: number): number => M.segStart + M.segWidth * (i + 0.5);
/** The six stretches of a wall line across the map. */
export const lineWalls = (k: number): WallSlot[] =>
  Array.from({ length: M.segCount }, (_, i) => ({ x: segCenter(i), z: lineZ(k), alongX: true, half: M.segWidth / 2, inside: 1 as const }));

/** An outpost out on land r's field, 14 in front of the line before it: walls across its north and down its inner side. */
export function outpostWalls(r: number, side: -1 | 1): WallSlot[] {
  const z = lineZ(r - 1);
  return [
    { x: side * 10, z: z - 20, alongX: true, half: 5, inside: 1, outwork: true },
    { x: side * 20, z: z - 20, alongX: true, half: 5, inside: 1, outwork: true },
    { x: side * 5, z: z - 15, alongX: false, half: 5, inside: side, outwork: true },
  ];
}
export const outpostAt = (r: number, side: -1 | 1): { x: number; z: number } => ({ x: side * 15, z: lineZ(r - 1) - 14.5 });
/** A village out on land r's field, on the other side from the outpost. */
export const villageAt = (r: number, side: -1 | 1): { x: number; z: number } => ({ x: side * 18, z: lineZ(r - 1) - 27 });

const SOLDIERS = [-3, 3, -9, 9, -15, 15, -21, 21, -27, 27, -6, 6];
const RANGERS = [-3, 3, -8, 8, -14, 14];

export interface MarchLayout extends Layout {
  /** Which wall line is the front. */
  front: number;
  /** The first wall slot of each line. */
  lineFirst: number[];
  /** Move the front to line k: posts, the danger meter, where waves form up, what the flow fields cover. */
  setFront(k: number): void;
}

export function marchLayout(): MarchLayout {
  M.minZ = BASE_NORTH;
  M.spawnZ = spawnAt(0);
  /** A post at x on line k. */
  const postOn = (k: number) => (x: number): PostDef => {
    const i = Math.max(0, Math.min(M.segCount - 1, Math.floor((x - M.segStart) / M.segWidth)));
    return { wall: lay.lineFirst[k] + i, along: x - segCenter(i) };
  };
  const lay: MarchLayout = {
    walls: lineWalls(0),
    lineFirst: [0],
    depth: (_x, z) => z - lay.frontZ,
    frontZ: lineZ(0),
    approach: lineZ(0) - spawnAt(0),
    minZ: fortS(1),
    soldierPosts: SOLDIERS.map((x) => ({ wall: Math.floor((x - M.segStart) / M.segWidth), along: x - segCenter(Math.floor((x - M.segStart) / M.segWidth)) })),
    rangerPosts: RANGERS.map((x) => ({ wall: Math.floor((x - M.segStart) / M.segWidth), along: x - segCenter(Math.floor((x - M.segStart) / M.segWidth)) })),
    park: { x: 0, z: lineZ(0) + 1.4 },
    // Balanced for enemies that find the way round buildings from the start.
    fieldPaths: true,
    navBox: { minZ: fortN(1) - 4, maxZ: M.maxZ },
    front: 0,
    setFront(k: number): void {
      lay.front = k;
      lay.frontZ = lineZ(k);
      lay.approach = lineZ(k) - spawnAt(k);
      lay.soldierPosts = SOLDIERS.map(postOn(k));
      lay.rangerPosts = RANGERS.map(postOn(k));
      lay.park = { x: 0, z: lineZ(k) + 1.4 };
      // The fields cover the fortress ahead back to the line behind this one (the keep's ground on the first).
      lay.navBox = { minZ: fortN(k + 1) - 4, maxZ: k === 0 ? M.maxZ : lineZ(k - 1) + 12 };
      M.spawnZ = spawnAt(k);
    },
  };
  return lay;
}
