/**
 * An enemy fortress at the far end of a land. It goes up when the land's era is over: palisade
 * walls, a barred gate with a watchtower either side, the lord's war hall in the courtyard and a
 * garrison posted in front. A stockade runs from it out to both edges of the map (one per land,
 * round one hold or two where the road forks).
 *
 * Only a battering ram breaks the gate (ram.ts). Then the lord comes out to fight; when he falls,
 * his banner can be claimed (march.ts) and the walls come down. If the front is lost again, the
 * enemy takes the place back and puts it all up again.
 */
import * as THREE from 'three';
import { scene } from '../engine';
import { CFG, bossScale, dmgScale, hpScale, waveClearBonus } from '../config';
import { G, type DamageKind, type EnemyType, type Target } from '../state';
import { Diff } from '../difficulty';
import { addCollider, removeCollider } from '../structures';
import { Units, Soldier, defenders, type Enemy } from '../units';
import { breakables } from '../camps';
import { hero } from '../hero';
import { Proj } from '../projectiles';
import { makeMesh, fireGeo, tentGeo, torchGeo } from '../models';
import { Bar, boom, burst, dropCoins, dust, kick, pop, puff, ring, scorch, shakeAt, spark, text, hitStop } from '../fx';
import { Sfx } from '../audio';
import { gainXp } from '../progress';
import { emit } from '../events';
import { Env } from '../env';
import { SPOT, holdAt, type Hold } from './layout';
import type { Faction } from './factions';
import * as Geo from './models';

export const FORT = {
  /** The gate: × (1 + 0.12 per wave past 10) and the difficulty's enemy HP. */
  gateHp: 2200,
  /** Watchtowers: × hpScale(wave); their arrows × dmgScale(wave). */
  towerHp: 400,
  towerDmg: 5,
  towerRange: 11,
  towerEvery: 1.6,
  /** The lord on his own ground: a share of the Warlord's strength at this wave (he leads no army). */
  lordHp: 0.45,
  lordDmg: 0.45,
  /** Coins for each watchtower burnt, × the wave clear bonus. */
  towerCoins: 0.35,
};

/** Who holds the gate, by act. */
const GUARDS: EnemyType[][] = [
  ['raider', 'archer', 'raider', 'archer', 'shield'],
  ['berserker', 'archer', 'wolf', 'archer', 'shield'],
  ['skeleton', 'archer', 'wraith', 'archer', 'shield'],
  ['icewolf', 'frostmage', 'berserker', 'archer', 'shield'],
  ['knight', 'archer', 'berserker', 'archer', 'knight'],
];
/** Where the garrison waits, from the gate's middle (across, out). */
const GUARD_POSTS = [[-3.6, 3.6], [3.6, 3.6], [-8.8, 2.8], [8.8, 2.8], [0, 5.4]] as const;

export type FortState = 'hidden' | 'standing' | 'breached' | 'fallen' | 'taken' | 'abandoned';

/** The wave whose strength the fortress meets you with (the next one, between waves). */
const nowWave = (): number => Math.max(1, G.phase === 'wave' ? G.wave : G.wavesCleared + 1);

/** A watchtower: shoots whoever comes in range; the hero and his foot soldiers can burn it down. */
export class FoeTower implements Target {
  readonly isStruct = false;
  readonly hw = 0;
  readonly hd = 0;
  readonly r = 1.5;
  readonly aimY = 3.4;
  readonly id: string;
  alive = true;
  x: number;
  z: number;
  hp = 1;
  maxHp = 1;
  cd = 1;
  flashCd = 0;
  mesh: THREE.Mesh;
  bar = new Bar(2.0, 0xe0453a, 0.18);
  private tint: Geo.Tint;

  constructor(id: string, x: number, z: number, tint: Geo.Tint) {
    this.id = id;
    this.x = x;
    this.z = z;
    this.tint = tint;
    this.mesh = makeMesh(Geo.foeTowerGeo(tint));
    this.mesh.position.set(x, 0, z);
  }

  setHp(frac: number): void {
    this.maxHp = Math.round(FORT.towerHp * hpScale(nowWave()) * Diff.now(nowWave()).hp);
    this.hp = this.maxHp * frac;
  }

  /** Up again (the enemy took the fortress back). */
  stand(): void {
    this.alive = true;
    this.mesh.geometry = Geo.foeTowerGeo(this.tint);
    this.setHp(1);
  }

