/**
 * Forward bases: a captured fortress is yours to build in. Research and the castle stay at home,
 * but the long walk back can be bought off one piece at a time (every one costly):
 *
 *   Field Camp        the hero comes back to life here instead of at home
 *   Forward Barracks  new soldiers, archers and the warband muster here
 *   Supply Wagon      the village's coins come up the road: collect them here
 *   Workshop          rebuilding out here costs a quarter, and walls up here mend in battle
 *   Hiring Hall       workers gather out here and sell at the trading post
 *   Road Home         the hero runs faster along the road back
 *
 * The hall of the base at the front is what the enemy marches on (the seat). If it falls, the
 * front falls back a line (march.ts) and what was built here lies in ruins until it's retaken.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { scene } from '../engine';
import { G, addCoins, type DamageKind, type ResType } from '../state';
import { CFG } from '../config';
import { PadKit, getSlot, isBuilt, makeStaticPad, type Slot } from '../pads';
import * as St from '../structures';
import { Units, type Worker } from '../units';
import { hero, popItem, stackTop } from '../hero';
import { Stat } from '../progress';
import { Proj } from '../projectiles';
import { Bar, burst, fly } from '../fx';
import { Sfx } from '../audio';
import { emit } from '../events';
import { makeMesh, tentGeo, fireGeo, barracksGeo, smithGeo, lodgeGeo, cartGeo } from '../models';
import type { Seat } from '../hooks';
import { FORT_DEPTH, SPOT, holdAt, lineZ, type Hold } from './layout';
import { MS, regionOf } from './state';
import type { Fortress } from './fortress';


/** The hall's health, as a share of the keep's at its level (castle upgrades at home make every hall stronger); it shoots as the keep does. */
const HALL_HP = 2.5;
/** How much faster the hero runs along a road. */
const ROAD_SPEED = 1.6;
const ROAD_REACH = 2.4;
/** Rebuilding near a workshop: a share of the full price (half without one). */
const WORKSHOP_REBUILD = 0.25;
/** Walls and towers out past the valley mend this share of their health a second in battle, with a workshop. */
const WORKSHOP_MEND = 0.004;

/**
 * A base's prices go up 80% a land, about as fast as what a wave brings in: whenever a hold
 * is taken, the whole base costs some four or five waves of income, so it is bought piece by
 * piece. What saves the most walking (the coins and the soldiers coming up) costs the most.
 */
const scaled = (base: number, r: number): number => Math.round((base * (1 + 0.8 * (r - 1))) / 50) * 50;

/** Your base in land r: the hold you took there (if it's still yours). */
export function baseOf(r: number): Fortress | null {
  if (r < 1 || r > MS.front) return null;
  return regionOf(r)?.forts.find((f) => f.state === 'taken') ?? null;
}
/** Every base you hold, nearest home first. */
export function bases(): Fortress[] {
  const out: Fortress[] = [];
  for (let r = 1; r <= MS.front; r++) {
    const b = baseOf(r);
    if (b) out.push(b);
  }
  return out;
}
export const frontBase = (): Fortress | null => baseOf(MS.front);
const has = (f: Fortress, what: string): boolean => isBuilt(f.id + what);

// ───────────────────────────── The hall (the seat) ─────────────────────────────

export class Hall implements Seat {
  readonly isStruct = true;
  readonly r = 0;
  readonly id: string;
  alive = true;
  x: number;
  z: number;
  hw: number;
  hd: number;
  hp = 1;
  maxHp = 1;
  private bar = new Bar(3.4, 0x5fd35f, 0.22);
  private flashT = 0;
  private cd = 1;

  constructor(f: Fortress) {
    this.id = 'hall-' + f.id;
    this.x = f.hallBox.x;
    this.z = f.hallBox.z;
    this.hw = f.hallBox.hw;
    this.hd = f.hallBox.hd;
    this.mend();
  }

  /** Full health again (between waves, and when it's taken). */
  mend(): void {
    this.maxHp = Math.round(CFG.keep.hp[Math.max(0, Math.min(CFG.keep.hp.length - 1, G.keepLevel - 1))] * HALL_HP);
    this.hp = this.maxHp;
    this.alive = true;
  }

