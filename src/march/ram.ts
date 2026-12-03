/**
 * Your siege engines. Wheeled out in front of the wall, they roll for a fortress only while the
 * hero walks beside them (no orders: you escort them). They keep to the road up the field, round
 * anything in the way (walls, buildings, traps, war camps), and your people step aside for them.
 * Where the road forks, they head for the hold on the hero's side.
 *
 *   Battering ram  batters the gate until it gives (with or without the hero once it's there).
 *   Catapult       stops in range and lobs stones: watchtowers first, then the gate (slower than a
 *                  ram at the gate, but it stays out of the towers' reach).
 *
 * Enemies and the watchtowers go for them like anyone else of yours.
 */
import { scene } from '../engine';
import { G, type DamageKind, type Target } from '../state';
import { unitModel, hitPulse, updateLook, makeMesh, type UnitModel } from '../models';
import * as St from '../structures';
import { escorts, soldiers, rangers } from '../units';
import { hero } from '../hero';
import { Proj } from '../projectiles';
import { Bar, boom, burst, puff, text, dust } from '../fx';
import { Sfx } from '../audio';
import { angleLerp, clamp } from '../util';
import type { Fortress } from './fortress';
import { lineZ } from './layout';
import { pennantGeo } from './models';

export type SiegeKind = 'ram' | 'catapult';

export const RAM = {
  hp: 1000,
  speed: 2.6,
  /** It rolls while the hero is this close. */
  escort: 7.5,
  dmg: 200,
  every: 2.2,
};
export const CATAPULT = {
  hp: 650,
  speed: 2.2,
  /** It stops this far from what it's shooting at. */
  range: 16,
  dmg: 170,
  /** Share of a stone's damage the gate takes (a ram is the gate's real enemy). */
  gateMul: 0.45,
  every: 3.6,
  splash: 2.4,
};

/** × this per wave past 10, for their health and their blows. */
const grow = (w: number): number => 1 + 0.1 * Math.max(0, w - 10);

type Pt = { x: number; z: number };
/** How far along the road ahead an engine steers for (it eases back onto the road from beside it). */
const LOOK = 3;
/** Half the width of a trap it rolls round. */
const TRAP_HALF = 1.7;

/** The road to a hold's gate: up the middle of the field from the wall line, to where it forks short of the fortress, then to the gate. */
function roadTo(t: Fortress): Pt[] {
  const h = t.hold;
  return [{ x: 0, z: lineZ(h.region - 1) }, { x: 0, z: h.s + 8 }, t.gatePoint];
}

/** The point `look` further along a path than the point on it nearest (x, z). */
function ahead(path: Pt[], x: number, z: number, look: number): Pt {
  let bd = Infinity;
  let bi = 1;
  let bt = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const L2 = dx * dx + dz * dz;
    const t = L2 > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / L2, 0, 1) : 1;
    const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
    if (d < bd) {
      bd = d;
      bi = i;
      bt = t;
    }
  }
  let rem = look;
  for (let i = bi, t = bt; i < path.length; i++, t = 0) {
    const a = path[i - 1];
    const b = path[i];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const left = len * (1 - t);
    if (rem <= left || i === path.length - 1) {
      const k = len > 0 ? Math.min(1, t + rem / len) : 1;
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
    }
    rem -= left;
  }
  return path[path.length - 1];
}

/** Turn a heading round a built trap just ahead (it would roll over the spikes), to the side away from its middle. */
function steerTraps(x: number, z: number, dx: number, dz: number, r: number): [number, number] {
  const ax = x + dx * 1.8;
  const az = z + dz * 1.8;
  for (const t of St.traps) {
    if (Math.abs(ax - t.x) >= TRAP_HALF + r || Math.abs(az - t.z) >= TRAP_HALF + r) continue;
    const lx = -dz;
    const lz = dx;
    const side = (t.x - x) * lx + (t.z - z) * lz > 0 ? -1 : 1;
    const nx = dx * 0.35 + lx * side;
    const nz = dz * 0.35 + lz * side;
    const L = Math.hypot(nx, nz) || 1;
    return [nx / L, nz / L];
  }
  return [dx, dz];
}

/** Off a built trap, the shorter way. */
function pushOffTraps(e: Pt, r: number): void {
  for (const t of St.traps) {
    const dx = e.x - t.x;
    const dz = e.z - t.z;
    const px = TRAP_HALF + r - Math.abs(dx);
    const pz = TRAP_HALF + r - Math.abs(dz);
    if (px <= 0 || pz <= 0) continue;
    if (px < pz) e.x += px * (dx >= 0 ? 1 : -1);
    else e.z += pz * (dz >= 0 ? 1 : -1);
  }
}

