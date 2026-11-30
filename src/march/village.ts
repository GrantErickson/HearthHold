/**
 * A village out on a land's field, held by a band of the enemy. Drive them off (walk out: your
 * soldiers follow) and stand on the village's banner to free it. What it gives while your front
 * holds in front of it or past it:
 *
 *   tithe     a quarter of every wave's bonus again
 *   militia   three more soldiers in the garrison
 *   woodsmen  two workers who gather out here and sell at your trading post
 */
import * as THREE from 'three';
import { scene } from '../engine';
import { G, addCoins, type EnemyType, type ResType } from '../state';
import { CFG } from '../config';
import { PadKit, getSlot } from '../pads';
import * as St from '../structures';
import { Units, type Enemy, type Worker } from '../units';
import { Stat } from '../progress';
import { makeMesh, lodgeGeo, fireGeo } from '../models';
import { burst, ring, text } from '../fx';
import { Sfx } from '../audio';
import { UI } from '../ui';
import { MS } from './state';
import { bannerGeo } from './models';
import type { Faction } from './factions';
import type { VillageKind } from './plan';
import { frontBase } from './base';
import { SPOT, holdAt, villageAt } from './layout';

/** Who holds a village, by act. */
const BAND: EnemyType[][] = [
  ['raider', 'archer', 'brute', 'raider'],
  ['wolf', 'berserker', 'archer', 'wolf'],
  ['skeleton', 'wraith', 'archer', 'skeleton'],
  ['icewolf', 'berserker', 'frostmage', 'icewolf'],
  ['knight', 'archer', 'berserker', 'shield'],
];
const POSTS = [[-3, 0.4], [3, 0.4], [-1.4, -0.9], [1.8, 3.8]] as const;

export const VILLAGE_INFO: Record<VillageKind, { name: string; gift: string }> = {
  tithe: { name: 'Tithe Village', gift: 'Pays a quarter of every wave bonus' },
  militia: { name: 'Militia Village', gift: 'Three more soldiers for your garrison' },
  woodsmen: { name: "Woodsmen's Village", gift: 'Two workers gather out here and sell at your trading post' },
};

export class Village {
  readonly r: number;
  readonly kind: VillageKind;
  readonly x: number;
  readonly z: number;
  readonly faction: Faction;
  state: 'held' | 'free' = 'held';
  private guards: Enemy[] = [];
  private banner: THREE.Mesh;
  private workers: Worker[] = [];
  readonly padId: string;

  constructor(r: number, side: -1 | 1, kind: VillageKind, faction: Faction) {
    this.r = r;
    this.kind = kind;
    this.faction = faction;
    const p = villageAt(r, side);
    this.x = p.x;
    this.z = p.z;
    // Three houses round a fire, the band's banner in the middle.
    // Spread out, with room to walk between them (waves come through here).
    for (const [dx, dz, ry] of [[-5.6, -2.6, 0.3], [0, -3.4, 0], [5.6, -2.6, -0.3]] as const) {
      const h = makeMesh(lodgeGeo());
      h.scale.setScalar(0.5);
      h.position.set(p.x + dx, 0, p.z + dz);
      h.rotation.y = ry;
      scene.add(h);
      St.addCollider(`vil${r}-${dx}`, p.x + dx, p.z + dz, 1.15, 1.0);
    }
    const f = makeMesh(fireGeo(), false);
    f.position.set(p.x + 1.4, 0, p.z + 1.2);
    scene.add(f);
    this.banner = makeMesh(bannerGeo(false, { wood: faction.wood, cloth: faction.cloth }));
    this.banner.position.set(p.x + 1.6, 0, p.z - 0.4);
    scene.add(this.banner);
    this.padId = `r${r}village`;
    const info = VILLAGE_INFO[kind];
    PadKit.def({
      id: this.padId,
      group: 'Villages',
      pad: { x: p.x, z: p.z + 1.8 },
      stages: [{ name: `Free the ${info.name}`, icon: '🏘️', cost: 0, hold: 2.2, desc: info.gift, buy: () => this.free(G.phase !== 'menu') }],
    });
    const s = getSlot(this.padId)!;
    s.hide = () => !this.reachable || this.state !== 'held' || this.guarded;
  }

  /** In front of the front line (or behind it): yours to free, and yours to profit from. */
  get reachable(): boolean {
    return MS.front >= this.r - 1;
  }
  get guarded(): boolean {
    return this.guards.some((g) => g.alive && g.guard);
  }
  get active(): boolean {
    return this.state === 'free' && this.reachable;
  }
  get guardsLeft(): Enemy[] {
    return this.guards.filter((g) => g.alive && g.guard);
  }

  /** Keep the band at full strength while the village is theirs. */
  fillGuards(w: number): void {
    if (this.state !== 'held' || !this.reachable) return;
    for (let i = this.guards.length - 1; i >= 0; i--) if (!this.guards[i].alive || !this.guards[i].guard) this.guards.splice(i, 1);
    const pool = BAND[this.faction.act - 1] ?? BAND[0];
    const taken = new Set(this.guards.map((g) => g.guardSlot));
    POSTS.forEach(([dx, dz], i) => {
      if (taken.has(i)) return;
      const e = Units.spawnEnemy(pool[i % pool.length], this.x + dx, this.z + dz, Math.max(1, w));
      e.setGuard(this.x + dx, this.z + dz);
      e.guardSlot = i;
      this.guards.push(e);
    });
  }

  free(animate: boolean): void {
    if (this.state === 'free') return;
    this.state = 'free';
    for (const g of this.guards) if (g.alive && g.guard) g.rout();
    this.guards.length = 0;
    this.banner.geometry = bannerGeo(true);
    this.start();
    if (!animate) return;
    const info = VILLAGE_INFO[this.kind];
    ring(this.x, this.z, 0x5fa8ff, 6, 0.8);
    burst(this.x, 2, this.z, 0xffd54a, 24, { glow: true, speed: 5, up: 6 });
    text(this.x, 4, this.z, `${info.name} freed!`, 'gold big', 2.2);
    UI.banner(`${info.name} freed`, info.gift, 'gold', 3.6);
    Sfx.play('relic');
    if (this.kind === 'militia') Units.fillSoldiers();
  }

  /** The woodsmen go to work (on freeing, and on loading a game). */
  private start(): void {
    if (this.kind !== 'woodsmen' || this.workers.length) return;
    const site = {
      x: this.x,
      z: this.z + 2.4,
      reach: 30,
      drop: () => {
        const b = frontBase();
        return b ? holdAt(b.hold, SPOT.trade[0], SPOT.trade[1]) : { x: this.x, z: this.z + 2.4 };
      },
      sell: (items: ResType[]) => {
        let n = 0;
        for (const t of items) n += Math.round(CFG.res[t].value * CFG.market.valueMul[St.market.level - 1] * Stat.sellMul());
        addCoins(n);
      },
    };
    this.workers.push(Units.addWorker('lumber', site), Units.addWorker('lumber', site));
  }

  /** Lost with the front (it fell back past it): the band comes back. */
  lose(): void {
    if (this.state !== 'free') return;
    this.state = 'held';
    const s = getSlot(this.padId);
    if (s) {
      s.stage = 0;
      s.paid = 0;
      s.acc = 0;
    }
    this.banner.geometry = bannerGeo(false, { wood: this.faction.wood, cloth: this.faction.cloth });
    for (const w of this.workers) w.dispose();
    this.workers.length = 0;
  }
}