  damage(amount: number, _kind: DamageKind): void {
    if (!this.alive || G.god) return;
    this.hp -= amount;
    if (this.flashT <= 0) {
      this.flashT = 0.15;
      burst(this.x + (Math.random() - 0.5) * 5, 1.5 + Math.random() * 2, this.z + this.hd, 0x7a5534, 4, { speed: 3, up: 3, size: 0.14 });
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.bar.hide();
      emit('march', 'seatLost');
    }
  }

  /** Frost can't freeze a hall's archers (it's not a tower). */
  freeze(): void {}

  update(dt: number, front: boolean): void {
    if (this.flashT > 0) this.flashT -= dt;
    if (front && this.alive) this.bar.set(this.hp / this.maxHp, this.x, 6.2, this.z, this.hp < this.maxHp);
    else this.bar.hide();
    if (!front || !this.alive) return;
    // Archers on the hall, as on the keep at its level.
    this.cd -= dt * Stat.haste();
    if (this.cd > 0) return;
    const L = Math.max(0, Math.min(CFG.keep.shots.length - 1, G.keepLevel - 1));
    const shots = CFG.keep.shots[L];
    const targets = shots > 0 ? St.nearestEnemies(this.x, this.z, CFG.keep.range[L], shots) : [];
    if (!targets.length) {
      this.cd = 0.25;
      return;
    }
    for (const e of targets) Proj.arrow(this.x, 5, this.z, e, CFG.keep.dmg[L] * Stat.keepDmg(), false);
    this.cd = CFG.keep.interval;
    Sfx.at('arrow', this.x, this.z, 0.6);
  }
}

const halls = new Map<string, Hall>();
export function hallOf(f: Fortress): Hall {
  let h = halls.get(f.id);
  if (!h) {
    h = new Hall(f);
    halls.set(f.id, h);
  }
  return h;
}
/** What the enemy marches on: the front base's hall (null: the keep, on the valley's line). */
export function seat(): Hall | null {
  const f = frontBase();
  return f ? hallOf(f) : null;
}

// ───────────────────────────── What a base gives ─────────────────────────────

const HOME = { x: 0, z: 2.5 };
/** Where the hero comes back to life: the field camp furthest north, or home. */
export function spawnPoint(): { x: number; z: number } {
  const list = bases();
  for (let i = list.length - 1; i >= 0; i--) if (has(list[i], 'camp')) return holdAt(list[i].hold, SPOT.campAt[0], SPOT.campAt[1] - 2.6);
  return HOME;
}
/** Where new soldiers come out: the forward barracks furthest north, or the village's. */
export function musterPoint(): { x: number; z: number } | null {
  const list = bases();
  for (let i = list.length - 1; i >= 0; i--) if (has(list[i], 'barracks')) return holdAt(list[i].hold, SPOT.barracksAt[0], SPOT.barracksAt[1] - 2.2);
  return null;
}
/** A ruined building out past the valley costs a quarter to put up again if you have a workshop anywhere. */
export function rebuildShare(id: string): number | null {
  if (!bases().some((f) => has(f, 'workshop'))) return null;
  const s = getSlot(id);
  return s && s.pad.z < lineZ(0) - 1 ? WORKSHOP_REBUILD : null;
}

type Pt = { x: number; z: number };
/** Where the valley's road meets the plaza. */
const PLAZA: Pt = { x: 0, z: -3 };

/** The hold taken in land r (the one the road from land r + 1 leads back to). */
function holdTaken(r: number): Hold {
  const holds = regionOf(r)!.holds;
  return holds.find((h) => h.side === (MS.chose[r] ?? 0)) ?? holds[0];
}

/**
 * Where land r's road home runs: along the road on the ground, from its base out of the gate, down
 * its branch to where the road forks, down the middle of the field and through the line, then up
 * the road behind the fortress before into that base (or on down to the village, from the first).
 * Laid out from the map and the holds taken at the forks, not from which bases are held: loading
 * a game replays the purchases before the fortresses are taken again.
 */