export class Siege implements Target {
  readonly isStruct = false;
  readonly hw = 0;
  readonly hd = 0;
  readonly r: number;
  readonly aimY = 1.3;
  /** The watchtowers let siege engines damage them (fortress.ts). */
  readonly siege = true;
  readonly kind: SiegeKind;
  alive = true;
  removed = false;
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  facing = Math.PI;
  moving = false;
  swingT = 1;
  atkT = 1;
  deathT = 0;
  m: UnitModel;
  bar = new Bar(1.8, 0x5fd35f, 0.16);
  /** The hold it's making for. */
  target: Fortress | null = null;
  private forts: () => Fortress[];
  /** Stones in the air: when and where they land, and on what. */
  private stones: { t: number; hit: () => void }[] = [];

  constructor(kind: SiegeKind, x: number, z: number, forts: () => Fortress[], frac = 1) {
    this.kind = kind;
    this.forts = forts;
    this.x = x;
    this.z = z;
    this.r = kind === 'ram' ? 1.1 : 1.2;
    const w = Math.max(1, G.wavesCleared + 1);
    this.maxHp = Math.round((kind === 'ram' ? RAM.hp : CATAPULT.hp) * grow(w));
    this.hp = this.maxHp * frac;
    this.m = unitModel(kind === 'ram' ? 'ram' : 'trebuchet', !G.autotest);
    if (kind === 'catapult') this.m.group.scale.setScalar(0.85);
    const flag = makeMesh(pennantGeo(), false, false);
    flag.position.set(0.5, kind === 'ram' ? 2.5 : 3.1, -0.6);
    this.m.body.add(flag);
    this.m.group.position.set(x, 0, z);
    this.m.group.rotation.y = this.facing;
    if (!G.autotest) scene.add(this.m.group);
    escorts.push(this);
  }

  /** At the gate (it can't get closer than its own width). */
  get atGate(): boolean {
    const t = this.target;
    return !!t && t.state === 'standing' && Math.hypot(this.x - t.gatePoint.x, this.z - t.gatePoint.z) < 0.6;
  }

  get escorted(): boolean {
    return hero.alive && Math.hypot(hero.x - this.x, hero.z - this.z) < RAM.escort;
  }

  damage(amount: number, kind: DamageKind): void {
    if (!this.alive) return;
    this.hp -= amount * (kind === 'arrow' ? 0.6 : 1);
    hitPulse(this.m, 0.5);
    if (this.hp <= 0) this.die();
  }

  private die(): void {
    this.alive = false;
    this.hp = 0;
    this.bar.hide();
    boom(this.x, 1, this.z, 1.8, { color: 0xffb04a, chunks: 16, smoke: 0x8a7a6a });
    burst(this.x, 1.2, this.z, 0x7a5232, 14, { speed: 5, up: 5, size: 0.2 });
    text(this.x, 3, this.z, this.kind === 'ram' ? 'The ram is wrecked!' : 'The catapult is wrecked!', 'red big', 1.8);
    Sfx.at('crumble', this.x, this.z, 1);
  }

  /** The standing hold to go for: the one it's at, else the one on the hero's side. */
  private pick(): void {
    if (this.atGate) return;
    let best: Fortress | null = null;
    let bd = Infinity;
    for (const f of this.forts()) {
      if (f.state !== 'standing') continue;
      const d = Math.abs(f.gatePoint.x - (this.escorted ? hero.x : this.x));
      if (d < bd) {
        bd = d;
        best = f;
      }
    }
    this.target = best;
  }

  /** A catapult's mark in range: a watchtower, else the gate. */
  private mark(): { x: number; z: number; hit: (dmg: number) => void } | null {
    const t = this.target;
    if (!t || t.state !== 'standing') return null;
    let tower = null;
    let bd = CATAPULT.range;
    for (const f of this.forts()) {
      for (const tw of f.towers) {
        if (!tw.alive) continue;
        const d = Math.hypot(tw.x - this.x, tw.z - this.z);
        if (d < bd) {
          bd = d;
          tower = tw;
        }
      }
    }
    if (tower) {
      const tw = tower;
      return { x: tw.x, z: tw.z, hit: (dmg) => tw.damage(dmg, 'splash', this) };
    }
    const g = t.gatePoint;
    if (Math.hypot(g.x - this.x, g.z - this.z) <= CATAPULT.range) return { x: g.x, z: g.z - 1.2, hit: (dmg) => t.batter(dmg * CATAPULT.gateMul) };
    return null;
  }

  /** Roll along the road toward t's gate, stopping `stopAt` short of it. */
  private roll(dt: number, t: Fortress, stopAt: number): void {
    const g = t.gatePoint;
    const L = Math.hypot(g.x - this.x, g.z - this.z);
    if (L <= stopAt) return;
    const c = ahead(roadTo(t), this.x, this.z, LOOK);
    let dx = c.x - this.x;
    let dz = c.z - this.z;
    const cl = Math.hypot(dx, dz);
    if (cl < 1e-4) return;
    dx /= cl;
    dz /= cl;
    // Round what's in the way: buildings and camps (not the gate it's making for), walls, traps.
    [dx, dz] = St.steer(this.x, this.z, dx, dz, this.r, `m${t.id}-gate`);
    [dx, dz] = St.steerWalls(this.x, this.z, dx, dz, this.r);
    [dx, dz] = steerTraps(this.x, this.z, dx, dz, this.r);
    const speed = this.kind === 'ram' ? RAM.speed : CATAPULT.speed;
    const step = Math.min(L - stopAt, speed * dt);
    this.x += dx * step;
    this.z += dz * step;
    St.pushOutWalls(this, this.r);
    pushOffTraps(this, this.r);
    St.pushOut(this, this.r);
    this.facing = angleLerp(this.facing, Math.atan2(dx, dz), Math.min(1, dt * 4));
    this.moving = true;
    if (!G.autotest && Math.random() < dt * 3) dust(this.x - dx * 1.4, this.z - dz * 1.4, 0.6);
  }

