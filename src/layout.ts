/**
 * Where walls stand and where the garrison waits: the shape of the defences.
 *
 * Walls are slots anywhere on the map, running along x or along z, each knowing which side
 * is home. Everything that used to assume "the wall line at z = -20" asks the layout instead,
 * so a map can have several lines of walls, or a ring round an outpost.
 *
 * Classic is the one line of six segments. For testing, `?walls=outer` adds a second line
 * out on the field (defence in depth), `?walls=ring` a pen of walls running both ways, and
 * `?paths=field` has enemies follow flow fields. The March North (src/march/layout.ts) has two
 * lines and an outpost, and moves its front when the Warlord's fortress falls.
 */
import { CFG } from './config';
import { isMarch } from './mode';
import { marchLayout } from './march/layout';

/** A place a wall can stand. */
export interface WallSlot {
  /** Centre. */
  x: number;
  z: number;
  /** Runs along x (true), or along z. */
  alongX: boolean;
  /** Half its length. */
  half: number;
  /** +1: home is toward +z (a wall along x) or +x (a wall along z); -1: the other way. */
  inside: 1 | -1;
  /**
   * Stands on its own out on the field (the March's outpost): enemies on their way past walk
   * round it instead of battering through. Rams and sappers still go for it, and anyone who
   * comes close fights what's there.
   */
  outwork?: boolean;
}

/** A garrison post by a wall: `along` it from the wall's centre. */
export interface PostDef {
  wall: number;
  along: number;
}

export interface Layout {
  walls: WallSlot[];
  /** How far a point is inside the defended ground; negative out on the field. */
  depth(x: number, z: number): number;
  /** The front line, for allies' patrols. */
  frontZ: number;
  /** From the spawn line to the front (the danger meter). */
  approach: number;
  soldierPosts: PostDef[];
  rangerPosts: PostDef[];
  /** Where the autotest bot waits when nothing needs it. */
  park: { x: number; z: number };
  /** How far north the hero may go. */
  minZ: number;
  /**
   * With no wall in the way, enemies follow flow fields round the buildings (nav.ts). Off,
   * they walk straight at their target and slide round what they bump into: Classic's village
   * was balanced that way, and enemies that find the clean way round everything make its late
   * waves far deadlier (wave 95 with the hero standing by: eight of ten lost, against two of eleven).
   */
  fieldPaths: boolean;
  /** The stretch of map the flow fields cover (the March North's moves with its front); the whole map if not set. */
  navBox?: { minZ: number; maxZ: number };
}

/** A point by a wall: `along` it from the centre, `inward` toward home (negative: out in front). */
export function wallPoint(w: WallSlot, along: number, inward: number): { x: number; z: number } {
  return w.alongX ? { x: w.x + along, z: w.z + inward * w.inside } : { x: w.x + inward * w.inside, z: w.z + along };
}

/** Half extents of the box a wall fills. */
export function wallSize(w: WallSlot): { hw: number; hd: number } {
  const t = CFG.map.wallHalf;
  return w.alongX ? { hw: w.half, hd: t } : { hw: t, hd: w.half };
}

/** The facing (as units use it: atan2(dx, dz)) that looks out over a wall at the enemy. */
export function outFacing(w: WallSlot): number {
  return w.alongX ? Math.atan2(0, -w.inside) : Math.atan2(-w.inside, 0);
}

const M = CFG.map;
const W = M.wallZ;
const segCenter = (i: number): number => M.segStart + M.segWidth * (i + 0.5);
const line = (z: number): WallSlot[] =>
  Array.from({ length: M.segCount }, (_, i) => ({ x: segCenter(i), z, alongX: true, half: M.segWidth / 2, inside: 1 as const }));
/** A Classic post at x on the wall line. */
const post = (x: number): PostDef => {
  const i = Math.max(0, Math.min(M.segCount - 1, Math.floor((x - M.segStart) / M.segWidth)));
  return { wall: i, along: x - segCenter(i) };
};

function classic(): Layout {
  return {
    walls: line(W),
    depth: (_x, z) => z - W,
    frontZ: W,
    approach: W - M.spawnZ,
    soldierPosts: [-3, 3, -9, 9, -15, 15, -21, 21, -27, 27, -6, 6].map(post),
    rangerPosts: [-3, 3, -8, 8, -14, 14].map(post),
    park: { x: 0, z: W + 1.4 },
    minZ: M.minZ,
    fieldPaths: false,
  };
}

/** Classic with a second line of walls out on the field (z -33), in front of the traps. */
function outer(): Layout {
  const L = classic();
  L.walls.push(...line(W - 13));
  return L;
}

/**
 * Classic with a pen of three walls out on the north-east field, open toward the keep: its
 * sides run along z, so enemies batter and climb walls both ways round.
 */
function ring(): Layout {
  const L = classic();
  L.walls.push(
    { x: 18, z: -48, alongX: true, half: 5, inside: 1 },
    { x: 13, z: -44, alongX: false, half: 4, inside: 1 },
    { x: 23, z: -44, alongX: false, half: 4, inside: -1 },
  );
  return L;
}

const params = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search);
const shape = params.get('walls');

/** The defences of the game being played (the March North's change as its front moves). */
export const L: Layout = isMarch ? marchLayout() : shape === 'outer' ? outer() : shape === 'ring' ? ring() : classic();
// Testing: Classic with enemies finding their way by flow fields.
if (params.get('paths') === 'field') L.fieldPaths = true;

/** Slots past the Classic six (a test layout's extra walls; the March defines its own pads for them). */
export const EXTRA_WALLS_FROM = isMarch ? L.walls.length : M.segCount;
