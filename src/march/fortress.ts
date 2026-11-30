/**
 * The Warlord's fortress at the north edge of the first field. It goes up when wave 10 is
 * cleared: palisade walls, a stockade out to both edges of the map, a barred gate with a
 * watchtower either side, his war hall in the courtyard and a garrison posted in front.
 *
 * Only a battering ram breaks the gate (ram.ts). Then the Warlord comes out to fight; when he
 * falls, his banner can be claimed (march.ts) and the whole place comes down.
 */
import * as THREE from 'three';
import { scene } from '../engine';
import { G, actOf, type DamageKind, type EnemyType, type Target } from '../state';
import { dmgScale, hpScale, waveClearBonus } from '../config';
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
import { MARCH } from './layout';
import * as Geo from './models';

const FT = MARCH.fort;

export const FORT = {
  /** The gate: × (1 + 0.12 per wave past 10) and the difficulty's enemy HP. */
  gateHp: 2200,
  /** Watchtowers: × hpScale(wave); their arrows × dmgScale(wave). */
  towerHp: 400,
  towerDmg: 5,
  towerRange: 11,
  towerEvery: 1.6,
  /** The Warlord on his own ground: a share of his wave-20 strength (he leads no army). */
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

export type FortState = 'hidden' | 'standing' | 'breached' | 'fallen' | 'taken';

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

  constructor(i: number, x: number, z: number) {
    this.id = 'mtower' + i;
    this.x = x;
    this.z = z;
    this.mesh = makeMesh(Geo.foeTowerGeo());
    this.mesh.position.set(x, 0, z);
  }

  setHp(frac: number): void {
    this.maxHp = Math.round(FORT.towerHp * hpScale(nowWave()) * Diff.now(nowWave()).hp);
    this.hp = this.maxHp * frac;
  }

  damage(amount: number, _kind: DamageKind, src?: unknown): void {
    if (!this.alive) return;
    if (src !== hero && !(src instanceof Soldier && !src.ranged)) return;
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
    this.mesh.geometry = Geo.foeTowerWreckGeo();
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
  mesh: THREE.Object3D;
}

const group = new THREE.Group();
const pieces: Piece[] = [];
const towers: FoeTower[] = [];
let hall: THREE.Mesh | null = null;
let banner: THREE.Mesh | null = null;
let gateFrame: THREE.Mesh | null = null;
let gateDoor: THREE.Mesh | null = null;
let gateBar: Bar | null = null;
const guards: Enemy[] = [];
let riseT = 0;
let built = false;

/** A palisade from (x0, z0) to (x1, z1) (one of them the same), as a collider and its model. */
function wall(id: string, x0: number, z0: number, x1: number, z1: number, h = 2.8): void {
  const alongX = z0 === z1;
  const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
  const x = (x0 + x1) / 2;
  const z = (z0 + z1) / 2;
  const t = 0.6;
  const mesh = makeMesh(Geo.palisadeGeo(len, h));
  mesh.position.set(x, 0, z);
  // Drawn along x with the shields facing +z: turn the sides so the shields face out of the fortress.
  if (!alongX) mesh.rotation.y = x < 0 ? -Math.PI / 2 : Math.PI / 2;
  else if (z <= FT.n) mesh.rotation.y = Math.PI;
  group.add(mesh);
  pieces.push({ id, x, z, hw: alongX ? len / 2 : t, hd: alongX ? t : len / 2, mesh });
}

function build(): void {
  if (built) return;
  built = true;
  const g = FT.gate;
  wall('mwall-sw', FT.w, FT.s, -g, FT.s);
  wall('mwall-se', g, FT.s, FT.e, FT.s);
  wall('mwall-w', FT.w, FT.n, FT.w, FT.s);
  wall('mwall-e', FT.e, FT.n, FT.e, FT.s);
  wall('mwall-n', FT.w, FT.n, FT.e, FT.n);
  // The stockade out to the edges of the map: lower, but nobody gets round.
  wall('mstock-w', -30.5, FT.s, FT.w, FT.s, 2.3);
  wall('mstock-e', FT.e, FT.s, 30.5, FT.s, 2.3);
  gateFrame = makeMesh(Geo.gateFrameGeo());
  gateFrame.position.set(0, 0, FT.s);
  gateDoor = makeMesh(Geo.gateDoorGeo());
  gateDoor.position.set(0, 0, FT.s);
  group.add(gateFrame, gateDoor);
  MARCH.towers.forEach((p, i) => {
    const t = new FoeTower(i, p.x, p.z);
    towers.push(t);
    group.add(t.mesh);
  });
  hall = makeMesh(Geo.hallGeo(false));
  hall.position.set(MARCH.hall.x, 0, MARCH.hall.z);
  banner = makeMesh(Geo.bannerGeo(false));
  banner.position.set(MARCH.claim.x + 4.2, 0, MARCH.claim.z - 1.6);
  group.add(hall, banner);
  // Tents and camp fires in the courtyard, torches either side of the gate.
  for (const [x, z, ry] of [[-10.4, -76.4, 0.4], [10.4, -76.6, -0.3], [10.2, -70.2, 1.2]] as const) {
    const t = makeMesh(tentGeo());
    t.position.set(x, 0, z);
    t.rotation.y = ry;
    group.add(t);
  }
  for (const [x, z] of FIRES) {
    const f = makeMesh(fireGeo(), false);
    f.position.set(x, 0, z);
    group.add(f);
  }
  for (const x of [-3.8, 3.8]) {
    const t = makeMesh(torchGeo(), true, false);
    t.position.set(x, 0, FT.s + 1.2);
    group.add(t);
  }
  gateBar = new Bar(3.2, 0xe0453a, 0.2);
  group.visible = false;
  scene.add(group);
}

const FIRES = [[-9.2, -72.4], [7.2, -70.8]] as const;
let lit = false;
/** Fire light, once the fortress is up (a glow can't be put out again, so none before). */
function light(): void {
  if (lit) return;
  lit = true;
  for (const [x, z] of FIRES) Env.addGlow(x, 0.8, z, 0xff7a2a, 3.5, false);
  for (const x of [-3.8, 3.8]) Env.addGlow(x, 2.3, FT.s + 1.2, 0xff9a3a, 2.6);
  Env.addLight(0, 1.6, -69, 0xff8a3a, 5, 12, true);
}

export const Fort = {
  state: 'hidden' as FortState,
  gateHp: 0,
  gateMax: 1,
  lord: null as Enemy | null,
  towers,
  /** Where a ram stands to batter the gate. */
  gatePoint: { x: 0, z: FT.s + 0.6 + 1.15 },

  /** Raise the fortress (after wave 10), or put it back as it was (loading a game). */
  raise(animate: boolean): void {
    build();
    if (Fort.state !== 'hidden') return;
    Fort.state = 'standing';
    group.visible = true;
    light();
    for (const p of pieces) addCollider(p.id, p.x, p.z, p.hw, p.hd);
    addCollider('mgate', 0, FT.s, FT.gate, 0.8);
    addCollider('mhall', MARCH.hall.x, MARCH.hall.z, MARCH.hall.hw, MARCH.hall.hd);
    for (const t of towers) {
      t.alive = true;
      t.setHp(1);
      addCollider(t.id, t.x, t.z, 1.4, 1.4);
      breakables.push(t);
    }
    Fort.gateMax = Math.round(FORT.gateHp * (1 + 0.12 * Math.max(0, nowWave() - 10)) * Diff.now(nowWave()).hp);
    Fort.gateHp = Fort.gateMax;
    if (animate) {
      riseT = 2.4;
      group.scale.set(1, 0.05, 1);
      Sfx.play('warn', 0.8);
    }
  },

  /** A ram's blow on the gate. */
  batter(dmg: number): void {
    if (Fort.state !== 'standing') return;
    Fort.gateHp -= dmg;
    const x = (Math.random() - 0.5) * 3;
    burst(x, 1.2 + Math.random() * 2, FT.s + 0.6, 0x7a5534, 8, { speed: 4.5, up: 4, size: 0.16 });
    dust(0, FT.s + 1.2, 1.1);
    Sfx.at('crumble', 0, FT.s, 0.7);
    shakeAt(0, FT.s, 0.2, 0.5);
    if (gateDoor) pop(gateDoor, 0.18);
    if (Fort.gateHp <= 0) Fort.breach(true);
  },

  /** The gate gives way: the Warlord comes out to fight (`lord` false: loading a game where he's dead). */
  breach(animate: boolean, lord = true): void {
    if (Fort.state !== 'standing') return;
    Fort.state = 'breached';
    Fort.gateHp = 0;
    removeCollider('mgate');
    if (gateDoor) gateDoor.geometry = Geo.gateWreckGeo();
    gateBar?.hide();
    if (lord) Fort.spawnLord(1);
    if (!animate) return;
    boom(0, 1.6, FT.s, 3, { big: true, color: 0xffb04a, chunks: 26, smoke: 0x9a8e82, scorch: false });
    puff(0, 1.4, FT.s, 0x8a7a6a, { n: 12, spread: 2.6, size: 1.1, life: 1.4, up: 2.2, out: 2, grow: 0.8 });
    text(0, 5.4, FT.s, 'The gate is broken!', 'gold big', 2.2);
    Sfx.at('bigexplode', 0, FT.s, 1);
    hitStop(0.12);
    shakeAt(0, FT.s, 0.6, 0.9);
    if (Math.hypot(hero.x, hero.z - FT.s) < 14) kick(0.6);
    emit('march', 'breach');
  },

  /** The Warlord and his bodyguard come out of the hall (`frac`: his health, loading a game). */
  spawnLord(frac: number): void {
    const w = nowWave();
    const e = Units.spawnEnemy('warlord', MARCH.hall.x, MARCH.hall.z + MARCH.hall.hd + 1.3, w);
    e.maxHp = Math.round(e.maxHp * FORT.lordHp);
    e.hp = e.maxHp * Math.max(0.05, Math.min(1, frac));
    e.dmg *= FORT.lordDmg;
    // He fights in the courtyard and just outside it, and calls no one: his men are here already.
    e.summonT = Infinity;
    e.setGuard(0, FT.s - 3);
    Fort.lord = e;
    const pool = GUARDS[actOf(w) - 1] ?? GUARDS[0];
    const posts = [[-3.6, FT.s - 3.5, 4], [3.6, FT.s - 3.5, 0], [0, FT.s - 5.6, 2]] as const;
    for (const [gx, gz, k] of posts) {
      const b = Units.spawnEnemy(pool[k], gx, gz - 0.8, w);
      b.setGuard(gx, gz);
      guards.push(b);
    }
  },

  /** The Warlord is dead: his men run. */
  lordDown(): void {
    if (Fort.state !== 'breached') return;
    Fort.state = 'fallen';
    Fort.lord = null;
    Fort.routGuards();
  },

  routGuards(): void {
    for (const g of guards) if (g.alive && g.guard) g.rout();
    guards.length = 0;
  },

  /** Top up the garrison posted in front of the gate (each wave, and when the fortress goes up). */
  fillGuards(w: number): void {
    if (Fort.state !== 'standing' && Fort.state !== 'breached') return;
    for (let i = guards.length - 1; i >= 0; i--) if (!guards[i].alive || !guards[i].guard) guards.splice(i, 1);
    const pool = GUARDS[actOf(w) - 1] ?? GUARDS[0];
    const taken = new Set(guards.map((g) => g.guardSlot));
    MARCH.guardPosts.forEach((p, i) => {
      if (taken.has(i)) return;
      // Out through the gate while it stands; once it's broken they're already in the field.
      const e = Units.spawnEnemy(pool[i % pool.length], p.x + (Math.random() - 0.5), FT.s + 1.6, Math.max(1, w));
      e.setGuard(p.x, p.z);
      e.guardSlot = i;
      guards.push(e);
    });
  },

  /** Taken: walls, stockade, gate and towers come down; the hall flies your banner. */
  fall(animate: boolean): void {
    build();
    Fort.state = 'taken';
    group.visible = true;
    group.scale.set(1, 1, 1);
    riseT = 0;
    Fort.routGuards();
    for (const p of pieces) {
      removeCollider(p.id);
      const len = Math.max(p.hw, p.hd) * 2;
      if (animate) {
        for (let k = 0; k < len; k += 6) {
          const along = -len / 2 + k + 3;
          const x = p.hw > p.hd ? p.x + along : p.x;
          const z = p.hw > p.hd ? p.z : p.z + along;
          puff(x, 0.8, z, 0xb8ab98, { n: 1, spread: 1.5, size: 0.7, life: 0.9, up: 1.4, out: 1, grow: 0.5 });
          dust(x, z, 1.4);
        }
      }
      // Leave the stakes where they fell.
      if (p.mesh instanceof THREE.Mesh) p.mesh.geometry = Geo.wreckGeo(len);
    }
    removeCollider('mgate');
    if (gateDoor) gateDoor.geometry = Geo.gateWreckGeo();
    gateBar?.hide();
    for (const t of towers) {
      if (t.alive) t.fall(false);
      const i = breakables.indexOf(t);
      if (i >= 0) breakables.splice(i, 1);
    }
    if (hall) hall.geometry = Geo.hallGeo(true);
    if (banner) banner.geometry = Geo.bannerGeo(true);
    if (animate) {
      ring(0, -70, 0x5fa8ff, 9, 0.9);
      Sfx.at('crumble', 0, FT.s, 1);
      shakeAt(0, -70, 0.4, 0.8);
      scorch(0, FT.s, 3, 0.4, 20);
    }
  },

  update(dt: number): void {
    if (!built) return;
    if (riseT > 0) {
      // Going up out of the ground, with dust all along it.
      riseT -= dt;
      const k = 1 - Math.max(0, riseT) / 2.4;
      group.scale.set(1, 0.05 + 0.95 * (1 - (1 - k) ** 3), 1);
      if (!G.autotest && Math.random() < dt * 14) dust((Math.random() * 2 - 1) * 28, FT.s + 0.8, 1.2);
      if (riseT <= 0) group.scale.set(1, 1, 1);
    }
    for (const t of towers) t.update(dt);
    if (Fort.state === 'standing') gateBar?.set(Fort.gateHp / Fort.gateMax, 0, 5.4, FT.s + 0.4, Fort.gateHp < Fort.gateMax);
    if (Fort.state === 'breached' && Fort.lord && !Fort.lord.alive) {
      // Killed by something other than a blow that fires the boss event (loading never gets here).
      Fort.lordDown();
      emit('march', 'lordDown');
    }
  },

  save(): FortSave {
    return {
      state: Fort.state,
      gate: Fort.state === 'standing' ? +(Fort.gateHp / Fort.gateMax).toFixed(3) : 0,
      towers: towers.map((t) => (t.alive ? +(t.hp / t.maxHp).toFixed(3) : 0)),
      lord: Fort.lord?.alive ? +(Fort.lord.hp / Fort.lord.maxHp).toFixed(3) : 0,
    };
  },

  /** Put the fortress back as it was saved (it has just been raised, without the show). */
  restore(s: FortSave | undefined): void {
    if (!s || Fort.state === 'hidden') return;
    if (s.state === 'standing') Fort.gateHp = Fort.gateMax * Math.max(0.05, Math.min(1, s.gate));
    s.towers.forEach((f, i) => {
      const t = towers[i];
      if (!t) return;
      if (f <= 0) {
        t.fall(false);
        const k = breakables.indexOf(t);
        if (k >= 0) breakables.splice(k, 1);
      } else t.setHp(Math.min(1, f));
    });
    if (s.state === 'breached') {
      Fort.state = 'standing';
      Fort.breach(false);
      if (Fort.lord) Fort.lord.hp = Fort.lord.maxHp * Math.max(0.05, Math.min(1, s.lord || 1));
    } else if (s.state === 'fallen') {
      Fort.state = 'standing';
      Fort.breach(false, false);
      Fort.state = 'fallen';
    }
  },
};

export interface FortSave {
  state: FortState;
  /** Gate health (fraction). */
  gate: number;
  /** Each watchtower's health (0: burnt). */
  towers: number[];
  /** The Warlord's health, if he's out. */
  lord: number;
}
