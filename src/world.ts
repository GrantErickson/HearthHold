import * as THREE from 'three';
import { scene } from './engine';
import { CFG } from './config';
import { mulberry32 } from './util';
import {
  treeGeo, stumpGeo, rockGeo, pebbleGeo, goldGeo, crystalGeo, crystalStubGeo, makeMesh, mountainGeo, bushGeo, tentGeo, fireGeo,
  mineGeo, quarrySignGeo, caveGeo, grassGeo, torchGeo, lampGeo, TREE_VARIANTS, Mat, groundMaterial, ensureEmit,
} from './models';
import type { ResType } from './state';
import { burst, pop } from './fx';
import { Env, type PLight } from './env';
import { easeOutBack } from './util';
import { isMarch } from './mode';
import { BASE_NORTH, fortN, fortS, lineZ } from './march/layout';

export interface Rect {
  x: number;
  z: number;
  hw: number;
  hd: number;
}

export interface ResNode {
  type: ResType;
  x: number;
  z: number;
  /** Radius used for harvest reach. */
  r: number;
  units: number;
  state: 'grown' | 'regrow' | 'hidden';
  timer: number;
  group: THREE.Group;
  full: THREE.Mesh;
  stump: THREE.Mesh;
  baseScale: number;
  grow: number;
  shake: number;
  reservedBy: object | null;
  /** Out beyond the walls (the March North's raider lands): the hero's to gather, not the workers'. */
  far?: boolean;
}

export const nodes: ResNode[] = [];
/** A phone or tablet: lighter land tiles. */
export let lowSpecMap = false;
const reserved: Rect[] = [];
const rng = mulberry32(1337);

const WZ = CFG.map.wallZ;
export const MINE_POS = { x: 27, z: 13.2 };
export const QUARRY_SIGN_POS = { x: 17.2, z: 9.8 };
export const CAVE_POS = { x: 23, z: 30.4 };

/** Playable-area zones (used for painting, grass and chest placement). */
export const ZONES = {
  forest: { x0: -29, x1: -15.5, z0: -17, z1: 38.5 },
  quarry: { x0: 18, x1: 28.5, z0: -6, z1: 9.5 },
  gold: { x0: 18.5, x1: 28.5, z0: 16, z1: 28.5 },
  crystal: { x0: 16.5, x1: 28.5, z0: 32.5, z1: 38.5 },
};

type Pt = [number, number];
const ROADS: { pts: Pt[]; w: number }[] = [
  { pts: [[0, -70], [0, -26], [0, -3]], w: 3.4 },
  // The March North: on from behind the fortress into the raider lands.
  ...(isMarch ? [{ pts: [[0, fortN(1) + 2], [0, BASE_NORTH]] as Pt[], w: 3.0 }] : []),
  { pts: [[-3, 1], [-9, 2.6], [-16, 3.5]], w: 2.4 },
  { pts: [[3, 1], [9, 2.6], [18, 3]], w: 2.4 },
  { pts: [[-4, 6], [-11, 17.5]], w: 2 },
  { pts: [[4, 6], [11, 17.5], [18, 15]], w: 2 },
  { pts: [[0, 16.5], [0, 23]], w: 2 },
  { pts: [[11, 17.5], [14.5, 27], [18, 32]], w: 1.8 },
];

function distSeg(px: number, pz: number, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(px - (a[0] + dx * t), pz - (a[1] + dz * t));
}
function nearRoad(x: number, z: number, margin: number): boolean {
  for (const r of ROADS) for (let i = 1; i < r.pts.length; i++) if (distSeg(x, z, r.pts[i - 1], r.pts[i]) < r.w / 2 + margin) return true;
  return false;
}
const inZone = (x: number, z: number, zn: { x0: number; x1: number; z0: number; z1: number }, m = 0) =>
  x > zn.x0 - m && x < zn.x1 + m && z > zn.z0 - m && z < zn.z1 + m;

// Ground texture covers x −80…80, and z −95…65 (centred on z = −15). The March North lays each land
// further north on a tile of its own as it opens (land()).
const GW = 160;
const GD = 160;
const GZ = -15;
/** The far north edge of the map laid out at boot (Classic's field, or the March North's first land). */
const north = (): number => CFG.map.minZ;