  damage(amount: number, _kind: DamageKind, src?: unknown): void {
    if (!this.alive) return;
    // Only blades and stones: the hero, his foot soldiers and his siege engines (ram.ts).
    if (src !== hero && !(src instanceof Soldier && !src.ranged) && !(src as { siege?: boolean } | undefined)?.siege) return;
    this.hp -= amount;
    if (this.flashCd <= 0) {
      this.flashCd = 0.14;
      burst(this.x + (Math.random() - 0.5) * 1.4, 1.2 + Math.random() * 1.5, this.z + 1, 0x7a5534, 4, { speed: 3.5, up: 3.5, size: 0.13 });
      spark(this.x, 1.6, this.z + 1.1, 0xfff0c8, 0.8, 0.2);
      Sfx.at('chop', this.x, this.z, 0.7);
    }
    if (this.hp <= 0) this.fall(true);
  }

  fall(animate: boolean): void {
    this.alive = false;
    this.hp = 0;
    this.bar.hide();
    removeCollider(this.id);
    const i = breakables.indexOf(this);
    if (i >= 0) breakables.splice(i, 1);
    this.mesh.geometry = Geo.foeTowerWreckGeo(this.tint);
    if (!animate) return;
    const w = nowWave();
    const coins = Math.round(waveClearBonus(w) * FORT.towerCoins * Diff.coins(w));
    dropCoins(this.x, this.z + 2, coins);
    gainXp(8 + w * 2);
    boom(this.x, 1.5, this.z, 2.4, { color: 0xffb04a, chunks: 18, smoke: 0x8a7a6a });
    puff(this.x, 1.5, this.z, 0x8a7a6a, { n: 8, spread: 1.6, size: 0.9, life: 1.2, up: 2.4, out: 1.4, grow: 0.7 });
    text(this.x, 4.4, this.z, `Watchtower down! +${coins}`, 'gold big', 1.8);
    Sfx.at('crumble', this.x, this.z, 1);
    shakeAt(this.x, this.z, 0.35, 0.7);
    hitStop(0.05);
  }

  update(dt: number): void {
    if (this.flashCd > 0) this.flashCd -= dt;
    if (!this.alive) return;
    this.bar.set(this.hp / this.maxHp, this.x, 6.4, this.z, this.hp < this.maxHp);
    this.cd -= dt;
    if (this.cd > 0) return;
    let best: Target | null = null;
    let bd = FORT.towerRange;
    for (const t of defenders()) {
      if (!t.alive) continue;
      const d = Math.hypot(t.x - this.x, t.z - this.z);
      if (d < bd) {
        bd = d;
        best = t;
      }
    }
    if (!best) {
      this.cd = 0.4;
      return;
    }
    this.cd = FORT.towerEvery;
    const w = nowWave();
    Proj.arrow(this.x, 4.5, this.z + 0.3, best, FORT.towerDmg * dmgScale(w) * Diff.now(w).dmg, true);
    Sfx.at('arrow', this.x, this.z, 0.5);
  }
}

interface Piece {
  id: string;
  x: number;
  z: number;
  hw: number;
  hd: number;
  len: number;
  mesh: THREE.Mesh;
  /** Its standing geometry (to put back when the enemy rebuilds). */
  up: THREE.BufferGeometry;
}

/** A run of palisade from (x0, z0) to (x1, z1) (one of them the same), facing out of the fortress. */
function palisade(group: THREE.Group, list: Piece[], id: string, x0: number, z0: number, x1: number, z1: number, tint: Geo.Tint, outward: 1 | -1, h = 2.8): void {
  const alongX = z0 === z1;
  const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
  if (len < 0.5) return;
  const x = (x0 + x1) / 2;
  const z = (z0 + z1) / 2;
  // Thicker to walk into than it looks, so a crowd pressing on it can't squeeze anyone through.
  const t = 1.0;
  const up = Geo.palisadeGeo(len, h, tint);
  const mesh = makeMesh(up);
  mesh.position.set(x, 0, z);
  // Drawn along x with the shields facing +z: turn it so the shields face `outward` (±z, or ±x for a side).
  if (!alongX) mesh.rotation.y = outward < 0 ? -Math.PI / 2 : Math.PI / 2;
  else if (outward < 0) mesh.rotation.y = Math.PI;
  group.add(mesh);
  list.push({ id, x, z, hw: alongX ? len / 2 : t, hd: alongX ? t : len / 2, len, mesh, up });
}