  /** The hero and your soldiers step aside: nobody of yours stands inside it. */
  private makeRoom(): void {
    const shove = (u: { x: number; z: number; r: number }) => {
      const dx = u.x - this.x;
      const dz = u.z - this.z;
      const rr = u.r + this.r;
      const d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr) return;
      const d = Math.sqrt(d2);
      if (d < 1e-4) {
        u.x += rr;
        return;
      }
      u.x = this.x + (dx / d) * rr;
      u.z = this.z + (dz / d) * rr;
    };
    if (hero.alive) shove(hero);
    for (const s of soldiers) if (s.alive && s.y <= 0.05) shove(s);
    for (const s of rangers) if (s.alive && s.y <= 0.05) shove(s);
  }

  update(dt: number): void {
    for (let i = this.stones.length - 1; i >= 0; i--) {
      const s = this.stones[i];
      s.t -= dt;
      if (s.t <= 0) {
        s.hit();
        this.stones.splice(i, 1);
      }
    }
    if (!this.alive) {
      this.deathT += dt;
      this.m.group.scale.set(1 + this.deathT, Math.max(0.05, 1 - this.deathT * 2), 1 + this.deathT);
      if (this.deathT > 0.5) {
        if (!G.autotest) puff(this.x, 0.5, this.z, 0x9a8e82, { n: 6, spread: 1.2, size: 0.7, life: 0.8, up: 1, out: 1.5 });
        this.removed = true;
      }
      return;
    }
    updateLook(this.m, dt, null, G.time);
    this.moving = false;
    this.swingT += dt / 0.9;
    this.atkT -= dt;
    this.pick();
    const t = this.target;
    const w = G.wavesCleared + 1;
    if (this.kind === 'ram') {
      if (t && this.atGate) {
        // Swing, and swing again: the crew keeps at it with or without the hero.
        this.facing = angleLerp(this.facing, Math.PI, Math.min(1, dt * 6));
        if (this.atkT <= 0) {
          this.atkT = RAM.every;
          this.swingT = 0;
        }
        if (this.swingT >= 0.55 && this.swingT - dt / 0.9 < 0.55) t.batter(RAM.dmg * grow(w));
      } else if (t && this.escorted) this.roll(dt, t, 0);
    } else {
      const m = this.mark();
      if (m) {
        this.facing = angleLerp(this.facing, Math.atan2(m.x - this.x, m.z - this.z), Math.min(1, dt * 4));
        if (this.atkT <= 0) {
          this.atkT = CATAPULT.every;
          this.swingT = 0;
          const T = 1.1;
          const dmg = CATAPULT.dmg * grow(w);
          // The stone crushes whoever is standing where it lands, too.
          Proj.boulder(this.x, 2.6, this.z, m.x, m.z, dmg * 0.4, CATAPULT.splash, T, false, false);
          this.stones.push({ t: T, hit: () => m.hit(dmg) });
          Sfx.at('launch', this.x, this.z, 0.8);
        }
      } else if (t && this.escorted) this.roll(dt, t, CATAPULT.range - 1.5);
    }
    this.makeRoom();
    this.m.group.position.set(this.x, 0, this.z);
    this.m.group.rotation.y = this.facing;
    this.m.anim(dt, this.moving, this.kind === 'ram' ? RAM.speed : CATAPULT.speed, this.swingT);
    this.bar.set(this.hp / this.maxHp, this.x, this.kind === 'ram' ? 3.4 : 4.2, this.z, true);
  }

  dispose(): void {
    scene.remove(this.m.group);
    this.bar.dispose();
    const i = escorts.indexOf(this);
    if (i >= 0) escorts.splice(i, 1);
  }
}

/** Wheel a new siege engine out in front of the wall (`quiet`: putting a saved one back). */
export function rollOut(kind: SiegeKind, x: number, z: number, forts: () => Fortress[], frac = 1, quiet = false): Siege {
  const r = new Siege(kind, x, z, forts, frac);
  if (!G.autotest && !quiet) {
    puff(x, 0.6, z, 0xd8ccb8, { n: 8, spread: 1.4, size: 0.7, life: 0.8, up: 1, out: 1.6 });
    text(x, 3.2, z, kind === 'ram' ? 'Walk beside the ram to roll it north' : 'Walk beside the catapult to roll it in range', 'gold', 2.4);
    Sfx.play('build');
  }
  return r;
}