function paintGround(px: number): THREE.CanvasTexture {
  const PX = px;
  const PZ = Math.round((px * GD) / GW);
  const S = PX / GW;
  const c2 = (x: number, z: number): [number, number] => [((x + GW / 2) / GW) * PX, ((z - (GZ - GD / 2)) / GD) * PZ];
  const cv = document.createElement('canvas');
  cv.width = PX;
  cv.height = PZ;
  const g = cv.getContext('2d')!;
  const r = mulberry32(7);
  g.fillStyle = '#5c973c';
  g.fillRect(0, 0, PX, PZ);
  const N = north();
  /** Blots per area, as many as Classic's map had. */
  const more = (Math.abs(41 - (N - 2)) / 107);

  const blot = (x0: number, z0: number, x1: number, z1: number, n: number, colors: string[], rmin: number, rmax: number) => {
    for (let i = 0; i < n; i++) {
      const [qx, qz] = c2(x0 + r() * (x1 - x0), z0 + r() * (z1 - z0));
      g.fillStyle = colors[Math.floor(r() * colors.length)];
      g.beginPath();
      g.ellipse(qx, qz, (rmin + r() * (rmax - rmin)) * S, (rmin + r() * (rmax - rmin)) * S * 0.8, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
  };
  const rect = (x0: number, z0: number, x1: number, z1: number, col: string) => {
    const [ax, az] = c2(x0, z0);
    const [bx, bz] = c2(x1, z1);
    g.fillStyle = col;
    g.fillRect(ax, az, bx - ax, bz - az);
  };

  // Darker outer grass with patches
  blot(-80, GZ - GD / 2, 80, GZ + GD / 2, Math.round((500 * GD) / 160), ['rgba(80,140,52,0.5)', 'rgba(70,128,46,0.5)', 'rgba(96,152,60,0.45)'], 2, 6);
  // playable area
  rect(-31, N - 2, 31, 41, '#78bd4c');
  blot(-31, N - 2, 31, 41, Math.round(380 * more), ['rgba(140,205,90,0.35)', 'rgba(100,170,60,0.35)', 'rgba(120,190,70,0.4)'], 1.5, 4);
  // north field: drier grass
  rect(-31, N - 2, 31, WZ, 'rgba(190,190,90,0.22)');
  blot(-31, N - 2, 31, WZ - 1, Math.round((140 * (WZ - (N - 2))) / (WZ + 66)), ['rgba(200,190,100,0.3)', 'rgba(150,170,80,0.3)', 'rgba(170,150,90,0.25)'], 1.5, 3.5);
  // trodden yard between the wall and the towers
  blot(-30, WZ + 0.5, 30, WZ + 9, 120, ['rgba(150,128,86,0.28)', 'rgba(130,112,76,0.25)'], 1, 2.5);
  if (isMarch) {
    // The Warlord's ground beyond his fortress: dustier, trampled.
    const s = fortS(1);
    const n = fortN(1);
    const L1 = lineZ(1);
    rect(-31, N - 2, 31, s, 'rgba(150,118,72,0.16)');
    blot(-31, N - 2, 31, s, 90, ['rgba(160,128,80,0.3)', 'rgba(120,100,64,0.28)', 'rgba(170,150,96,0.25)'], 1.5, 3.8);
    // The fortress courtyard, beaten bare, and the yard behind the second wall line.
    rect(-13, n, 13, s, 'rgba(130,100,62,0.4)');
    blot(-13, n, 13, s, 70, ['rgba(110,84,52,0.35)', 'rgba(150,120,80,0.3)'], 0.8, 2.2);
    blot(-30, L1 + 0.5, 30, L1 + 9, 120, ['rgba(150,128,86,0.28)', 'rgba(130,112,76,0.25)'], 1, 2.5);
    rect(-30, L1 - 1, 30, L1 + 1, 'rgba(120,95,60,0.45)');
  }
  // forest floor
  const f = ZONES.forest;
  blot(f.x0 - 1, f.z0, f.x1 + 0.5, f.z1 + 1, 170, ['rgba(60,120,45,0.55)', 'rgba(70,135,50,0.5)', 'rgba(85,120,50,0.45)'], 1.5, 3.5);
  // quarry gravel
  const q = ZONES.quarry;
  blot(q.x0 - 1, q.z0 - 1, q.x1 + 1.5, q.z1 + 1, 170, ['rgba(176,164,138,0.55)', 'rgba(150,138,112,0.5)', 'rgba(192,182,160,0.5)'], 0.4, 1.3);
  // gold field
  const gd = ZONES.gold;
  blot(gd.x0 - 1, gd.z0 - 1.5, gd.x1 + 1.5, gd.z1 + 1, 150, ['rgba(168,138,96,0.5)', 'rgba(140,118,86,0.45)', 'rgba(182,152,100,0.45)'], 0.4, 1.3);
  // crystal field
  const cr = ZONES.crystal;
  blot(cr.x0 - 1, cr.z0 - 2, cr.x1 + 1.5, cr.z1 + 1, 150, ['rgba(110,104,130,0.55)', 'rgba(90,88,116,0.5)', 'rgba(130,120,150,0.45)'], 0.4, 1.3);

  // roads
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const rd of ROADS) {
    for (const [col, extra] of [['#a88b5c', 0.7], ['#c9a874', 0]] as const) {
      g.strokeStyle = col;
      g.lineWidth = (rd.w + extra) * S;
      g.beginPath();
      rd.pts.forEach(([x, z], i) => {
        const [qx, qz] = c2(x, z);
        if (i) g.lineTo(qx, qz);
        else g.moveTo(qx, qz);
      });
      g.stroke();
    }
  }
  // cobbles on the main road
  for (let i = 0; i < 260; i++) {
    const z = -66 + r() * 63;
    const [qx, qz] = c2((r() - 0.5) * 2.8, z);
    g.fillStyle = r() < 0.5 ? 'rgba(150,120,80,0.35)' : 'rgba(220,196,150,0.3)';
    g.fillRect(qx, qz, (0.25 + r() * 0.3) * S, (0.2 + r() * 0.2) * S);
  }
  // plaza
  for (const [col, extra] of [['#a88b5c', 0.5], ['#d2b48a', 0]] as const) {
    g.fillStyle = col;
    const [qx, qz] = c2(0, 1.8);
    g.beginPath();
    g.ellipse(qx, qz, (8.5 + extra) * S, (5.8 + extra) * S, 0, 0, Math.PI * 2);
    g.fill();
  }
  // plaza flagstones
  for (let i = 0; i < 120; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r());
    const [qx, qz] = c2(Math.cos(a) * 7.8 * d, 1.8 + Math.sin(a) * 5.2 * d);
    g.fillStyle = r() < 0.5 ? 'rgba(180,150,110,0.35)' : 'rgba(236,214,172,0.35)';
    g.fillRect(qx, qz, (0.5 + r() * 0.5) * S, (0.4 + r() * 0.3) * S);
  }
  // wall foundation strip
  rect(-30, WZ - 1, 30, WZ + 1, 'rgba(120,95,60,0.45)');
  if (isMarch) {
    for (let i = 0; i < 40; i++) {
      const z = BASE_NORTH + r() * (fortN(1) + 2 - BASE_NORTH);
      const [qx, qz] = c2((r() - 0.5) * 2.4, z);
      g.fillStyle = r() < 0.5 ? 'rgba(150,120,80,0.3)' : 'rgba(220,196,150,0.25)';
      g.fillRect(qx, qz, (0.25 + r() * 0.3) * S, (0.2 + r() * 0.2) * S);
    }
  }

  // fine grain
  const grain = Math.round(14000 * (PX / 1024) ** 2 * (GD / GW));
  for (let i = 0; i < grain; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
    g.fillRect(r() * PX, r() * PZ, 1.5 + r() * 2.5, 1.5 + r() * 2.5);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function isFree(x: number, z: number, margin: number): boolean {
  for (const q of reserved) if (Math.abs(x - q.x) < q.hw + margin && Math.abs(z - q.z) < q.hd + margin) return false;
  return true;
}

function scatter(x0: number, x1: number, z0: number, z1: number, spacing: number, max: number, margin: number, tries = 1500): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < tries && pts.length < max; i++) {
    const x = x0 + rng() * (x1 - x0);
    const z = z0 + rng() * (z1 - z0);
    if (!isFree(x, z, margin)) continue;
    if (pts.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < spacing * spacing)) continue;
    pts.push([x, z]);
  }
  return pts;
}