function knockDown(list: Piece[], tint: Geo.Tint, animate: boolean): void {
  for (const p of list) {
    removeCollider(p.id);
    if (animate) {
      for (let k = 0; k < p.len; k += 6) {
        const along = -p.len / 2 + k + 3;
        const x = p.hw > p.hd ? p.x + along : p.x;
        const z = p.hw > p.hd ? p.z : p.z + along;
        puff(x, 0.8, z, 0xb8ab98, { n: 1, spread: 1.5, size: 0.7, life: 0.9, up: 1.4, out: 1, grow: 0.5 });
        dust(x, z, 1.4);
      }
    }
    // Leave the stakes where they fell.
    p.mesh.geometry = Geo.wreckGeo(p.len, tint);
  }
}

function putUp(list: Piece[]): void {
  for (const p of list) {
    p.mesh.geometry = p.up;
    addCollider(p.id, p.x, p.z, p.hw, p.hd);
  }
}

/** The stockade across a land at its fortress line: from the map's edges to the holds. */
export class Stockade {
  private group = new THREE.Group();
  private pieces: Piece[] = [];
  private tint: Geo.Tint;
  up = false;

  constructor(region: number, holds: Hold[], tint: Geo.Tint) {
    this.tint = tint;
    const z = holds[0].s;
    let x = -30.5;
    holds.forEach((h, i) => {
      palisade(this.group, this.pieces, `mstock${region}-${i}`, x, z, h.cx - h.hw, z, tint, 1, 2.3);
      x = h.cx + h.hw;
    });
    palisade(this.group, this.pieces, `mstock${region}-${holds.length}`, x, z, 30.5, z, tint, 1, 2.3);
    this.group.visible = false;
    scene.add(this.group);
  }

  raise(): void {
    if (this.up) return;
    this.up = true;
    this.group.visible = true;
    putUp(this.pieces);
  }

  fall(animate: boolean): void {
    this.group.visible = true;
    if (!this.up) {
      for (const p of this.pieces) p.mesh.geometry = Geo.wreckGeo(p.len, this.tint);
      return;
    }
    this.up = false;
    knockDown(this.pieces, this.tint, animate);
  }

  set scaleY(k: number) {
    this.group.scale.y = k;
  }
}

export interface FortSave {
  state: FortState;
  /** Gate health (fraction). */
  gate: number;
  /** Each watchtower's health (0: burnt). */
  towers: number[];
  /** The lord's health, if he's out. */
  lord: number;
}

export class Fortress {
  readonly hold: Hold;
  readonly faction: Faction;
  readonly tint: Geo.Tint;
  state: FortState = 'hidden';
  gateHp = 0;
  gateMax = 1;
  lord: Enemy | null = null;
  readonly towers: FoeTower[] = [];
  /** Where a ram stands to batter the gate. */
  readonly gatePoint: { x: number; z: number };
  readonly claim: { x: number; z: number };
  readonly hallBox: { x: number; z: number; hw: number; hd: number };
  private group = new THREE.Group();
  private pieces: Piece[] = [];
  private hall: THREE.Mesh;
  private banner: THREE.Mesh;
  private gateDoor: THREE.Mesh;
  private gateBar = new Bar(3.2, 0xe0453a, 0.2);
  private guards: Enemy[] = [];
  private riseT = 0;
  private lit = false;
  /** The stockade it stands in (shared with the other hold at a fork), raised and lowered with it. */
  stockade: Stockade | null = null;

