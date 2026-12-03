/**
 * Laying a land out: its ground, its fortress (one hold or two), the stockade, the wall line
 * behind the fortress with its towers and traps, the forward base in each hold, and out on its
 * field an outpost round an ore vein and a village to free (from the second land on).
 *
 * Everything is placed from the plan (plan.ts), so loading a game lays the same land out again.
 */
import * as THREE from 'three';
import { scene } from '../engine';
import { CFG } from '../config';
import { PadKit, getSlot, type Slot } from '../pads';
import * as St from '../structures';
import { land, type LandSpec, type Rect } from '../world';
import { FACTIONS, type Faction } from './factions';
import type { Land } from './plan';
import { Fortress, Stockade } from './fortress';
import { SPOT, fortN, fortS, holdAt, holdsOf, lineWalls, lineZ, outpostAt, outpostWalls, villageAt, type Hold, type MarchLayout } from './layout';
import { L, wallPoint } from '../layout';
import { MS } from './state';
import { defineBase } from './base';
import { Village } from './village';
import { rollOut, type SiegeKind } from './ram';

const lay = L as MarchLayout;

/** What march.ts does when a pad here is used (set when it loads). */
export const Acts = {
  capture: (_f: Fortress, _animate: boolean): void => undefined,
  tear: (_i: number): void => undefined,
};

/** What a siege engine costs at land r. */
export const siegeCost = (kind: SiegeKind, r: number): number => Math.round(((kind === 'ram' ? 300 : 450) * (1 + 0.5 * (r - 1))) / 10) * 10;

/** Share of what a wall cost that tearing it down gives back. */
export const REFUND = 0.4;
export function refundOf(i: number): number {
  const s = getSlot('wall' + i);
  if (!s) return 0;
  let paid = 0;
  for (let k = 0; k < s.stage; k++) paid += s.stages[k].cost;
  return Math.round(paid * REFUND);
}

/** A sign over a gate at a fork: where that road goes. */
function signpost(x: number, z: number, title: string, sub: string): THREE.Sprite {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 160;
  const c = cv.getContext('2d')!;
  c.fillStyle = 'rgba(40,26,16,0.82)';
  c.beginPath();
  c.roundRect(8, 8, 496, 144, 26);
  c.fill();
  c.strokeStyle = '#f2c230';
  c.lineWidth = 6;
  c.stroke();
  c.textAlign = 'center';
  c.fillStyle = '#ffe9a8';
  c.font = '46px "Lilita One","Trebuchet MS",sans-serif';
  c.fillText(title, 256, 70, 470);
  c.fillStyle = '#f4efe2';
  c.font = '32px "Lilita One","Trebuchet MS",sans-serif';
  c.fillText(sub, 256, 122, 470);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(6.4, 2, 1);
  s.position.set(x, 5.4, z);
  s.renderOrder = 14;
  s.visible = false;
  scene.add(s);
  return s;
}

export class Region {
  readonly r: number;
  readonly land: Land;
  readonly faction: Faction;
  readonly holds: Hold[];
  readonly forts: Fortress[];
  readonly stockade: Stockade;
  /** First wall slot of this land's line, and of its outpost (-1: none). */
  readonly lineFirst: number;
  readonly outpostFirst: number;
  readonly village: Village | null;
  private signs: THREE.Sprite[] = [];
  /** Pads defined here (kept clear of trees and grass). */
  private ids: string[] = [];

  constructor(r: number, plan: Land, next: Faction[] | null) {
    this.r = r;
    this.land = plan;
    this.faction = FACTIONS[plan.faction];
    this.holds = holdsOf(r, !!plan.fork);
    this.forts = this.holds.map((h) => new Fortress(h, this.faction));
    this.stockade = new Stockade(r, this.holds, { wood: this.faction.wood, cloth: this.faction.cloth });
    for (const f of this.forts) f.stockade = this.stockade;

    // Walls: the outpost out on the field, then the line behind the fortress.
    this.outpostFirst = plan.outpost ? St.addWalls(outpostWalls(r, plan.outpost)) : -1;
    this.lineFirst = St.addWalls(lineWalls(r));
    lay.lineFirst[r] = this.lineFirst;

    this.definePads();
    this.village = plan.village && plan.outpost ? new Village(r, (-plan.outpost) as -1 | 1, plan.village, this.faction) : null;
    if (this.village) this.ids.push(this.village.padId);

    // Where the road forks: a sign over each gate saying where it leads.
    if (plan.fork && next) {
      this.holds.forEach((h, i) => {
        const to = next[i];
        this.signs.push(signpost(h.cx, h.s + 4, `To ${to.land}`, `${to.name} · ${CFG.res[to.vein].icon} ${CFG.res[to.vein].name}`));
      });
    }
    if (r >= 2) this.layGround();
  }