function addNode(type: ResType, x: number, z: number, variant: number, active: boolean, rand: () => number = rng): ResNode {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = rand() * Math.PI * 2;
  const geo = type === 'wood' ? treeGeo(variant) : type === 'stone' ? rockGeo(variant) : type === 'gold' ? goldGeo(variant) : crystalGeo(variant);
  const full = makeMesh(geo, true, true, type === 'wood' ? Mat.foliage : Mat.vc);
  const stump = makeMesh(type === 'wood' ? stumpGeo() : type === 'crystal' ? crystalStubGeo() : pebbleGeo(), false);
  stump.visible = false;
  const baseScale = type === 'wood' ? 0.9 + rand() * 0.3 : 0.85 + rand() * 0.25;
  full.scale.setScalar(baseScale);
  group.add(full, stump);
  group.visible = active;
  scene.add(group);
  const n: ResNode = {
    type, x, z, r: type === 'wood' ? 0.45 : 0.95 * baseScale, units: CFG.res[type].units,
    state: active ? 'grown' : 'hidden', timer: 0, group, full, stump, baseScale, grow: active ? 1 : 0, shake: 0, reservedBy: null,
  };
  nodes.push(n);
  return n;
}

function addInstanced(geo: THREE.BufferGeometry, pts: Pt[], scaleMin: number, scaleMax: number, cast: boolean, mat: THREE.Material = Mat.foliage, rand: () => number = rng): THREE.InstancedMesh | null {
  if (!pts.length) return null;
  const im = new THREE.InstancedMesh(geo, mat, pts.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  pts.forEach(([x, z], i) => {
    const k = scaleMin + rand() * (scaleMax - scaleMin);
    q.setFromAxisAngle(up, rand() * Math.PI * 2);
    m.compose(p.set(x, 0, z), q, s.set(k, k, k));
    im.setMatrixAt(i, m);
  });
  im.castShadow = cast;
  im.receiveShadow = true;
  scene.add(im);
  return im;
}

// ───────────────────────────── The March North's lands ─────────────────────────────

/** One land of the March North, laid out on a ground tile of its own when it opens. */
export interface LandSpec {
  /** South and north edges of the tile (z0 > z1). */
  z0: number;
  z1: number;
  seed: number;
  /** A wash over the ground (whose land it is), or null. */
  tint: string | null;
  /** Bare earth (fortress courtyards). */
  bare: Rect[];
  /** A wall line's foundation and the trodden yard behind it. */
  line: number | null;
  /** Gravel round ore veins. */
  gravel: Rect[];
  /** Roads, as polylines. */
  roads: Pt[][];
  /** Kept clear of bushes, grass and trees. */
  clear: Rect[];
  /** Harvestable trees and ore, out beyond the walls (the hero's, and forward workers'). */
  groves: { x0: number; x1: number; z0: number; z1: number; n: number }[];
  veins: { type: ResType; x0: number; x1: number; z0: number; z1: number; n: number }[];
  /** The edge of the known world: forest and mountains across the north end. */
  horizon: boolean;
}

/** Lay a land out. Returns a handle to take it away again (the horizon, when the next land opens). */
export function land(spec: LandSpec): { dispose(): void } {
  const r = mulberry32(spec.seed);
  const objs: THREE.Object3D[] = [];
  const add = <T extends THREE.Object3D | null>(o: T): T => {
    if (o) objs.push(o);
    return o;
  };
  const low = lowSpecMap;
  const depth = spec.z0 - spec.z1;
  const zc = (spec.z0 + spec.z1) / 2;
  const free = (x: number, z: number, m: number) => !spec.clear.some((q) => Math.abs(x - q.x) < q.hw + m && Math.abs(z - q.z) < q.hd + m);
  const roadNear = (x: number, z: number, m: number) => spec.roads.some((pts) => pts.some((a, i) => i > 0 && distSeg(x, z, pts[i - 1], a) < 1.6 + m));

  // The ground (north at the top of the canvas, as the valley's is).
  const PX = low ? 640 : 1280;
  const PZ = Math.round((PX * depth) / GW);
  const S = PX / GW;
  const c2 = (x: number, z: number): [number, number] => [((x + GW / 2) / GW) * PX, ((z - spec.z1) / depth) * PZ];
  const cv = document.createElement('canvas');
  cv.width = PX;
  cv.height = PZ;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#5c973c';
  g.fillRect(0, 0, PX, PZ);
  const blot = (x0: number, z0: number, x1: number, z1: number, n: number, colors: string[], rmin: number, rmax: number) => {
    for (let i = 0; i < n; i++) {
      const [qx, qz] = c2(x0 + r() * (x1 - x0), z0 + r() * (z1 - z0));
      g.fillStyle = colors[Math.floor(r() * colors.length)];
      g.beginPath();
      g.ellipse(qx, qz, (rmin + r() * (rmax - rmin)) * S, (rmin + r() * (rmax - rmin)) * S * 0.8, r() * 3, 0, Math.PI * 2);
      g.fill();
    }
  };
  const rect = (x0: number, z0: number, x1: number, z1: number, col: string) => {
    const [ax, az] = c2(x0, Math.min(z0, z1));
    const [bx, bz] = c2(x1, Math.max(z0, z1));
    g.fillStyle = col;
    g.fillRect(ax, az, bx - ax, bz - az);
  };
  const per = depth / 160;
  blot(-80, spec.z1, 80, spec.z0, Math.round(500 * per), ['rgba(80,140,52,0.5)', 'rgba(70,128,46,0.5)', 'rgba(96,152,60,0.45)'], 2, 6);
  rect(-31, spec.z1, 31, spec.z0, '#78bd4c');
  rect(-31, spec.z1, 31, spec.z0, 'rgba(190,190,90,0.22)');
  blot(-31, spec.z1, 31, spec.z0, Math.round(300 * per), ['rgba(200,190,100,0.3)', 'rgba(150,170,80,0.3)', 'rgba(170,150,90,0.25)'], 1.5, 3.5);
  if (spec.tint) {
    rect(-80, spec.z1, 80, spec.z0, spec.tint);
    blot(-31, spec.z1, 31, spec.z0, Math.round(160 * per), [spec.tint], 1.5, 4);
  }
  for (const b of spec.bare) {
    rect(b.x - b.hw, b.z - b.hd, b.x + b.hw, b.z + b.hd, 'rgba(130,100,62,0.4)');
    blot(b.x - b.hw, b.z - b.hd, b.x + b.hw, b.z + b.hd, 50, ['rgba(110,84,52,0.35)', 'rgba(150,120,80,0.3)'], 0.8, 2.2);
  }
  if (spec.line !== null) {
    blot(-30, spec.line + 0.5, 30, spec.line + 9, 120, ['rgba(150,128,86,0.28)', 'rgba(130,112,76,0.25)'], 1, 2.5);
    rect(-30, spec.line - 1, 30, spec.line + 1, 'rgba(120,95,60,0.45)');
  }
  for (const v of spec.gravel) blot(v.x - v.hw, v.z - v.hd, v.x + v.hw, v.z + v.hd, 110, ['rgba(168,138,96,0.5)', 'rgba(140,118,86,0.45)', 'rgba(182,152,100,0.45)'], 0.4, 1.3);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const pts of spec.roads) {
    for (const [col, extra] of [['#a88b5c', 0.7], ['#c9a874', 0]] as const) {
      g.strokeStyle = col;
      g.lineWidth = (3 + extra) * S;
      g.beginPath();
      pts.forEach(([x, z], i) => {
        const [qx, qz] = c2(x, z);
        if (i) g.lineTo(qx, qz);
        else g.moveTo(qx, qz);
      });
      g.stroke();
    }
  }
  const grain = Math.round(14000 * (PX / 1024) ** 2 * (depth / GW));
  for (let i = 0; i < grain; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
    g.fillRect(r() * PX, r() * PZ, 1.5 + r() * 2.5, 1.5 + r() * 2.5);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = groundMaterial(tex);
  const ground = add(new THREE.Mesh(ensureEmit(new THREE.PlaneGeometry(GW, depth)), mat));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, 0, zc);
  ground.receiveShadow = true;
  scene.add(ground);

  // Mountains down both sides, forest between them and the field.
  for (let z = spec.z1 + 4; z <= spec.z0; z += 11) {
    for (const sx of [-1, 1]) {
      const m = add(makeMesh(mountainGeo(Math.floor(r() * 3)), false, false));
      m.position.set(sx * (45 + r() * 6), 0, z + r() * 4);
      scene.add(m);
    }
  }
  const k = low ? 0.6 : 1;
  const border: Pt[] = [];
  const band = (x0: number, x1: number, z0: number, z1: number, n: number) => {
    for (let i = 0; i < n; i++) border.push([x0 + r() * (x1 - x0), z0 + r() * (z1 - z0)]);
  };
  band(-40, -31, spec.z1, spec.z0, 200 * k * (depth / 138));
  band(31, 40, spec.z1, spec.z0, 200 * k * (depth / 138));
  if (spec.horizon) {
    band(-31, 31, spec.z1, spec.z1 + 14, 120 * k);
    for (let x = -36; x <= 36; x += 12) {
      const m = add(makeMesh(mountainGeo(Math.floor(r() * 3)), false, false));
      m.position.set(x + r() * 4, 0, spec.z1 - 6 - r() * 5);
      scene.add(m);
    }
  }
  add(addInstanced(treeGeo(0), border.filter((_, i) => i % 2 === 0), 1.0, 1.5, true, Mat.foliage, r));
  add(addInstanced(treeGeo(2), border.filter((_, i) => i % 2 === 1), 1.0, 1.6, true, Mat.foliage, r));

  // Bushes and grass on the field, clear of the fortress, the pads and the roads.
  const bushes: Pt[] = [];
  for (let i = 0; i < 400 && bushes.length < Math.round(60 * per); i++) {
    const x = -30 + r() * 60;
    const z = spec.z1 + r() * depth;
    if (free(x, z, 0.8) && !roadNear(x, z, 0.5)) bushes.push([x, z]);
  }
  add(addInstanced(bushGeo(0), bushes.filter((_, i) => i % 2 === 0), 0.8, 1.3, true, Mat.foliage, r));
  add(addInstanced(bushGeo(1), bushes.filter((_, i) => i % 2 === 1), 0.8, 1.2, true, Mat.foliage, r));
  const n = Math.round((low ? 1300 : 3200) * (depth / 105) * 0.7);
  const grass: Pt[][] = [[], [], []];
  for (let tries = 0; grass[0].length + grass[1].length + grass[2].length < n && tries < n * 4; tries++) {
    const x = -30.5 + r() * 61;
    const z = spec.z1 + r() * depth;
    if (!free(x, z, 0.2) || roadNear(x, z, 0.3)) continue;
    if (spec.line !== null && Math.abs(z - spec.line) < 1.3) continue;
    const v = r() < 0.12 ? 2 : r() < 0.5 ? 1 : 0;
    grass[v].push([x, z]);
  }
  grass.forEach((p, v) => add(addInstanced(grassGeo(v), p, 0.8, 1.5, false, Mat.grass, r)));

  // Trees and ore out on the field: the hero's to gather (and workers' sent forward).
  const spots: Pt[] = [];
  const place = (x0: number, x1: number, z0: number, z1: number, spacing: number, max: number): Pt[] => {
    const pts: Pt[] = [];
    for (let i = 0; i < 600 && pts.length < max; i++) {
      const x = x0 + r() * (x1 - x0);
      const z = z0 + r() * (z1 - z0);
      if (!free(x, z, 0.9) || roadNear(x, z, 0.6)) continue;
      if (spots.some(([px, pz]) => (px - x) ** 2 + (pz - z) ** 2 < spacing * spacing)) continue;
      pts.push([x, z]);
      spots.push([x, z]);
    }
    return pts;
  };
  for (const gr of spec.groves) for (const [x, z] of place(gr.x0, gr.x1, gr.z0, gr.z1, 2.4, gr.n)) addNode('wood', x, z, Math.floor(r() * TREE_VARIANTS), true, r).far = true;
  for (const v of spec.veins) for (const [x, z] of place(v.x0, v.x1, v.z0, v.z1, 2.7, v.n)) addNode(v.type, x, z, Math.floor(r() * 3), true, r).far = true;

  return {
    dispose(): void {
      for (const o of objs) scene.remove(o);
      // Free the GPU side a little later: the shaders may still be warming up (loading a game lays the horizon out again).
      window.setTimeout(() => {
        tex.dispose();
        mat.dispose();
        ground.geometry.dispose();
      }, 8000);
    },
  };
}


