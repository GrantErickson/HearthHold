/**
 * Your battering ram. Wheeled out in front of the wall, it rolls for the fortress gate only
 * while the hero walks beside it (no orders: you escort it), then batters the gate until it
 * gives. Enemies and the watchtowers go for it like anyone else of yours.
 */
import { scene } from '../engine';
import { G, type DamageKind, type Target } from '../state';
import { unitModel, hitPulse, updateLook, makeMesh, type UnitModel } from '../models';
import * as St from '../structures';
import { escorts } from '../units';
import { hero } from '../hero';
import { Bar, boom, burst, puff, text, dust } from '../fx';
import { Sfx } from '../audio';
import { angleLerp } from '../util';
import { Fort } from './fortress';
import { MARCH } from './layout';
import { pennantGeo } from './models';

export const RAM = {
  hp: 1000,
  speed: 2.6,
  /** It rolls while the hero is this close. */
  escort: 7.5,
  dmg: 200,
  every: 2.2,
};

/** × this per wave past 10, for its health and its blows. */
const grow = (w: number): number => 1 + 0.1 * Math.max(0, w - 10);

export class Ram implements Target {
  readonly isStruct = false;
  readonly hw = 0;
  readonly hd = 0;
  readonly r = 1.1;
  readonly aimY = 1.3;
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

  constructor(x: number, z: number, frac = 1) {
    this.x = x;
    this.z = z;
    const w = Math.max(1, G.wavesCleared + 1);
    this.maxHp = Math.round(RAM.hp * grow(w));
    this.hp = this.maxHp * frac;
    this.m = unitModel('ram', !G.autotest);
    const flag = makeMesh(pennantGeo(), false, false);
    flag.position.set(0.5, 2.5, -0.6);
    this.m.body.add(flag);
    this.m.group.position.set(x, 0, z);
    this.m.group.rotation.y = this.facing;
    if (!G.autotest) scene.add(this.m.group);
    escorts.push(this);
  }

  /** At the gate (it can't get closer than its own width). */
  get atGate(): boolean {
    return Math.hypot(this.x - Fort.gatePoint.x, this.z - Fort.gatePoint.z) < 0.6;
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
    text(this.x, 3, this.z, 'The ram is wrecked!', 'red big', 1.8);
    Sfx.at('crumble', this.x, this.z, 1);
  }

  update(dt: number): void {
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
    const g = Fort.gatePoint;
    if (Fort.state === 'standing' && this.atGate) {
      // Swing, and swing again: the crew keeps at it with or without the hero.
      this.facing = angleLerp(this.facing, Math.PI, Math.min(1, dt * 6));
      this.atkT -= dt;
      if (this.atkT <= 0) {
        this.atkT = RAM.every;
        this.swingT = 0;
      }
      if (this.swingT >= 0.55 && this.swingT - dt / 0.9 < 0.55) Fort.batter(RAM.dmg * grow(G.wavesCleared + 1));
    } else if (Fort.state === 'standing' && this.escorted) {
      let dx = g.x - this.x;
      let dz = g.z - this.z;
      const L = Math.hypot(dx, dz);
      dx /= L;
      dz /= L;
      [dx, dz] = St.steer(this.x, this.z, dx, dz, this.r);
      const step = Math.min(L, RAM.speed * dt);
      this.x += dx * step;
      this.z += dz * step;
      St.pushOut(this, this.r);
      this.facing = angleLerp(this.facing, Math.atan2(dx, dz), Math.min(1, dt * 4));
      this.moving = true;
      if (!G.autotest && Math.random() < dt * 3) dust(this.x - dx * 1.4, this.z - dz * 1.4, 0.6);
    }
    this.m.group.position.set(this.x, 0, this.z);
    this.m.group.rotation.y = this.facing;
    this.m.anim(dt, this.moving, RAM.speed, this.swingT);
    this.bar.set(this.hp / this.maxHp, this.x, 3.4, this.z, true);
  }

  dispose(): void {
    scene.remove(this.m.group);
    this.bar.dispose();
    const i = escorts.indexOf(this);
    if (i >= 0) escorts.splice(i, 1);
  }
}

/** Wheel a new ram out in front of the wall (`quiet`: putting a saved one back). */
export function rollOut(x = MARCH.ramOut.x, z = MARCH.ramOut.z, frac = 1, quiet = false): Ram {
  const r = new Ram(x, z, frac);
  if (!G.autotest && !quiet) {
    puff(x, 0.6, z, 0xd8ccb8, { n: 8, spread: 1.4, size: 0.7, life: 0.8, up: 1, out: 1.6 });
    text(x, 3.2, z, 'Walk beside the ram to roll it north', 'gold', 2.4);
    Sfx.play('build');
  }
  return r;
}