function roadPath(f: Fortress): Pt[] {
  const h = f.hold;
  const r = h.region;
  const pts: Pt[] = [holdAt(h, 0, 6), { x: h.cx, z: h.s + 1 }];
  if (h.side) pts.push({ x: 0, z: h.s + 8 });
  if (r === 1) {
    pts.push(PLAZA);
    return pts;
  }
  const back = holdTaken(r - 1);
  pts.push({ x: 0, z: lineZ(r - 1) + 1 }, { x: back.cx, z: back.n }, holdAt(back, 0, FORT_DEPTH - 4));
  return pts;
}
function distToSeg(x: number, z: number, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const L2 = dx * dx + dz * dz;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L2)) : 0;
  return Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
}
/** Faster along a road you've built. */
export function speedAt(x: number, z: number): number {
  for (const f of bases()) {
    const pts = has(f, 'road') ? views.get(f.id)?.road : null;
    if (!pts) continue;
    for (let i = 1; i < pts.length; i++) if (distToSeg(x, z, pts[i - 1], pts[i]) < ROAD_REACH) return ROAD_SPEED;
  }
  return 1;
}

/** Turn what's carried into coins on the spot (the trading post, and workers who sell there). */
function sellValue(t: ResType): number {
  return Math.round(CFG.res[t].value * CFG.market.valueMul[St.market.level - 1] * Stat.sellMul());
}

// ───────────────────────────── The pads and the buildings ─────────────────────────────

interface Built {
  objs: THREE.Object3D[];
  colliders: string[];
}
interface BaseView {
  f: Fortress;
  trade: { show(on: boolean): void };
  coins: { show(on: boolean): void };
  built: Map<string, Built>;
  workers: Worker[];
  sellT: number;
  /** The way the road home runs, while it's built. */
  road: Pt[] | null;
}
const views = new Map<string, BaseView>();

function put(v: BaseView, what: string, geo: THREE.BufferGeometry, at: readonly [number, number], scale: number, box: { hw: number; hd: number } | null, ry = 0): void {
  const p = holdAt(v.f.hold, at[0], at[1]);
  const m = makeMesh(geo);
  m.position.set(p.x, 0, p.z);
  m.scale.setScalar(scale);
  m.rotation.y = ry;
  scene.add(m);
  const b = v.built.get(what) ?? { objs: [], colliders: [] };
  b.objs.push(m);
  if (box) {
    const id = `${v.f.id}-${what}-${b.colliders.length}`;
    St.addCollider(id, p.x, p.z, box.hw, box.hd);
    b.colliders.push(id);
  }
  v.built.set(what, b);
}