const flames: THREE.Mesh[] = [];
let caveLight: PLight | null = null;

export function torch(x: number, z: number): void {
  const t = makeMesh(torchGeo(), true, false);
  t.position.set(x, 0, z);
  scene.add(t);
  flames.push(t);
  Env.addGlow(x, 2.3, z, 0xff9a3a, 2.6);
}

function lamp(x: number, z: number): void {
  const l = makeMesh(lampGeo(), true, false);
  l.position.set(x, 0, z);
  scene.add(l);
  Env.addGlow(x, 2.45, z, 0xffd27a, 2.2, true);
}

export const World = {
  init(reservedRects: Rect[], lowSpec: boolean): void {
    reserved.push(...reservedRects);
    reserved.push({ x: CAVE_POS.x, z: CAVE_POS.z, hw: 4.2, hd: 1.6 });

    lowSpecMap = lowSpec;
    const ground = new THREE.Mesh(ensureEmit(new THREE.PlaneGeometry(GW, GD)), groundMaterial(paintGround(lowSpec ? 1024 : 2048)));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, 0, GZ);
    ground.receiveShadow = true;
    scene.add(ground);

    this.decor(lowSpec);

    // Harvestable nodes
    const f = ZONES.forest;
    for (const [x, z] of scatter(f.x0, f.x1, f.z0, f.z1, 2.3, 76, 1.0)) addNode('wood', x, z, Math.floor(rng() * TREE_VARIANTS), true);
    const q = ZONES.quarry;
    for (const [x, z] of scatter(q.x0, q.x1, q.z0, q.z1, 2.9, 14, 0.9)) addNode('stone', x, z, Math.floor(rng() * 3), false);
    const gd = ZONES.gold;
    for (const [x, z] of scatter(gd.x0, gd.x1, gd.z0, gd.z1, 3.0, 10, 0.9)) addNode('gold', x, z, Math.floor(rng() * 3), false);
    const cr = ZONES.crystal;
    for (const [x, z] of scatter(cr.x0, cr.x1, cr.z0, cr.z1, 3.0, 9, 0.9)) addNode('crystal', x, z, Math.floor(rng() * 3), false);

    this.grass(lowSpec);
  },

  grass(lowSpec: boolean): void {
    const N = north();
    const n = Math.round((lowSpec ? 1300 : 3200) * ((40 - (N - 1)) / 105));
    const pts: Pt[][] = [[], [], []];
    let tries = 0;
    while (pts[0].length + pts[1].length + pts[2].length < n && tries++ < n * 6) {
      const x = -30.5 + rng() * 61;
      const z = N - 1 + rng() * (40 - (N - 1));
      if (nearRoad(x, z, 0.3)) continue;
      if (!isFree(x, z, 0.2)) continue;
      if (inZone(x, z, ZONES.quarry, 0.5) || inZone(x, z, ZONES.gold, 0.5) || inZone(x, z, ZONES.crystal, 0.5)) continue;
      if (((x / 8.5) ** 2 + ((z - 1.8) / 5.8) ** 2) < 1.05) continue;
      if (Math.abs(z - WZ) < 1.3) continue;
      const v = rng() < 0.12 ? 2 : rng() < 0.5 ? 1 : 0;
      pts[v].push([x, z]);
    }
    pts.forEach((p, v) => addInstanced(grassGeo(v), p, 0.8, 1.5, false, Mat.grass));
  },

  decor(lowSpec: boolean): void {
    // Everything north is laid out from the map's north edge (Classic's is -64).
    const N = north();
    const dn = N + 64;
    // Mountains framing the map
    const mts: [number, number, number][] = [];
    // The March North's map goes on north (each land brings its own mountains): nothing across its north edge.
    for (let z = isMarch ? N + 2 : N - 32; z <= 62; z += 11) {
      mts.push([-45 - rng() * 6, z + rng() * 4, Math.floor(rng() * 3)]);
      mts.push([45 + rng() * 6, z + rng() * 4, Math.floor(rng() * 3)]);
    }
    for (let x = -36; x <= 36; x += 12) {
      if (!isMarch) mts.push([x + rng() * 4, N - 26 - rng() * 5, Math.floor(rng() * 3)]);
      mts.push([x + rng() * 4, 60 + rng() * 5, Math.floor(rng() * 3)]);
    }
    for (const [x, z, v] of mts) {
      const m = makeMesh(mountainGeo(v), false, false);
      m.position.set(x, 0, z);
      scene.add(m);
    }
    // Border forest (instanced, purely decorative)
    const border: Pt[] = [];
    const band = (x0: number, x1: number, z0: number, z1: number, n: number) => {
      for (let i = 0; i < n; i++) border.push([x0 + rng() * (x1 - x0), z0 + rng() * (z1 - z0)]);
    };
    const k = lowSpec ? 0.6 : 1;
    const far = isMarch ? N : N - 20;
    const side = (54 - far) / 138;
    band(-40, -31, far, 54, 200 * k * side);
    band(31, 40, far, 54, 200 * k * side);
    band(-31, 31, 41.5, 54, 110 * k);
    if (!isMarch) band(-31, 31, N - 20, N - 7, 110 * k);
    const a = border.filter((_, i) => i % 2 === 0);
    const b = border.filter((_, i) => i % 2 === 1);
    addInstanced(treeGeo(0), a, 1.0, 1.5, true);
    addInstanced(treeGeo(2), b, 1.0, 1.6, true);

    // Bushes and flowers around the village
    const bushes = scatter(-14, 15, 15, 40, 2.6, 30, 0.8, 600).concat(scatter(-30, 30, N, -24, 4, Math.round(34 * ((-24 - N) / 40)), 0.5, 600));
    addInstanced(bushGeo(0), bushes.filter((_, i) => i % 2 === 0), 0.8, 1.3, true);
    addInstanced(bushGeo(1), bushes.filter((_, i) => i % 2 === 1), 0.8, 1.2, true);

    // Raider camp beyond the north edge (the March North's raiders are in the Warlord's fortress instead).
    if (!isMarch) {
      for (const [x, z, ry] of [[-14, -70, 0.4], [-5, -72.5, -0.2], [7, -71, 0.3], [16, -69.5, -0.5], [-22, -68, 0.8], [24, -72, 0.2]] as const) {
        const t = makeMesh(tentGeo());
        t.position.set(x, 0, z + dn);
        t.rotation.y = ry;
        scene.add(t);
      }
      for (const [x, z] of [[1.5, -68.5], [-18, -66.5], [20, -66]] as const) {
        const fire = makeMesh(fireGeo(), false);
        fire.position.set(x, 0, z + dn);
        scene.add(fire);
        flames.push(fire);
        Env.addGlow(x, 0.8, z + dn, 0xff7a2a, 4, false);
      }
    }
    // The camp's fire light (in the March North, the Warlord's courtyard: lights can't be added later).
    if (isMarch) Env.addLight(0, 1.6, fortS(1) - 17.3, 0xff8a3a, 6, 12, true);
    else Env.addLight(1.5, 1.2, -68.5 + dn, 0xff8a3a, 6, 10, true);
    Env.addLight(0, 5, 8.5, 0xffb060, 9, 16, false);
    Env.addLight(0, 3.2, WZ + 2.5, 0xff9a40, 8, 18, false);
    Env.addLight(-8, 3, 1.8, 0xffb060, 5, 11, false);
    caveLight = Env.addLight(CAVE_POS.x, 2, CAVE_POS.z + 2, 0x7fe3ff, 0, 10, true);

    // Crystal cavern entrance (shown when opened) is placed by openArea.
    // Torches along the back of the wall and lamps in the village.
    for (const x of [-30, -20, -10, 10, 20, 30]) torch(x, WZ + 1.6);
    torch(-2.2, WZ + 1.6);
    torch(2.2, WZ + 1.6);
    for (const [x, z] of [[-5, -3.4], [5, -3.4], [-2.6, 8.6], [2.6, 8.6], [-3.0, 22.6], [3.0, 22.6], [-5.2, 16.4], [5.2, 16.4]] as const) lamp(x, z);
  },

  update(dt: number, time: number): void {
    for (const n of nodes) {
      if (n.state === 'regrow') {
        n.timer -= dt;
        if (n.timer <= 0) {
          n.state = 'grown';
          n.units = CFG.res[n.type].units;
          n.grow = 0;
          n.full.visible = true;
          n.stump.visible = false;
        }
      }
      if (n.state === 'grown' && n.grow < 1) {
        n.grow = Math.min(1, n.grow + dt * 2.2);
        n.full.scale.setScalar(Math.max(0.001, n.baseScale * easeOutBack(n.grow)));
      }
      if (n.shake > 0) {
        n.shake = Math.max(0, n.shake - dt * 5);
        n.full.rotation.z = Math.sin(time * 55) * 0.07 * n.shake;
        n.full.rotation.x = Math.cos(time * 47) * 0.05 * n.shake;
      }
    }
    for (let i = 0; i < flames.length; i++) {
      const f = flames[i];
      const s = 1 + Math.sin(time * 13 + i * 1.7) * 0.04 + Math.sin(time * 23 + i) * 0.03;
      f.scale.set(1, s, 1);
    }
  },

  nearestHarvestable(x: number, z: number, reach: number, heroR: number): ResNode | null {
    let best: ResNode | null = null;
    let bd = reach;
    for (const n of nodes) {
      if (n.state !== 'grown') continue;
      const d = Math.hypot(n.x - x, n.z - z) - n.r - heroR;
      if (d < bd) {
        bd = d;
        best = n;
      }
    }
    return best;
  },

  /** Take one unit from a node. Returns the resource type or null. */
  harvest(n: ResNode): ResType | null {
    if (n.state !== 'grown' || n.units <= 0) return null;
    n.units--;
    n.shake = 1;
    const c = n.type === 'wood' ? 0xc89b5e : n.type === 'stone' ? 0xb0b5ba : n.type === 'gold' ? 0xf4c430 : 0x7fe3ff;
    burst(n.x, n.type === 'wood' ? 1.0 : 0.7, n.z, c, 5, { speed: 3, up: 3, size: 0.13 });
    if (n.type === 'crystal') burst(n.x, 1, n.z, 0x9fe8ff, 4, { speed: 2, up: 2, size: 0.12, glow: true });
    if (n.units <= 0) {
      n.state = 'regrow';
      n.timer = CFG.res[n.type].regrow;
      n.full.visible = false;
      n.stump.visible = true;
      n.reservedBy = null;
      burst(n.x, 1.2, n.z, n.type === 'wood' ? 0x4caf50 : n.type === 'crystal' ? 0x7fe3ff : 0x9ea4aa, 10, { speed: 4, up: 4, size: 0.18 });
    }
    return n.type;
  },

  /** The best node for a worker: the village's own (or, for one based away at `site`, the far lands' nodes in its reach). */
  findForWorker(types: ResType[], x: number, z: number, who: object, site: { x: number; z: number; reach: number } | null = null): ResNode | null {
    let best: ResNode | null = null;
    let bs = Infinity;
    for (const n of nodes) {
      if (n.state !== 'grown' || !types.includes(n.type)) continue;
      if (site ? !n.far || Math.hypot(n.x - site.x, n.z - site.z) > site.reach : n.far) continue;
      if (n.reservedBy && n.reservedBy !== who) continue;
      const s = Math.hypot(n.x - x, n.z - z) - (n.type === 'crystal' ? 26 : n.type === 'gold' ? 14 : 0);
      if (s < bs) {
        bs = s;
        best = n;
      }
    }
    return best;
  },

  /** Reveal quarry rocks, gold veins or crystals. */
  openArea(type: 'stone' | 'gold' | 'crystal', animate: boolean): void {
    let i = 0;
    for (const n of nodes) {
      if (n.type !== type || n.state !== 'hidden') continue;
      n.state = 'grown';
      n.group.visible = true;
      n.grow = 1;
      if (animate) pop(n.group, 0.5, i++ * 0.06);
    }
    const deco = makeMesh(type === 'stone' ? quarrySignGeo() : type === 'gold' ? mineGeo() : caveGeo());
    const pos = type === 'stone' ? QUARRY_SIGN_POS : type === 'gold' ? MINE_POS : CAVE_POS;
    deco.position.set(pos.x, 0, pos.z);
    scene.add(deco);
    if (type === 'crystal' && caveLight) caveLight.base = 4;
    if (animate) pop(deco);
  },

  /** A random open spot for a treasure chest. */
  chestSpot(): { x: number; z: number } {
    for (let i = 0; i < 200; i++) {
      const pick = Math.random();
      let x: number;
      let z: number;
      if (pick < 0.4) {
        const f = ZONES.forest;
        x = f.x0 + Math.random() * (f.x1 - f.x0);
        z = f.z0 + Math.random() * (f.z1 - f.z0);
      } else if (pick < 0.75) {
        x = -27 + Math.random() * 54;
        z = -58 + Math.random() * 32;
      } else {
        x = -14 + Math.random() * 28;
        z = 30 + Math.random() * 8;
      }
      if (!isFree(x, z, 1)) continue;
      if (nodes.some((n) => n.state !== 'hidden' && Math.hypot(n.x - x, n.z - z) < 1.6)) continue;
      return { x, z };
    }
    return { x: -20, z: -40 };
  },
};
