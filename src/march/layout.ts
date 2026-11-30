/**
 * The March North's ground: Classic's valley, then the Warlord's fortress at its north edge, then
 * the raider lands beyond it. Taking the fortress moves the front 70 units north.
 *
 *   z  39 … -20   the village, behind the first wall line (Classic's)
 *   z -20 … -64   the first field; waves form up at -62, in front of the fortress
 *   z -64 … -80   the Warlord's fortress (raised after wave 10), a stockade either side
 *   z -80 … -90   behind the second wall line, once the fortress is yours
 *   z -90 …-130   the raider lands: a gold outpost in the north-east, 10 out from the second
 *                 line (in reach of its towers); waves form up at -126
 */
import { CFG } from '../config';
import type { Layout, PostDef, WallSlot } from '../layout';

const M = CFG.map;

export const MARCH = {
  front1: M.wallZ,
  front2: -90,
  spawn1: M.spawnZ,
  spawn2: -126,
  /** The far edge of the whole map (the first field ends at Classic's edge, -64). */
  north: -130,
  /** The fortress box: south wall (with the gate), north wall, sides. */
  fort: { s: -64, n: -80, w: -13, e: 13, gate: 2.5 },
  /** Watchtowers either side of the gate. */
  towers: [
    { x: -5.4, z: -64 },
    { x: 5.4, z: -64 },
  ],
  hall: { x: 0, z: -74, hw: 3.6, hd: 2.6 },
  /** The Warlord's banner in the courtyard (claim it here), and the trading post beside it. */
  claim: { x: 0, z: -68.2 },
  trade: { x: -6.4, z: -68.6 },
  /** Where the garrison of the fortress waits, in front of the gate. */
  guardPosts: [
    { x: -3.6, z: -60.4 },
    { x: 3.6, z: -60.4 },
    { x: -8.8, z: -61.2 },
    { x: 8.8, z: -61.2 },
    { x: 0, z: -58.6 },
  ],
  /** The siege workshop's pad (behind the wall's middle) and where its ram is wheeled out. */
  ramPad: { x: 0, z: -17.6 },
  ramOut: { x: 0, z: -23.6 },
  /** The hero comes back here once the fortress is his. */
  respawn: { x: 0, z: -65.6 },
  /** The outpost: a pen of walls round a gold vein in the north-east, open toward home (and to the
   * east, where a lane by the map's edge lets big enemies by). */
  outpost: { x: 15, z: -104.5, tower: { x: 15.5, z: -104.6 } },
  /** Wall slots: the first line, the second line, the outpost. */
  firstWalls: 0,
  secondWalls: M.segCount,
  outpostWalls: M.segCount * 2,
};

const segCenter = (i: number): number => M.segStart + M.segWidth * (i + 0.5);
const line = (z: number): WallSlot[] =>
  Array.from({ length: M.segCount }, (_, i) => ({ x: segCenter(i), z, alongX: true, half: M.segWidth / 2, inside: 1 as const }));
/** A post at x on the wall line whose first slot is `from`. */
const postOn = (from: number) => (x: number): PostDef => {
  const i = Math.max(0, Math.min(M.segCount - 1, Math.floor((x - M.segStart) / M.segWidth)));
  return { wall: from + i, along: x - segCenter(i) };
};
const SOLDIERS = [-3, 3, -9, 9, -15, 15, -21, 21, -27, 27, -6, 6];
const RANGERS = [-3, 3, -8, 8, -14, 14];

export interface MarchLayout extends Layout {
  /** Move the front to the second wall line (the fortress has been taken). */
  advance(): void;
  /** Which line is the front: 1 or 2. */
  front: number;
}

export function marchLayout(): MarchLayout {
  // The whole map, for the flow fields; the hero is kept to the first field (minZ) until the front moves.
  M.minZ = MARCH.north;
  const lay: MarchLayout = {
    walls: [
      ...line(MARCH.front1),
      ...line(MARCH.front2),
      // The outpost: two walls across its north side and one down its west side.
      { x: 10, z: -110, alongX: true, half: 5, inside: 1, outwork: true },
      { x: 20, z: -110, alongX: true, half: 5, inside: 1, outwork: true },
      { x: 5, z: -105, alongX: false, half: 5, inside: 1, outwork: true },
    ],
    depth: (_x, z) => z - lay.frontZ,
    frontZ: MARCH.front1,
    approach: MARCH.front1 - MARCH.spawn1,
    minZ: -64,
    soldierPosts: SOLDIERS.map(postOn(MARCH.firstWalls)),
    rangerPosts: RANGERS.map(postOn(MARCH.firstWalls)),
    park: { x: 0, z: MARCH.front1 + 1.4 },
    // Balanced for enemies that find the way round buildings from the start.
    fieldPaths: true,
    front: 1,
    advance(): void {
      lay.front = 2;
      lay.frontZ = MARCH.front2;
      lay.approach = MARCH.front2 - MARCH.spawn2;
      lay.minZ = MARCH.north;
      lay.soldierPosts = SOLDIERS.map(postOn(MARCH.secondWalls));
      lay.rangerPosts = RANGERS.map(postOn(MARCH.secondWalls));
      lay.park = { x: 0, z: MARCH.front2 + 1.4 };
      M.spawnZ = MARCH.spawn2;
    },
  };
  return lay;
}