/** Put up (or take down) what a pad builds. */
function raiseBuilding(v: BaseView, what: string, lv: number): void {
  if (v.built.has(what) && what !== 'hiring') return;
  switch (what) {
    case 'camp':
      put(v, what, tentGeo(), SPOT.campAt, 1, { hw: 1.1, hd: 1.0 }, 0.3);
      put(v, what, fireGeo(), [SPOT.campAt[0] + 2.2, SPOT.campAt[1] - 0.6], 1, null);
      break;
    case 'barracks':
      put(v, what, barracksGeo(), SPOT.barracksAt, 0.6, { hw: 1.45, hd: 1.25 });
      break;
    case 'workshop':
      put(v, what, smithGeo(), SPOT.workshopAt, 0.62, { hw: 1.4, hd: 1.2 });
      break;
    case 'wagon':
      put(v, what, cartGeo(), SPOT.wagonAt, 1, null, 0.6);
      break;
    case 'hiring': {
      if (!v.built.has(what)) put(v, what, lodgeGeo(), SPOT.hiringAt, 0.6, { hw: 1.4, hd: 1.2 });
      // Two workers a level: a woodcutter and a miner.
      const want = lv * 2;
      const site = {
        ...holdAt(v.f.hold, SPOT.hiringAt[0], SPOT.hiringAt[1] - 2.2),
        reach: 46,
        drop: () => holdAt(v.f.hold, SPOT.trade[0], SPOT.trade[1]),
        sell: (items: ResType[], from: THREE.Vector3) => {
          let n = 0;
          for (const t of items) n += sellValue(t);
          addCoins(n);
          if (!G.autotest && n > 0) {
            const to = holdAt(v.f.hold, SPOT.trade[0], SPOT.trade[1]);
            fly('coin', from, () => new THREE.Vector3(to.x, 1, to.z), { dur: 0.35, arc: 0.8 });
          }
        },
      };
      while (v.workers.length < want) v.workers.push(Units.addWorker(v.workers.length % 2 ? 'miner' : 'lumber', site));
      break;
    }
    case 'road': {
      // Paving laid over the dirt road, its edging first: a strip down each stretch, rounded at the bends.
      const pts = roadPath(v.f);
      v.road = pts;
      const objs: THREE.Object3D[] = [];
      for (const [w, col, y] of [[3.2, 0x8f8574, 0.02], [2.5, 0xbcb19c, 0.03]] as const) {
        const parts: THREE.BufferGeometry[] = [];
        pts.forEach((b, i) => {
          parts.push(new THREE.CircleGeometry(w / 2, 14).rotateX(-Math.PI / 2).translate(b.x, 0, b.z));
          if (!i) return;
          const a = pts[i - 1];
          const len = Math.hypot(b.x - a.x, b.z - a.z);
          if (len < 0.01) return;
          parts.push(new THREE.PlaneGeometry(w, len).rotateX(-Math.PI / 2).rotateY(Math.atan2(b.x - a.x, b.z - a.z)).translate((a.x + b.x) / 2, 0, (a.z + b.z) / 2));
        });
        const mat = new THREE.MeshLambertMaterial({ color: col, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const m = new THREE.Mesh(mergeGeometries(parts), mat);
        for (const p of parts) p.dispose();
        m.position.y = y;
        m.receiveShadow = true;
        scene.add(m);
        objs.push(m);
      }
      v.built.set(what, { objs, colliders: [] });
      break;
    }
  }
}

function lowerBuilding(v: BaseView, what: string): void {
  const b = v.built.get(what);
  if (b) {
    for (const o of b.objs) scene.remove(o);
    for (const c of b.colliders) St.removeCollider(c);
    v.built.delete(what);
  }
  if (what === 'hiring') {
    for (const w of v.workers) w.dispose();
    v.workers.length = 0;
  }
  if (what === 'road') v.road = null;
}

const KINDS: { what: string; name: string; icon: string; costs: number[]; desc: string[]; at: readonly [number, number] }[] = [
  { what: 'camp', name: 'Field Camp', icon: '🏕️', costs: [900], desc: ['You come back to life here, not at home'], at: SPOT.camp },
  { what: 'barracks', name: 'Forward Barracks', icon: '🛡️', costs: [3000], desc: ['New soldiers, archers and the warband muster here'], at: SPOT.barracks },
  { what: 'road', name: 'Road Home', icon: '🛤️', costs: [900], desc: ['Run faster along the road back to the last base'], at: SPOT.road },
  { what: 'hiring', name: 'Hiring Hall', icon: '👷', costs: [1200, 2600], desc: ['Two workers gather out here and sell at the trading post', 'Two more workers'], at: SPOT.hiring },
  { what: 'workshop', name: 'Workshop', icon: '🔨', costs: [1800], desc: ['Rebuild out here for a quarter. Walls up here mend in battle'], at: SPOT.workshop },
  { what: 'wagon', name: 'Supply Wagon', icon: '🐴', costs: [5000], desc: ["The village's coins come up the road: collect them here"], at: SPOT.claim },
];

/** The pads of a hold's base (shown once it's taken and the front is at or past it). */
export function defineBase(f: Fortress): void {
  const r = f.hold.region;
  const live = () => MS.front >= r && f.state === 'taken';
  for (const k of KINDS) {
    const id = f.id + k.what;
    PadKit.def({
      id,
      group: 'Forward base',
      pad: holdAt(f.hold, k.at[0], k.at[1]),
      stages: k.costs.map((c, i) => ({
        name: k.costs.length > 1 ? `${k.name} ${i + 1}/${k.costs.length}` : k.name,
        icon: k.icon,
        cost: scaled(c, r),
        desc: k.desc[i],
        buy: (s: Slot) => raiseBuilding(viewOf(f), k.what, s.stage),
      })),
      rebuild: (s) => raiseBuilding(viewOf(f), k.what, s.stage),
    });
    const s = getSlot(id)!;
    s.hide = () => !live();
  }
}

function viewOf(f: Fortress): BaseView {
  let v = views.get(f.id);
  if (!v) {
    const t = holdAt(f.hold, SPOT.trade[0], SPOT.trade[1]);
    const c = holdAt(f.hold, SPOT.claim[0], SPOT.claim[1]);
    v = {
      f,
      trade: makeStaticPad(t.x, t.z, 'sell', 'Trading Post', 'Sell here: the coins go straight to you'),
      coins: makeStaticPad(c.x, c.z, 'coins', 'Supply Wagon', "The village's coins: stand here to collect"),
      built: new Map(),
      workers: [],
      sellT: 0,
      road: null,
    };
    v.trade.show(false);
    v.coins.show(false);
    views.set(f.id, v);
  }
  return v;
}
/** Make the static pads of a hold's base now (at boot for the first land: they can't be made mid-frame cheaply later). */
export const prepareBase = (f: Fortress): void => void viewOf(f);

/** The base is lost (the front fell back): its buildings lie in ruins until it's taken and rebuilt. */
export function ruinBase(f: Fortress): void {
  const v = viewOf(f);
  for (const k of KINDS) {
    const s = getSlot(f.id + k.what);
    if (s && s.stage > 0 && !s.destroyed) s.destroyed = true;
    lowerBuilding(v, k.what);
  }
  halls.get(f.id)?.mend();
}

/** After loading: buildings for what was bought (the purchases replayed put them up), none for what lies in ruins. */
export function settleBase(f: Fortress): void {
  const v = viewOf(f);
  for (const k of KINDS) {
    const s = getSlot(f.id + k.what);
    if (s?.destroyed) lowerBuilding(v, k.what);
  }
}

// ───────────────────────────── Every tick ─────────────────────────────

const onPad = (p: { x: number; z: number }) => hero.alive && Math.abs(hero.x - p.x) < 1.4 && Math.abs(hero.z - p.z) < 1.4;

export function updateBases(dt: number): void {
  const mine = new Set(bases().map((f) => f.id));
  const front = frontBase();
  for (const [id, h] of halls) h.update(dt, !!front && front.id === id);
  for (const v of views.values()) {
    const on = mine.has(v.f.id);
    v.trade.show(on);
    const wagon = on && has(v.f, 'wagon');
    v.coins.show(wagon);
    if (!on) continue;
    // The trading post: what you carry turns straight into coins.
    const t = holdAt(v.f.hold, SPOT.trade[0], SPOT.trade[1]);
    if (onPad(t) && hero.stack.length) {
      v.sellT -= dt;
      while (v.sellT <= 0 && hero.stack.length) {
        v.sellT += 0.06;
        const from = stackTop();
        const item = popItem();
        if (!item) break;
        addCoins(sellValue(item));
        G.flags.firstSale = G.flags.firstCollect = true;
        if (!G.autotest) {
          const hall = new THREE.Vector3(v.f.hallBox.x - 2.2, 1.2, v.f.hallBox.z + v.f.hallBox.hd);
          fly(item, from, () => hall, { dur: 0.3, arc: 1 });
          fly('coin', hall.clone(), () => new THREE.Vector3(hero.x, 1.3, hero.z), { dur: 0.35, arc: 0.8 });
        }
        Sfx.play('drop');
        Sfx.play('coin', 0.6);
      }
    } else v.sellT = 0;
    // The supply wagon: the village's coin pile, collected up here.
    const c = holdAt(v.f.hold, SPOT.claim[0], SPOT.claim[1]);
    if (wagon && onPad(c) && St.market.pile > 0) {
      const amt = Math.min(St.market.pile, Math.max(1, Math.ceil(Math.max(40, St.market.pile * 2.5) * dt)));
      St.market.pile -= amt;
      addCoins(amt);
      if (!G.autotest && Math.random() < dt * 20) {
        fly('coin', new THREE.Vector3(c.x, 0.5, c.z), () => new THREE.Vector3(hero.x, 1.3, hero.z), { dur: 0.25, arc: 0.8 });
        Sfx.play('coin', 0.7);
      }
    }
  }
  // A workshop mends the walls and towers out past the valley while the fighting goes on.
  if (G.phase === 'wave' && bases().some((f) => has(f, 'workshop'))) {
    for (const s of St.allStructures()) {
      if (!s.alive || s.kind === 'keep' || s.z > lineZ(0) - 1 || s.hp >= s.maxHp) continue;
      s.hp = Math.min(s.maxHp, s.hp + s.maxHp * WORKSHOP_MEND * dt);
    }
  }
}

/** Between waves: every hall mended. */
export function mendHalls(): void {
  for (const h of halls.values()) h.mend();
}

/** Note for the HUD: the forward base's tally. */
export function baseNote(): string {
  return bases()
    .map((f) => KINDS.filter((k) => has(f, k.what)).map((k) => k.what[0]).join(''))
    .join('/');
}