  private def(d: Parameters<typeof PadKit.def>[0]): void {
    PadKit.def(d);
    this.ids.push(d.id);
  }

  private track(id: string, hide: (s: Slot) => boolean): void {
    const s = getSlot(id);
    if (!s) return;
    this.ids.push(id);
    s.hide = () => hide(s);
  }

  private definePads(): void {
    const r = this.r;
    const K = PadKit;
    const behind = (s: Slot) => MS.front < r || (MS.front > r && s.stage === 0 && !s.destroyed);
    // The wall line behind the fortress, centre first.
    for (const k of [2, 3, 1, 4, 0, 5]) {
      const i = this.lineFirst + k;
      K.wallSlot(i, {});
      this.track('wall' + i, () => MS.front < r || MS.torn.has(i));
    }
    const row = lineZ(r) + 5;
    const id = (x: string) => `r${r}${x}`;
    K.towerSlot(id('tower2'), -9, 50, {}, row);
    K.towerSlot(id('tower3'), 9, 50, {}, row);
    K.towerSlot(id('tower1'), -20, 90, {}, row);
    K.towerSlot(id('tower4'), 20, 90, {}, row);
    K.specialSlot(id('ballista'), 'ballista', 0, K.SPECIAL_STAGES.ballista, row);
    K.specialSlot(id('frost'), 'frost', -14.5, K.SPECIAL_STAGES.frost, row);
    K.specialSlot(id('mage'), 'mage', 14.5, K.SPECIAL_STAGES.mage, row);
    K.specialSlot(id('fire'), 'fire', -25.5, K.SPECIAL_STAGES.fire, row);
    K.specialSlot(id('spire'), 'spire', 25.5, K.SPECIAL_STAGES.spire, row);
    const trap = lineZ(r) - 7;
    for (const [t, x] of [['spikes1', -15], ['spikes0', 0], ['spikes2', 15]] as const) K.trapSlot(id(t), 'spikes', x, {}, trap);
    for (const [t, x] of [['tar1', -7.5], ['tar2', 7.5]] as const) K.trapSlot(id(t), 'tar', x, { wave: 18 }, trap);
    for (const t of ['tower1', 'tower2', 'tower3', 'tower4', 'ballista', 'frost', 'mage', 'fire', 'spire', 'spikes0', 'spikes1', 'spikes2', 'tar1', 'tar2']) this.track(id(t), behind);

    // In each hold: cannons either side of the hall, the claim banner, the forward base.
    for (const f of this.forts) {
      const h = f.hold;
      SPOT.cannons.forEach((dx, i) => {
        const at = holdAt(h, dx, SPOT.cannonZ);
        const pad = holdAt(h, dx, SPOT.cannonPadZ);
        K.fieldSlot(`${h.id}cannon${i + 1}`, 'cannon', at.x, at.z, pad, K.cannonStages({ wave: 26, keep: 4 }));
        this.track(`${h.id}cannon${i + 1}`, (s) => f.state !== 'taken' || behind(s));
      });
      this.def({
        id: h.id + 'claim', temp: true, group: 'March', pad: f.claim,
        stages: [{ name: 'Claim the Fortress', icon: '🚩', cost: 0, hold: 2.5, desc: 'Stand here to raise your banner', buy: () => Acts.capture(f, true) }],
      });
      getSlot(h.id + 'claim')!.hide = () => f.state !== 'fallen' || MS.front !== r - 1;
      defineBase(f);
      for (const k of ['camp', 'barracks', 'road', 'hiring', 'workshop', 'wagon']) this.ids.push(h.id + k);
    }

    // Siege engines for this fortress: built behind the middle of the line in front of it, wheeled
    // out past it and past the traps in front of it (the road runs over a spike pit there), beside
    // the road and clear of an outpost's inner wall.
    const front = lineZ(r - 1);
    for (const [kind, x, icon, name, desc] of [
      ['ram', 0, '🐏', 'Battering Ram', 'Breaks the fortress gate. Rolls while you walk beside it'],
      ['catapult', -10, '🪨', 'Catapult', 'Smashes watchtowers and the gate from range. Rolls while you walk beside it'],
    ] as const) {
      const sid = id(kind);
      this.def({
        id: sid, temp: true, group: 'Army', pad: { x, z: front + 2.4 },
        stages: [{ name, icon, cost: siegeCost(kind, r), desc, buy: () => void MS.siege.push(rollOut(kind, kind === 'ram' ? 0 : -2.6, front - 10.5, () => this.forts)) }],
      });
      getSlot(sid)!.hide = () =>
        MS.front !== r - 1 || !this.forts.some((f) => f.state === 'standing') || MS.siege.some((e) => e.alive && e.kind === kind) || (kind === 'catapult' && r < 2);
    }

    // The line in front, once the front has passed it, is inside: tear it down for coins.
    const first = lay.lineFirst[r - 1];
    for (let k = 0; k < CFG.map.segCount; k++) {
      const i = first + k;
      this.def({
        id: 'tear' + i, group: 'Walls', pad: wallPoint(L.walls[i], 0, -2.2),
        stages: [{
          name: 'Tear Down Wall', icon: '⛏️', cost: 0, hold: 1.4, refund: () => refundOf(i),
          req: { built: ['wall' + i] }, desc: 'An inner wall now. Hold to take it down', buy: () => Acts.tear(i),
        }],
      });
      getSlot('tear' + i)!.hide = () => MS.front < r || MS.torn.has(i);
    }

    // The outpost out on this land's field: walls round an ore vein, and a watchtower.
    if (this.outpostFirst >= 0) {
      const side = this.land.outpost as -1 | 1;
      for (let k = 0; k < 3; k++) {
        const i = this.outpostFirst + k;
        K.wallSlot(i, {});
        this.track('wall' + i, () => MS.front < r - 1 || MS.torn.has(i));
      }
      const o = outpostAt(r, side);
      K.towerSlot(id('otower'), o.x + side * 0.5, 90, {}, o.z - 0.1);
      this.track(id('otower'), () => MS.front < r - 1);
    }
  }