  constructor(hold: Hold, faction: Faction) {
    this.hold = hold;
    this.faction = faction;
    this.tint = { wood: faction.wood, cloth: faction.cloth };
    const { cx, hw, s, n } = hold;
    const g = 2.5;
    const id = 'm' + hold.id;
    palisade(this.group, this.pieces, `${id}-sw`, cx - hw, s, cx - g, s, this.tint, 1);
    palisade(this.group, this.pieces, `${id}-se`, cx + g, s, cx + hw, s, this.tint, 1);
    palisade(this.group, this.pieces, `${id}-w`, cx - hw, n, cx - hw, s, this.tint, -1);
    palisade(this.group, this.pieces, `${id}-e`, cx + hw, n, cx + hw, s, this.tint, 1);
    palisade(this.group, this.pieces, `${id}-n`, cx - hw, n, cx + hw, n, this.tint, -1);
    const frame = makeMesh(Geo.gateFrameGeo(this.tint));
    frame.position.set(cx, 0, s);
    this.gateDoor = makeMesh(Geo.gateDoorGeo(this.tint));
    this.gateDoor.position.set(cx, 0, s);
    this.group.add(frame, this.gateDoor);
    SPOT.towers.forEach((dx, i) => {
      const p = holdAt(hold, dx, 0);
      const t = new FoeTower(`${id}-t${i}`, p.x, p.z, this.tint);
      this.towers.push(t);
      this.group.add(t.mesh);
    });
    const hp = holdAt(hold, SPOT.hall[0], SPOT.hall[1]);
    this.hallBox = { x: hp.x, z: hp.z, ...SPOT.hallSize };
    this.hall = makeMesh(Geo.hallGeo(false, this.tint));
    this.hall.position.set(hp.x, 0, hp.z);
    this.claim = holdAt(hold, SPOT.claim[0], SPOT.claim[1]);
    this.banner = makeMesh(Geo.bannerGeo(false, this.tint));
    this.banner.position.set(this.claim.x + 4.2 * (hw / 13), 0, this.claim.z - 1.6);
    this.group.add(this.hall, this.banner);
    // Tents and camp fires in the courtyard, torches either side of the gate.
    for (const [dx, dz, ry] of SPOT.tents) {
      const t = makeMesh(tentGeo());
      const p = holdAt(hold, dx, dz);
      t.position.set(p.x, 0, p.z);
      t.rotation.y = ry;
      this.group.add(t);
    }
    for (const [dx, dz] of SPOT.fires) {
      const f = makeMesh(fireGeo(), false);
      const p = holdAt(hold, dx, dz);
      f.position.set(p.x, 0, p.z);
      this.group.add(f);
    }
    for (const sx of [-3.8, 3.8]) {
      const t = makeMesh(torchGeo(), true, false);
      t.position.set(cx + sx, 0, s + 1.2);
      this.group.add(t);
    }
    this.gatePoint = { x: cx, z: s + 1.0 + 1.15 };
    this.group.visible = false;
    scene.add(this.group);
  }

  get id(): string {
    return this.hold.id;
  }
  /** Up and in the enemy's hands (standing, breached or with the lord down but unclaimed). */
  get held(): boolean {
    return this.state === 'standing' || this.state === 'breached' || this.state === 'fallen';
  }

  /** Fire glow, once the fortress is up (a glow can't be put out again, so none before). */
  private light(): void {
    if (this.lit || G.autotest) return;
    this.lit = true;
    for (const [dx, dz] of SPOT.fires) {
      const p = holdAt(this.hold, dx, dz);
      Env.addGlow(p.x, 0.8, p.z, 0xff7a2a, 3.5, false);
    }
    for (const sx of [-3.8, 3.8]) Env.addGlow(this.hold.cx + sx, 2.3, this.hold.s + 1.2, 0xff9a3a, 2.6);
  }

  /** Raise the fortress (the land's era is over), or put it back as it was (loading a game). */
  raise(animate: boolean): void {
    if (this.state !== 'hidden') return;
    this.state = 'standing';
    this.group.visible = true;
    this.light();
    putUp(this.pieces);
    this.stockade?.raise();
    addCollider(`m${this.id}-gate`, this.hold.cx, this.hold.s, 2.5, 1.0);
    addCollider(`m${this.id}-hall`, this.hallBox.x, this.hallBox.z, this.hallBox.hw, this.hallBox.hd);
    for (const t of this.towers) {
      t.stand();
      addCollider(t.id, t.x, t.z, 1.4, 1.4);
      breakables.push(t);
    }
    this.gateMax = Math.round(FORT.gateHp * (1 + 0.12 * Math.max(0, nowWave() - 10)) * Diff.now(nowWave()).hp);
    this.gateHp = this.gateMax;
    this.gateDoor.geometry = Geo.gateDoorGeo(this.tint);
    this.hall.geometry = Geo.hallGeo(false, this.tint);
    this.banner.geometry = Geo.bannerGeo(false, this.tint);
    if (animate) {
      this.riseT = 2.4;
      this.group.scale.set(1, 0.05, 1);
      if (this.stockade) this.stockade.scaleY = 0.05;
      Sfx.play('warn', 0.8);
    }
  }

  /** A ram's blow on the gate. */
  batter(dmg: number): void {
    if (this.state !== 'standing') return;
    this.gateHp -= dmg;
    const { cx, s } = this.hold;
    const x = cx + (Math.random() - 0.5) * 3;
    burst(x, 1.2 + Math.random() * 2, s + 0.6, 0x7a5534, 8, { speed: 4.5, up: 4, size: 0.16 });
    dust(cx, s + 1.2, 1.1);
    Sfx.at('crumble', cx, s, 0.7);
    shakeAt(cx, s, 0.2, 0.5);
    pop(this.gateDoor, 0.18);
    if (this.gateHp <= 0) this.breach(true);
  }