  /** The ground of this land, with its trees and ore. */
  private layGround(): void {
    const r = this.r;
    const s = fortS(r);
    const n = fortN(r);
    const pad = (id: string): Rect | null => {
      const sl = getSlot(id);
      return sl ? { x: sl.pad.x, z: sl.pad.z, hw: 1.6, hd: 1.6 } : null;
    };
    const clear: Rect[] = [
      ...this.holds.map((h) => ({ x: h.cx, z: (h.s + h.n) / 2, hw: h.hw + 1.5, hd: (h.s - h.n) / 2 + 1.5 })),
      { x: 0, z: s, hw: 31, hd: 1.8 },
      { x: 0, z: lineZ(r) + 5, hw: 31, hd: 2.4 },
      ...this.ids.map(pad).filter((p): p is Rect => !!p),
    ];
    const gravel: Rect[] = [];
    const veins: LandSpec['veins'] = [];
    const groves: LandSpec['groves'] = [];
    const side = this.land.outpost;
    if (side) {
      const o = outpostAt(r, side);
      clear.push({ x: o.x, z: o.z - 1, hw: 11, hd: 7 });
      gravel.push({ x: o.x, z: o.z, hw: 9, hd: 5 });
      veins.push({ type: this.faction.vein, x0: o.x - 8, x1: o.x + 9 * side, z0: o.z - 3.8, z1: o.z + 2.4, n: 6 });
      if (veins[0].x1 < veins[0].x0) [veins[0].x0, veins[0].x1] = [veins[0].x1, veins[0].x0];
      const v = villageAt(r, (-side) as -1 | 1);
      clear.push({ x: v.x, z: v.z - 1, hw: 6.5, hd: 6.5 });
      // A wood beyond the village, toward the fortress.
      const x0 = -side * 12;
      const x1 = -side * 29;
      groves.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: s + 3, z1: v.z - 7, n: 14 });
    }
    const main: [number, number][] = [[0, lineZ(r - 1) - 1], [0, s + 8]];
    const roads: [number, number][][] = [main];
    for (const h of this.holds) roads.push([[0, s + 8], [h.cx, s + 1]], [[h.cx, n], [0, lineZ(r) + 1], [0, lineZ(r) - 1]]);
    land({
      z0: lineZ(r - 1) - 1,
      z1: lineZ(r) - 1,
      seed: MS.seed * 31 + r * 977,
      tint: this.faction.tint,
      bare: this.holds.map((h) => ({ x: h.cx, z: (h.s + h.n) / 2, hw: h.hw, hd: (h.s - h.n) / 2 })),
      line: lineZ(r),
      gravel,
      roads,
      clear,
      groves,
      veins,
      horizon: false,
    });
  }

  /** The fortress goes up (the land's era is over). */
  raise(animate: boolean): void {
    for (const f of this.forts) f.raise(animate);
    for (const s of this.signs) s.visible = true;
  }

  update(dt: number): void {
    for (const f of this.forts) f.update(dt);
    if (this.signs.length && !this.forts.some((f) => f.held)) for (const s of this.signs) s.visible = false;
  }

  /** The hold taken here, if any. */
  get taken(): Fortress | null {
    return this.forts.find((f) => f.state === 'taken') ?? null;
  }
}