  /** The gate gives way: the lord comes out to fight (`lord` false: loading a game where he's dead). */
  breach(animate: boolean, lord = true): void {
    if (this.state !== 'standing') return;
    this.state = 'breached';
    this.gateHp = 0;
    removeCollider(`m${this.id}-gate`);
    this.gateDoor.geometry = Geo.gateWreckGeo(this.tint);
    this.gateBar.hide();
    if (lord) this.spawnLord(1);
    if (!animate) return;
    const { cx, s } = this.hold;
    boom(cx, 1.6, s, 3, { big: true, color: 0xffb04a, chunks: 26, smoke: 0x9a8e82, scorch: false });
    puff(cx, 1.4, s, 0x8a7a6a, { n: 12, spread: 2.6, size: 1.1, life: 1.4, up: 2.2, out: 2, grow: 0.8 });
    text(cx, 5.4, s, 'The gate is broken!', 'gold big', 2.2);
    Sfx.at('bigexplode', cx, s, 1);
    hitStop(0.12);
    shakeAt(cx, s, 0.6, 0.9);
    if (Math.hypot(hero.x - cx, hero.z - s) < 14) kick(0.6);
    emit('march', 'breach');
  }

  /** The lord and his bodyguard come out of the hall (`frac`: his health, loading a game). */
  spawnLord(frac: number): void {
    const w = nowWave();
    const { cx, s } = this.hold;
    const type = this.faction.lord;
    const def = CFG.enemies[type];
    const ref = CFG.enemies.warlord;
    const e = Units.spawnEnemy(type, this.hallBox.x, this.hallBox.z + this.hallBox.hd + 1.3, w);
    // Every lord is as tough as the Warlord would be at this wave (a share of it), whatever he is.
    e.maxHp = Math.round(ref.hp * bossScale(w) * Diff.now(w).hp * FORT.lordHp);
    e.hp = e.maxHp * Math.max(0.05, Math.min(1, frac));
    e.dmg *= FORT.lordDmg * (ref.dmg / def.dmg);
    // He fights in the courtyard and just outside it, and calls no one: his men are here already.
    e.summonT = Infinity;
    e.setGuard(cx, s - 3);
    this.lord = e;
    const pool = GUARDS[this.faction.act - 1] ?? GUARDS[0];
    const posts = [[-3.6, s - 3.5, 4], [3.6, s - 3.5, 0], [0, s - 5.6, 2]] as const;
    for (const [gx, gz, k] of posts) {
      const b = Units.spawnEnemy(pool[k], cx + gx, gz - 0.8, w);
      b.setGuard(cx + gx, gz);
      this.guards.push(b);
    }
  }

  /** The lord is dead: his men run. */
  lordDown(): void {
    if (this.state !== 'breached') return;
    this.state = 'fallen';
    this.lord = null;
    this.routGuards();
  }

  routGuards(): void {
    for (const g of this.guards) if (g.alive && g.guard) g.rout();
    this.guards.length = 0;
  }

  /** Top up the garrison posted in front of the gate (each wave, and when the fortress goes up). */
  fillGuards(w: number): void {
    if (this.state !== 'standing' && this.state !== 'breached') return;
    for (let i = this.guards.length - 1; i >= 0; i--) if (!this.guards[i].alive || !this.guards[i].guard) this.guards.splice(i, 1);
    const pool = GUARDS[this.faction.act - 1] ?? GUARDS[0];
    const taken = new Set(this.guards.map((g) => g.guardSlot));
    const k = this.hold.hw / 13;
    GUARD_POSTS.forEach(([dx, dz], i) => {
      if (taken.has(i)) return;
      const x = this.hold.cx + dx * k;
      // Out through the gate while it stands; once it's broken they're already in the field.
      const e = Units.spawnEnemy(pool[i % pool.length], x + (Math.random() - 0.5), this.hold.s + 1.6, Math.max(1, w));
      e.setGuard(x, this.hold.s + dz);
      e.guardSlot = i;
      this.guards.push(e);
    });
  }

  private wreck(animate: boolean): void {
    this.group.visible = true;
    this.group.scale.set(1, 1, 1);
    this.riseT = 0;
    if (this.lord?.alive) this.lord.rout();
    this.lord = null;
    this.routGuards();
    knockDown(this.pieces, this.tint, animate);
    removeCollider(`m${this.id}-gate`);
    this.gateDoor.geometry = Geo.gateWreckGeo(this.tint);
    this.gateBar.hide();
    for (const t of this.towers) if (t.alive) t.fall(false);
  }

  /** Taken: walls, gate and towers come down; the hall flies your banner. */
  fall(animate: boolean): void {
    this.state = 'taken';
    this.wreck(animate);
    this.stockade?.fall(animate);
    this.hall.geometry = Geo.hallGeo(true, this.tint);
    this.banner.geometry = Geo.bannerGeo(true, this.tint);
    if (!animate) return;
    const { cx, s } = this.hold;
    ring(cx, s - 6, 0x5fa8ff, 9, 0.9);
    Sfx.at('crumble', cx, s, 1);
    shakeAt(cx, s - 6, 0.4, 0.8);
    scorch(cx, s, 3, 0.4, 20);
  }

  /** The other hold at a fork, once you've taken one: its garrison burns it and goes. */
  abandon(animate: boolean): void {
    if (this.state === 'hidden') this.group.visible = true;
    this.state = 'abandoned';
    this.wreck(animate);
    removeCollider(`m${this.id}-hall`);
    this.hall.visible = false;
    this.banner.visible = false;
    if (animate) {
      const b = this.hallBox;
      boom(b.x, 1.5, b.z, 2.6, { color: 0xff8a3a, chunks: 18, smoke: 0x6a5a4a });
      scorch(b.x, b.z, 5, 0.6, 30);
    }
  }

  /** The enemy has it again (your front fell back): up go the walls, the gate and the towers. */
  retake(): void {
    if (this.state !== 'taken') return;
    this.state = 'hidden';
    this.raise(true);
    this.fillGuards(nowWave());
  }

  update(dt: number): void {
    if (this.state === 'hidden') return;
    if (this.riseT > 0) {
      // Going up out of the ground, with dust all along it.
      this.riseT -= dt;
      const k = 1 - Math.max(0, this.riseT) / 2.4;
      const y = 0.05 + 0.95 * (1 - (1 - k) ** 3);
      this.group.scale.set(1, y, 1);
      if (this.stockade) this.stockade.scaleY = y;
      if (!G.autotest && Math.random() < dt * 8) dust(this.hold.cx + (Math.random() * 2 - 1) * this.hold.hw, this.hold.s + 0.8, 1.2);
      if (this.riseT <= 0) {
        this.group.scale.set(1, 1, 1);
        if (this.stockade) this.stockade.scaleY = 1;
      }
    }
    for (const t of this.towers) t.update(dt);
    if (this.state === 'standing') this.gateBar.set(this.gateHp / this.gateMax, this.hold.cx, 5.4, this.hold.s + 0.4, this.gateHp < this.gateMax);
    if (this.state === 'breached' && this.lord && !this.lord.alive) {
      this.lordDown();
      emit('march', 'lordDown');
    }
  }

  save(): FortSave {
    return {
      state: this.state,
      gate: this.state === 'standing' ? +(this.gateHp / this.gateMax).toFixed(3) : 0,
      towers: this.towers.map((t) => (t.alive ? +(t.hp / t.maxHp).toFixed(3) : 0)),
      lord: this.lord?.alive ? +(this.lord.hp / this.lord.maxHp).toFixed(3) : 0,
    };
  }

  /** Put the fortress back as it was saved. */
  restore(s: FortSave | undefined): void {
    if (!s || s.state === 'hidden') return;
    if (s.state === 'taken') {
      this.fall(false);
      return;
    }
    if (s.state === 'abandoned') {
      this.abandon(false);
      return;
    }
    this.raise(false);
    if (s.state === 'standing') this.gateHp = this.gateMax * Math.max(0.05, Math.min(1, s.gate));
    s.towers.forEach((f, i) => {
      const t = this.towers[i];
      if (!t) return;
      if (f <= 0) t.fall(false);
      else t.setHp(Math.min(1, f));
    });
    if (s.state === 'breached') {
      this.breach(false);
      if (this.lord) this.lord.hp = this.lord.maxHp * Math.max(0.05, Math.min(1, s.lord || 1));
    } else if (s.state === 'fallen') {
      this.breach(false, false);
      this.state = 'fallen';
    }
  }
}
