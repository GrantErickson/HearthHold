import * as THREE from 'three';
import { scene } from './engine';
import {
  CFG, AFFIXES, MODS, hpScale, bossScale, dmgScale, coinScale, xpScale, marchScale, type EnemyDef,
} from './config';
import { G, type DamageKind, type EnemyType, type ResType, type Target } from './state';
import { unitModel, setModelMat, hitPulse, updateLook, itemGeo, ITEM_H, makeMesh, Mat, U, wallTopY, type UnitModel } from './models';
import * as St from './structures';
import { hero, heroSlow, heroStun } from './hero';
import { World, type ResNode } from './world';
import { Bar, burst, dropCoins, text, ring, beam, boom, poof, impact, dust, spark, shatter, warnCircle, hitStop, shakeAt, kick, scorch } from './fx';
import { Sfx } from './audio';
import { Proj } from './projectiles';
import { Stat, gainXp } from './progress';
import { emit } from './events';
import { aimPoint, angleLerp, clamp, surfDist } from './util';
import { CampFx, campNear, type Breakable } from './camps';
import { Diff } from './difficulty';
import { L, wallPoint, outFacing, type PostDef } from './layout';
import { Nav, type Goal } from './nav';
import { Hooks } from './hooks';

const MAP = CFG.map;
/** Enemy damage for a wave at the current difficulty. */
const foeDmg = (w: number): number => dmgScale(w) * Diff.now(w).dmg;
const PHYSICAL = new Set<DamageKind>(['melee', 'arrow', 'splash', 'pierce']);

/** Impact star colour per damage type (splash gets its own explosion instead). */
const HIT_COLOR: Partial<Record<DamageKind, number>> = {
  melee: 0xfff4d0,
  arrow: 0xfff0c0,
  pierce: 0xfff0c0,
  magic: 0xe0a8ff,
  fire: 0xffa040,
  holy: 0xffe27a,
};

/**
 * Cartoon knock-out: squash flat, spring up with a spin, then vanish in a puff.
 * Returns true when the unit can be removed.
 */
function cartoonDeath(m: UnitModel, t: number, x: number, z: number, scale: number, smoke: number): boolean {
  const g = m.group;
  const b = m.body;
  if (t < 0.12) {
    const k = t / 0.12;
    b.scale.set(1 + 0.35 * k, 1 - 0.45 * k, 1 + 0.35 * k);
  } else if (t < 0.38) {
    const k = (t - 0.12) / 0.26;
    b.scale.set(1.35 - 0.6 * k, 0.55 + 0.6 * k, 1.35 - 0.6 * k);
    g.position.y = Math.sin(k * Math.PI) * 0.7 * scale;
    g.rotation.y += 0.35;
  } else {
    poof(x, 0.8 * scale, z, scale, smoke);
    g.visible = false;
    return true;
  }
  return false;
}

function structId(t: Target): string | undefined {
  return t.isStruct ? (t as St.Structure).id : undefined;
}

/** Status effects shared by everything that can be slowed or stunned. */
interface Statused {
  slowT: number;
  slowAmt: number;
  stunT: number;
}
export function applySlow(u: Statused & { slowImmune?: boolean }, amount: number, dur: number): void {
  if (u.slowImmune) return;
  u.slowAmt = Math.max(u.slowT > 0 ? u.slowAmt : 0, amount);
  u.slowT = Math.max(u.slowT, dur);
}

const ringGeo = new THREE.RingGeometry(0.75, 1, 28).rotateX(-Math.PI / 2);
const ringMats = new Map<number, THREE.MeshBasicMaterial>();
function ringMat(c: number): THREE.MeshBasicMaterial {
  let m = ringMats.get(c);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    ringMats.set(c, m);
  }
  return m;
}

/** Magic ward bubble: only the hero's blows can break it. */
const wardGeo = new THREE.IcosahedronGeometry(1, 2);
const WARD_COLOR = 0xb98aff;
const wardMat = new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color(WARD_COLOR) }, uTime: U.uTime },
  vertexShader: /* glsl */ `
    varying vec3 vN;
    varying vec3 vV;
    varying vec3 vP;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vN = normalize(mat3(modelMatrix) * normal);
      vV = normalize(cameraPosition - wp.xyz);
      vP = position;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uColor;
    uniform float uTime;
    varying vec3 vN;
    varying vec3 vV;
    varying vec3 vP;
    void main() {
      float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
      f = pow(f, 1.8);
      float band = smoothstep(0.86, 1.0, fract(vP.y * 3.0 - uTime * 0.8)) * 0.6;
      gl_FragColor = vec4(uColor * (0.1 + f * 1.4 + band * (0.3 + f)), 1.0);
    }`,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
});
export const wardMaterial = (): THREE.Material => wardMat;

/** Seconds before an elite's ward fades by itself (bosses keep theirs). */
const WARD_FADE = 45;

/** Seconds a climber needs to get over a wall. */
const CLIMB_TIME = { scaler: 1.5, thief: 1.0 } as Record<string, number>;

/** A fixed point that units can walk to (thieves' treasury and escape). */
function point(x: number, z: number): Target {
  return { x, z, r: 0, hw: 0, hd: 0, alive: true, isStruct: false, damage: () => undefined };
}

// ───────────────────────────── Enemies ─────────────────────────────

export interface SpawnOpts {
  champion?: boolean;
  affix?: string | null;
  summoned?: boolean;
}

export class Enemy implements Target {
  readonly isStruct = false;
  readonly hw = 0;
  readonly hd = 0;
  alive = true;
  removed = false;
  type: EnemyType;
  d: EnemyDef;
  x: number;
  z: number;
  r: number;
  vx = 0;
  vz = 0;
  hp: number;
  maxHp: number;
  dmg: number;
  coins: number;
  xp: number;
  speed: number;
  scale: number;
  armor: number;
  interval: number;
  atkT: number;
  retargetT = 0;
  target: Target | null = null;
  swingT = 1;
  flashT = 0;
  flashCd = 0;
  deathT = 0;
  poofed = false;
  summonT: number;
  healT: number;
  slamT: number;
  novaT: number;
  lobT: number;
  shieldT: number;
  chargeT = 0;
  chargeCd = 3;
  shieldHp = 0;
  shieldMax = 1;
  facing = 0;
  moving = false;
  flying: boolean;
  flyH: number;
  aimY: number;
  slowT = 0;
  slowAmt = 0;
  burnT = 0;
  burnDps = 0;
  stunT = 0;
  slowImmune: boolean;
  enraged = false;
  champion: boolean;
  affix: string | null;
  summoned: boolean;
  heroHit = false;
  exploded = false;
  wave: number;
  m: UnitModel;
  bar: Bar;
  aura: THREE.Mesh | null = null;
  /** Knock-back velocity. */
  kx = 0;
  kz = 0;
  /** Blown into the air by the blow that killed it. */
  launch: { vx: number; vy: number; vz: number; y: number; spin: number } | null = null;
  /** Wall climbing: seconds left, total, height, and across which axis from where to where. */
  climbT = 0;
  climbDur = 1;
  climbH = 3;
  climbAlongZ = true;
  climb0 = 0;
  climb1 = 0;
  /** Rising out of a tunnel. */
  emergeT = 0;
  /** Thieves: coins carried, and whether they're running for it. */
  loot = 0;
  fleeing = false;
  goal: Target | null = null;
  /** Hero hits needed to break the ward (0 = no ward). */
  wardHits = 0;
  wardMax = 0;
  wardPhase = 0;
  wardPhases: number[] = [];
  ward: THREE.Mesh | null = null;
  /** Takes extra damage after its ward was shattered. */
  vulnT = 0;
  /** Seconds the current ward has held (an elite's fades in the end; a boss's never does). */
  wardT = 0;
  /** Boss slam wind-up. */
  slamWind = 0;
  stepT = 0;
  /** Camp guard: holds this spot and only fights whoever comes close. */
  guard: Target | null = null;
  guardSlot = -1;
  /** Fled when its camp fell: runs off the north edge. */
  routed = false;

  constructor(type: EnemyType, x: number, z: number, wave: number, o: SpawnOpts = {}) {
    this.type = type;
    this.wave = wave;
    const d = (this.d = CFG.enemies[type]);
    const mod = MODS[G.mod];
    this.champion = !!o.champion;
    this.affix = o.affix ?? null;
    this.summoned = !!o.summoned;
    this.x = x;
    this.z = z;
    const elite = this.affix ? 1 : 0;
    const champ = this.champion;
    this.r = d.r * (champ ? 1.35 : 1);
    let hp = d.hp * (d.boss ? bossScale(wave) : hpScale(wave)) * (mod?.hp ?? 1) * Diff.now(wave).hp;
    if (champ) hp *= 8;
    if (this.affix === 'armored') hp *= 1.4;
    if (this.affix === 'vampiric') hp *= 1.2;
    if (elite) hp *= 1.5;
    this.hp = this.maxHp = Math.round(hp);
    const armorScale = 1 + 0.02 * (wave - 1);
    this.armor = ((d.armor ?? 0) + (mod?.armor ?? 0) + (this.affix === 'armored' ? 3 : 0)) * armorScale;
    this.dmg = d.dmg * foeDmg(wave) * (champ ? 2 : 1) * (elite ? 1.2 : 1);
    const coinMul = (mod?.coins ?? 1) * (elite ? 2.5 : 1) * (champ ? 10 : 1) * (this.summoned ? 0.5 : 1);
    this.coins = d.coins * coinScale(wave) * coinMul;
    this.xp = d.xp * xpScale(wave) * (elite ? 2.5 : 1) * (champ ? 8 : 1) * (this.summoned ? 0.5 : 1);
    this.speed = d.speed * (0.9 + Math.random() * 0.2) * (mod?.speed ?? 1) * (this.affix === 'swift' ? 1.45 : 1) * Stat.enemySpeedMul() * (champ ? 0.9 : 1) * marchScale(wave) * Diff.now(wave).speed;
    this.interval = d.interval;
    this.scale = d.scale * (champ ? 1.45 : 1) * (elite ? 1.12 : 1);
    this.slowImmune = !!d.slowImmune || !!d.boss;
    this.atkT = Math.random() * 0.5;
    this.summonT = d.summon ? d.summon.every * (0.5 + Math.random() * 0.5) : 0;
    this.healT = d.heal ? d.heal.every : 0;
    this.slamT = d.slam ? d.slam.every * 0.6 : 0;
    this.novaT = d.nova ? d.nova.every * 0.5 : 0;
    this.lobT = d.lob ? d.lob.every * 0.5 : 0;
    this.shieldT = d.shield ? d.shield.every * 0.4 : 0;
    if (this.affix === 'shielded') {
      this.shieldHp = this.shieldMax = this.maxHp * 0.6;
    }
    this.flying = !!d.flying;
    this.flyH = d.flying ? (type === 'dragon' ? 4.6 : type === 'drake' ? 3.2 : 2.4) : 0;
    this.aimY = this.flyH + 1.1 * Math.min(2, this.scale);
    this.m = unitModel(type, !G.autotest);
    this.m.group.scale.setScalar(this.scale);
    this.m.group.position.set(x, this.flyH, z);
    if (!G.autotest) scene.add(this.m.group);
    const big = !!d.boss || champ;
    this.bar = new Bar(big ? 2.2 : 0.9, champ ? 0xf2a23a : 0xe0453a, big ? 0.2 : 0.12);
    const auraColor = champ ? 0xffc83a : this.affix ? AFFIXES[this.affix].color : 0;
    if (auraColor && !G.autotest) {
      this.aura = new THREE.Mesh(ringGeo, ringMat(auraColor));
      this.aura.scale.setScalar((this.r * 1.8) / this.scale);
      this.aura.position.y = 0.08 / this.scale;
      this.aura.renderOrder = 7;
      this.m.group.add(this.aura);
    }
    if (this.affix === 'warded') this.raiseWard(1, false);
    // From Act III on, bosses and champions the hero can reach raise wards as they weaken.
    if (this.flyH <= 4 && !d.siege) {
      if (d.boss && wave >= 40) this.wardPhases = wave >= 70 ? [0.66, 0.33] : [0.5];
      else if (champ && wave >= 45) this.wardPhases = [0.5];
    }
    if (d.thief) this.goal = point(0, 0);
  }

  get isBoss(): boolean {
    return !!this.d.boss || this.champion;
  }

  get title(): string {
    if (this.champion) return `${this.d.name} Champion`;
    if (this.affix) return `${AFFIXES[this.affix].name} ${this.d.name}`;
    return this.d.name;
  }

  /** Counts toward clearing the wave (camp guards and routed enemies don't). */
  get hostile(): boolean {
    return this.alive && !this.guard && !this.routed;
  }

  setGuard(x: number, z: number): void {
    this.guard = point(x, z);
  }

  /** The camp fell: run for the hills. */
  rout(): void {
    this.guard = null;
    this.routed = true;
    this.goal = point(clamp(this.x + (Math.random() - 0.5) * 10, MAP.minX + 2, MAP.maxX - 2), MAP.spawnZ - 3);
    this.speed *= 1.25;
    this.retargetT = 0;
    if (Math.random() < 0.5) text(this.x, 2.4 * this.scale, this.z, 'Run!', 'xp', 0.9);
  }

  /** Throw up a ward that only the hero can break. */
  raiseWard(hits: number, announce = true): void {
    this.wardHits = this.wardMax = hits;
    this.wardT = 0;
    if (!G.autotest) {
      if (!this.ward) {
        this.ward = new THREE.Mesh(wardGeo, wardMat);
        this.ward.renderOrder = 18;
        this.m.group.add(this.ward);
      }
      const big = this.isBoss ? 1.25 : 1;
      this.ward.scale.set(0.95 * big, 1.25 * big, 0.95 * big);
      this.ward.position.y = 1.05 + (this.d.model === 'mammoth' ? 1.4 : 0);
      this.ward.visible = true;
    }
    if (announce) {
      ring(this.x, this.z, WARD_COLOR, 4 * Math.min(2, this.scale), 0.7);
      burst(this.x, 1.6 * this.scale, this.z, WARD_COLOR, 20, { glow: true, speed: 4, up: 4 });
      text(this.x, 3.4 * Math.min(2, this.scale), this.z, 'Warded! Strike it yourself!', 'xp big', 1.8);
      Sfx.at('magic', this.x, this.z, 1);
      Sfx.play('warn', 0.8);
      emit('threat', { kind: 'ward', e: this });
    }
  }

  private breakWard(): void {
    this.wardHits = 0;
    if (this.ward) this.ward.visible = false;
    const y = 1.2 * Math.min(2.4, this.scale) + this.flyH;
    shatter(this.x, y, this.z, Math.min(2.4, this.scale), 0xc8a8ff);
    Sfx.at('shatter', this.x, this.z, 1);
    hitStop(this.isBoss ? 0.14 : 0.06);
    shakeAt(this.x, this.z, this.isBoss ? 0.45 : 0.15);
    if (this.isBoss) {
      kick(0.6);
      this.stunT = Math.max(this.stunT, 2.5);
      this.vulnT = 6;
      this.slamWind = 0;
      text(this.x, 3.6 * Math.min(2, this.scale), this.z, 'Ward shattered! Weak point exposed!', 'gold big', 1.8);
    } else text(this.x, 2.6 * this.scale, this.z, 'Shattered!', 'gold', 1);
  }

  /** Shoved away from a blow. Dead small enemies get launched into the air instead. */
  knock(fx: number, fz: number, power: number): void {
    if (this.d.siege || this.climbT > 0 || this.emergeT > 0 || power <= 0) return;
    let dx = this.x - fx;
    let dz = this.z - fz;
    const L = Math.hypot(dx, dz);
    if (L < 0.01) {
      const a = Math.random() * Math.PI * 2;
      dx = Math.cos(a);
      dz = Math.sin(a);
    } else {
      dx /= L;
      dz /= L;
    }
    if (!this.alive) {
      if (this.exploded || this.isBoss || this.launch || this.flying || this.deathT > 0.05 || power < 4 || this.scale > 1.6) return;
      const out = 2 + power * 0.45;
      this.launch = { vx: dx * out, vy: 6.5 + power * 0.35 + Math.random() * 2.5, vz: dz * out, y: 0, spin: (Math.random() - 0.5) * 16 };
      if (Math.random() < 0.4) Sfx.at('launch', this.x, this.z, 0.7);
      return;
    }
    let k = power;
    if (this.isBoss) k *= 0.1;
    else if (this.scale > 1.6 || this.d.model === 'mammoth') k *= 0.3;
    else if (this.flying) k *= 0.6;
    this.kx += dx * k;
    this.kz += dz * k;
  }

  /** Raw HP loss without hit flash (burning, shields). */
  private lose(amount: number): void {
    if (this.wardHits > 0) return;
    const phase = this.wardPhases[this.wardPhase];
    if (phase !== undefined && (this.hp - amount) / this.maxHp < phase) {
      // Never skip past a ward phase, however hard the hit.
      this.hp = this.maxHp * phase;
      this.wardPhase++;
      this.raiseWard(Math.max(1, Math.round((this.d.boss ? 3 + Math.floor(this.wave / 30) : 2) * Diff.now(this.wave).ward)));
      return;
    }
    if (this.shieldHp > 0) {
      const a = Math.min(this.shieldHp, amount);
      this.shieldHp -= a;
      amount -= a;
      if (this.shieldHp <= 0) burst(this.x, 1.2 * this.scale + this.flyH, this.z, 0x8fb4ff, 10, { glow: true, speed: 4, up: 2 });
    }
    this.hp -= amount;
    if (this.d.enrage && !this.enraged && this.hp < this.maxHp * 0.5) {
      this.enraged = true;
      this.speed *= 1.45;
      this.interval *= 0.65;
      text(this.x, 3 * this.scale, this.z, this.isBoss ? `${this.d.name} is enraged!` : 'Enraged!', 'red', 1.4);
      burst(this.x, 1.2 * this.scale, this.z, 0xff3a2a, 14, { glow: true, speed: 4, up: 3 });
      if (this.isBoss) Sfx.at('roar', this.x, this.z, 0.8);
    }
    if (this.hp <= 0) this.die();
  }

  damage(amount: number, kind: DamageKind, src?: unknown): void {
    if (!this.alive) return;
    const d = this.d;
    if (kind === 'arrow' && d.arrowResist) amount *= d.arrowResist;
    if (kind === 'splash' && d.splashResist) amount *= d.splashResist;
    if (d.ethereal && PHYSICAL.has(kind)) amount *= 0.5;
    if (d.undead && kind === 'holy') amount *= 2;
    if (this.armor > 0 && PHYSICAL.has(kind)) amount = Math.max(amount * 0.25, amount - this.armor);
    if (src === hero) this.heroHit = true;
    const big = this.isBoss || this.scale > 1.6;
    if (this.wardHits > 0) {
      const y = 1.2 * Math.min(2.4, this.scale) + this.flyH;
      if (src !== hero) {
        // Towers and troops just bounce off.
        if (this.flashCd <= 0) {
          this.flashCd = 0.18;
          spark(this.x + (Math.random() - 0.5) * 0.8, y + (Math.random() - 0.5) * 0.6, this.z + 0.5, 0xd8c0ff, 0.7, 0.2);
          Sfx.at('ward', this.x, this.z, 0.5);
        }
        return;
      }
      this.wardHits--;
      if (this.wardHits > 0) {
        hitPulse(this.m, big ? 0.3 : 1);
        impact(this.x, y, this.z + 0.4, 0xd8c0ff, true, this.x - hero.x, this.z - hero.z);
        text(this.x, y + 1.4, this.z, `Ward ${this.wardHits}`, 'xp', 0.6);
        Sfx.at('clang', this.x, this.z, 0.9);
        return;
      }
      this.breakWard();
    }
    if (this.vulnT > 0) amount *= 1.5;
    // A squash and a soft glow; big enemies that are hit constantly react less.
    hitPulse(this.m, big ? 0.22 : 1);
    if (this.flashCd <= 0) {
      this.flashCd = big ? 0.3 : 0.12;
      const c = HIT_COLOR[kind];
      const fromHero = src === hero;
      if (c) impact(this.x + (Math.random() - 0.5) * 0.4 * this.scale, (this.aimY ?? 1.1) + (Math.random() - 0.3) * 0.4 * this.scale, this.z + 0.3, c, kind === 'melee' || kind === 'pierce', fromHero ? this.x - hero.x : undefined, fromHero ? this.z - hero.z : undefined);
    }
    this.lose(amount);
  }

  burn(dps: number, dur: number): void {
    if (!this.alive) return;
    this.burnDps = Math.max(this.burnT > 0 ? this.burnDps : 0, dps);
    this.burnT = Math.max(this.burnT, dur);
  }

  private die(): void {
    this.alive = false;
    this.hp = 0;
    this.deathT = 0;
    this.bar.hide();
    setModelMat(this.m, null);
    if (this.aura) this.aura.visible = false;
    if (this.ward) this.ward.visible = false;
    if (this.exploded) return;
    G.stats.kills++;
    if (this.loot > 0) {
      dropCoins(this.x, this.z, this.loot);
      text(this.x, 2.6, this.z, `Recovered ${Math.round(this.loot)}!`, 'gold', 1.4);
      emit('threat', { kind: 'recovered', amount: this.loot });
      this.loot = 0;
    }
    dropCoins(this.x, this.z, this.coins * Stat.killCoinMul() + Stat.killCoinFlat());
    gainXp(this.xp * (this.heroHit ? 1.5 : 1));
    if (this.d.undead) burst(this.x, 1 + this.flyH, this.z, 0x9affc8, 8, { speed: 2, up: 3, glow: true });
    Sfx.at('die', this.x, this.z);
    if (this.d.bomb) explode(this.x, this.z, this.d.bomb.radius, this.dmg + this.d.bomb.dmg * dmgScale(this.wave) * 0.6, 'enemies');
    if (this.affix === 'explosive') explode(this.x, this.z, 2.6, 30 * foeDmg(this.wave), 'defenders');
    if (this.isBoss) {
      G.shake = Math.max(G.shake, 0.6);
      hitStop(0.2);
      kick(0.7);
      text(this.x, 3.5 + this.flyH, this.z, `${this.title} defeated!`, 'gold big', 2);
      burst(this.x, 1.5 + this.flyH, this.z, 0xffd54a, 30, { glow: true, speed: 7, up: 6, life: 1 });
      ring(this.x, this.z, 0xffd54a, 7, 0.8);
      if (this.d.boss) {
        G.stats.bosses++;
        emit('bossKilled', this);
      }
    }
  }

  /** Units that enemies can fight. */
  private pickTarget(): void {
    const d = this.d;
    if (this.routed && this.goal) {
      this.target = this.goal;
      return;
    }
    if (this.guard) {
      // Guard the camp: chase off whoever comes near, otherwise hold the post.
      const g = this.guard;
      let best: Target | null = null;
      let bd = d.ranged ? d.range + 2 : 9;
      for (const t of defenders()) {
        if (!t.alive || Math.hypot(t.x - g.x, t.z - g.z) > 10) continue;
        const dist = surfDist(this.x, this.z, this.r, t);
        if (dist < bd) {
          bd = dist;
          best = t;
        }
      }
      this.target = best ?? g;
      return;
    }
    if (d.thief && this.goal) {
      if (this.fleeing) {
        this.goal.x = clamp(this.goal.x, MAP.minX + 2, MAP.maxX - 2);
        this.goal.z = MAP.spawnZ - 3;
      } else {
        const t = St.treasury();
        this.goal.x = t.x;
        this.goal.z = t.z;
      }
      this.target = this.goal;
      return;
    }
    if (d.siege) {
      this.target = this.siegeTarget();
      return;
    }
    if (d.hunter) {
      this.target = St.nearestStructure(this.x, this.z, 60, false) ?? St.seat();
      return;
    }
    const passWalls = this.flying || !!d.ethereal;
    let best: Target | null = null;
    let bd = d.ranged ? d.range : this.flying ? 6 : 4.5;
    for (const t of defenders()) {
      if (!t.alive) continue;
      const dist = surfDist(this.x, this.z, this.r, t);
      if (dist >= bd) continue;
      if (!d.ranged && !passWalls && St.wallBetween(this.x, this.z, t.x, t.z)) continue;
      bd = dist;
      best = t;
    }
    if (!best) {
      bd = d.ranged ? d.range : 6;
      for (const t of St.attackables()) {
        const dist = surfDist(this.x, this.z, this.r, t);
        if (dist >= bd) continue;
        const [ax, az] = aimPoint(this.x, this.z, t);
        if (!d.ranged && !passWalls && St.wallBetween(this.x, this.z, ax, az)) continue;
        bd = dist;
        best = t;
      }
    }
    this.target = best ?? St.seat();
  }

  private siegeTarget(): Target {
    if (L.depth(this.x, this.z) < 0) {
      // Out on the field: the wall straight in front. Trebuchets lob at the stretch on the way to the keep.
      const seg = this.type === 'trebuchet' ? St.wallBetween(this.x, this.z, ...aimPoint(this.x, this.z, St.seat())) : St.wallInFront(this.x, this.z);
      if (seg) return seg;
    }
    if (this.d.lob) return St.nearestStructure(this.x, this.z, 80, true) ?? St.seat();
    return St.nearestStructure(this.x, this.z, 10, false) ?? St.seat();
  }

  /** Where a far target is found by following a flow field, rather than in a straight line. */
  private fieldGoal(tgt: Target): Goal | null {
    if (this.routed || (this.d.thief && this.fleeing)) return 'exit';
    if (this.d.thief) return Math.hypot(tgt.x - this.x, tgt.z - this.z) > 2 ? 'market' : null;
    if (tgt === St.seat()) return surfDist(this.x, this.z, this.r, tgt) > 2.5 ? 'keep' : null;
    return null;
  }

  private abilities(dt: number): void {
    const d = this.d;
    if (d.summon) {
      this.summonT -= dt;
      if (this.summonT <= 0) {
        this.summonT = d.summon.every;
        summonAround(this, d.summon.type, d.summon.n);
      }
    }
    if (d.heal) {
      this.healT -= dt;
      if (this.healT <= 0) {
        this.healT = d.heal.every;
        let n = 0;
        for (const e of enemies) {
          if (!e.alive || e === this || e.hp >= e.maxHp) continue;
          if (Math.hypot(e.x - this.x, e.z - this.z) > d.heal.radius) continue;
          e.hp = Math.min(e.maxHp, e.hp + e.maxHp * d.heal.frac);
          burst(e.x, 1.2 * e.scale + e.flyH, e.z, 0x7dff8a, 4, { glow: true, speed: 1.5, up: 2.5 });
          n++;
        }
        if (n) {
          ring(this.x, this.z, 0x7dff8a, d.heal.radius, 0.6);
          Sfx.at('heal', this.x, this.z, 0.5);
        }
      }
    }
    if (this.affix === 'regen' || d.regen) {
      const rate = (d.regen ?? 0) + (this.affix === 'regen' ? 0.025 : 0);
      if (this.burnT <= 0) this.hp = Math.min(this.maxHp, this.hp + this.maxHp * rate * dt);
    }
    if (d.shield) {
      this.shieldT -= dt;
      if (this.shieldT <= 0) {
        this.shieldT = d.shield.every;
        this.shieldHp = this.shieldMax = this.maxHp * d.shield.frac;
        ring(this.x, this.z, 0x8fb4ff, 3.5, 0.6);
        text(this.x, 3 * this.scale, this.z, 'Shielded!', 'xp', 1);
        Sfx.at('magic', this.x, this.z);
      }
    }
    if (d.slam) {
      const s = d.slam;
      if (this.slamWind > 0) {
        // Telegraphed: the red circle fills, then the ground shakes. Get out!
        this.slamWind -= dt;
        if (this.slamWind <= 0) {
          this.swingT = 0.35;
          const dmg = s.dmg * foeDmg(this.wave);
          for (const u of defenders()) {
            if (!u.alive || Math.hypot(u.x - this.x, u.z - this.z) > s.radius) continue;
            u.damage(dmg, 'melee', this);
            if (u === hero) heroStun(s.stun);
            else (u as Soldier).stunT = s.stun;
          }
          ring(this.x, this.z, 0xd8b080, s.radius, 0.6);
          ring(this.x, this.z, 0xfff0d0, s.radius * 0.7, 0.35, 0.1);
          boom(this.x, 0.1, this.z, s.radius * 0.45, { dirt: true, smoke: 0xb8a888, chunks: 16 });
          scorch(this.x, this.z, s.radius * 1.4, 0.5, 6);
          shakeAt(this.x, this.z, 0.5, 0.9);
          if (Math.hypot(hero.x - this.x, hero.z - this.z) < s.radius * 2.5) {
            hitStop(0.09);
            kick(0.5);
          }
          Sfx.at('slam', this.x, this.z, 1);
        }
      } else {
        this.slamT -= dt;
        if (this.slamT <= 0) {
          const near = defenders().some((u) => u.alive && Math.hypot(u.x - this.x, u.z - this.z) < s.radius);
          if (near) {
            this.slamT = s.every;
            this.slamWind = 0.95;
            warnCircle(this.x, this.z, s.radius, 0.95, this);
            Sfx.at('warn', this.x, this.z, 1);
          } else this.slamT = 0.5;
        }
      }
    }
    if (d.nova) {
      this.novaT -= dt;
      if (this.novaT <= 0) {
        this.novaT = d.nova.every;
        const n = St.freezeAround(this.x, this.z, d.nova.radius, d.nova.dur);
        if (n) {
          ring(this.x, this.z, 0x9fe8ff, d.nova.radius, 0.9);
          burst(this.x, 1.5 * this.scale, this.z, 0xbff4ff, 24, { glow: true, speed: 8, up: 3, life: 0.8 });
          text(this.x, 3.2 * this.scale, this.z, 'Frost Nova!', 'xp', 1.2);
          Sfx.at('freeze', this.x, this.z, 1);
        }
      }
    }
    if (d.lob && this.type !== 'trebuchet') {
      this.lobT -= dt;
      if (this.lobT <= 0) {
        const t = St.nearestStructure(this.x, this.z, d.lob.range, true);
        if (t) {
          this.lobT = d.lob.every;
          this.swingT = 0;
          this.lobAt(t);
        } else this.lobT = 0.6;
      }
    }
    const out = -L.depth(this.x, this.z);
    if (d.charge && out > 2) {
      this.chargeCd -= dt;
      if (this.chargeT > 0) this.chargeT -= dt;
      else if (this.chargeCd <= 0 && out < 12) {
        this.chargeT = 2;
        this.chargeCd = 9;
        text(this.x, 4.5, this.z, 'CHARGE!', 'red', 1.2);
        Sfx.at('roar', this.x, this.z, 0.9);
      }
    }
  }

  private lobAt(t: Target): void {
    const [ax, az] = aimPoint(this.x, this.z, t);
    const dist = Math.hypot(ax - this.x, az - this.z);
    const L = this.d.lob!;
    Proj.boulder(this.x, 2.2 * this.scale, this.z, ax, az, L.dmg * foeDmg(this.wave), L.splash, Math.max(0.9, dist / 11), true, this.type === 'giant' || this.type === 'jarl');
    Sfx.at('swing', this.x, this.z);
  }

  update(dt: number): void {
    if (!this.alive) {
      this.deathT += dt;
      if (this.exploded) {
        this.removed = true;
        return;
      }
      const g = this.m.group;
      if (this.launch) {
        // Sent flying by an explosion: tumble through the air, poof on landing.
        const L = this.launch;
        L.vy -= 24 * dt;
        this.x += L.vx * dt;
        this.z += L.vz * dt;
        L.y += L.vy * dt;
        g.position.set(this.x, Math.max(0, L.y), this.z);
        g.rotation.x += L.spin * dt;
        g.rotation.z += L.spin * 0.6 * dt;
        if ((L.y <= 0 && L.vy < 0) || this.deathT > 2.5) {
          poof(this.x, 0.5, this.z, this.scale, this.d.undead ? 0xd8f0e8 : 0xf2ece4);
          dust(this.x, this.z, 0.8 * this.scale);
          g.visible = false;
          this.removed = true;
        }
        return;
      }
      if (this.isBoss) {
        // Bosses topple, then go up in a big cartoon blast.
        if (this.flying) {
          g.position.y = Math.max(0, this.flyH - this.deathT * this.deathT * 9);
          g.rotation.z += dt * 4;
        } else {
          g.rotation.x = Math.max(-Math.PI / 2, -this.deathT * 3);
        }
        if (this.deathT > 0.9 && !this.poofed) {
          this.poofed = true;
          boom(this.x, 0.6, this.z, 3.2 * Math.min(1.6, this.scale), { color: 0xffc04a });
          poof(this.x, 1.2, this.z, 2.4 * this.scale);
        }
        if (this.deathT > 1.25) this.removed = true;
        return;
      }
      if (this.d.model === 'ram' || this.d.model === 'trebuchet') {
        g.position.y = -this.deathT * 0.6;
        g.rotation.z = Math.min(0.5, this.deathT);
        if (!this.poofed) {
          this.poofed = true;
          boom(this.x, 0.8, this.z, 2.2, { smoke: 0x6a5a48, chunks: 14 });
        }
        if (this.deathT > 0.5) this.removed = true;
        return;
      }
      if (this.flying) {
        g.position.y = Math.max(0, this.flyH - this.deathT * this.deathT * 14);
        g.rotation.z += dt * 8;
        if (g.position.y <= 0.2 && !this.poofed) {
          this.poofed = true;
          poof(this.x, 0.5, this.z, this.scale, this.d.undead ? 0xd8f0e8 : 0xf2ece4);
          this.removed = true;
        }
        if (this.deathT > 1.2) this.removed = true;
        return;
      }
      if (cartoonDeath(this.m, this.deathT, this.x, this.z, this.scale, this.d.undead ? 0xd8f0e8 : 0xf2ece4)) this.removed = true;
      return;
    }
    const d = this.d;
    if (this.burnT > 0) {
      this.burnT -= dt;
      this.lose(this.burnDps * dt);
      if (Math.random() < dt * 8) burst(this.x, 1 * this.scale + this.flyH, this.z, 0xff8a2a, 1, { glow: true, speed: 1, up: 2.5, life: 0.5 });
      if (!this.alive) return;
    }
    if (this.slowT > 0) this.slowT -= dt;
    if (this.flashCd > 0) this.flashCd -= dt;
    if (this.vulnT > 0) this.vulnT -= dt;
    if (CampFx.regen > 0 && this.burnT <= 0 && this.hp < this.maxHp && !d.siege) {
      // The shaman totem knits them back together.
      this.hp = Math.min(this.maxHp, this.hp + this.maxHp * CampFx.regen * dt);
      if (!G.autotest && Math.random() < dt * 0.5) burst(this.x, 1.3 * this.scale + this.flyH, this.z, 0x7dff8a, 1, { glow: true, speed: 0.6, up: 2, life: 0.6 });
    }
    updateLook(this.m, dt, this.stunT > 0 || this.slowT > 0 ? 'chill' : this.burnT > 0 ? 'burn' : this.vulnT > 0 ? 'holy' : null, G.time);
    if (this.ward?.visible) this.ward.rotation.y += dt * 0.8;
    if (this.wardHits > 0 && !this.isBoss) {
      this.wardT += dt;
      if (this.wardT > WARD_FADE) {
        // Left alone long enough, an elite's ward gives out on its own.
        this.wardHits = 0;
        if (this.ward) this.ward.visible = false;
        if (!G.autotest) burst(this.x, 1.2 * Math.min(2.4, this.scale), this.z, 0xc8a8ff, 8, { glow: true, speed: 2, up: 2 });
      }
    }
    if (this.emergeT > 0) {
      // Clawing up out of a tunnel.
      this.emergeT -= dt;
      const k = Math.max(0, this.emergeT) / 0.6;
      this.m.group.position.set(this.x, -1.8 * this.scale * k * k, this.z);
      this.m.group.rotation.y = this.facing;
      this.m.anim(dt, true, 4, 1);
      return;
    }
    if (this.climbT > 0) {
      this.climbUpdate(dt);
      return;
    }
    if (this.kx !== 0 || this.kz !== 0) {
      this.x += this.kx * dt;
      this.z += this.kz * dt;
      const f = Math.exp(-9 * dt);
      this.kx *= f;
      this.kz *= f;
      if (Math.abs(this.kx) + Math.abs(this.kz) < 0.05) this.kx = this.kz = 0;
      this.x = clamp(this.x, MAP.minX, MAP.maxX);
      if (!this.flying && !d.ethereal) {
        St.pushOutWalls(this, this.r);
        St.pushOut(this, this.r);
      }
    }
    if (this.stunT > 0) {
      this.stunT -= dt;
      this.m.group.position.set(this.x, this.flyH, this.z);
      this.bar.set(this.hp / this.maxHp, this.x, 2.2 * this.scale + 0.25 + this.flyH, this.z, this.isBoss || this.hp < this.maxHp, this.shieldHp / this.shieldMax);
      return;
    }
    this.atkT -= dt;
    this.retargetT -= dt;
    this.swingT += dt / 0.35;
    this.abilities(dt);
    if (!this.alive) return;
    if (this.slamWind > 0) {
      // Rearing up for the slam: weapon raised, rooted to the spot.
      this.swingT = Math.min(this.swingT, 0.33);
      this.m.group.position.set(this.x, this.flyH, this.z);
      this.m.anim(dt, false, 0, this.swingT);
      this.bar.set(this.hp / this.maxHp, this.x, 2.2 * Math.min(this.scale, 2.6) + 0.25 + this.flyH, this.z, true, this.shieldHp / this.shieldMax);
      return;
    }
    if (this.retargetT <= 0 || !this.target || !this.target.alive) {
      this.retargetT = 0.3 + Math.random() * 0.15;
      this.pickTarget();
    }

    let tgt: Target = this.target ?? St.seat();
    let moveTo: [number, number] | null = null;
    /** Heading from a flow field (null: straight at the target). */
    let head: { x: number; z: number } | null = null;
    const passWalls = this.flying || !!d.ethereal;
    if (!passWalls && !this.guard) {
      const [ax, az] = aimPoint(this.x, this.z, tgt);
      // An outwork (the March's outpost) on the way isn't battered: they walk round it.
      const seg = St.wallBetween(this.x, this.z, ax, az, true);
      if (seg) {
        // A standing wall on the straight way to the target: walk at it and batter it where they
        // meet it (archers shoot it from bow range), unless an opening is right there.
        const near = St.acrossDist(this.x, this.z, seg) < 3;
        const through = near ? St.throughOpening(this.x, this.z, seg, ax, az) : null;
        if (through) {
          // In front of an opening: walk straight through it.
          moveTo = through;
        } else if (!(d.ranged && surfDist(this.x, this.z, this.r, tgt) <= d.range)) {
          if (d.climber) {
            // Grappling hook: up and over instead of battering.
            if (surfDist(this.x, this.z, this.r, seg) < 0.4) {
              this.startClimb(seg);
              return;
            }
            moveTo = aimPoint(this.x, this.z, seg);
          } else {
            const gap = !d.noGap && near ? St.gapBeside(this.x, this.z, seg, 3.5) : null;
            if (gap) moveTo = gap;
            else tgt = seg;
          }
        }
      } else if (L.fieldPaths) {
        // No wall in between: a far goal (the keep, the market, the way out) is found by
        // following its field, round the buildings.
        const goal = this.fieldGoal(tgt);
        const h = goal ? Nav.dir(this.x, this.z, goal) : null;
        if (h) head = { x: h.x, z: h.z };
      }
    }

    this.moving = false;
    const reach = d.bomb ? 0.4 : d.range;
    if (d.thief && this.fleeing && this.z < MAP.spawnZ + 2) {
      this.escape();
      return;
    }
    if (this.routed && this.z < MAP.spawnZ + 2) {
      this.alive = false;
      this.removed = true;
      this.bar.hide();
      return;
    }
    if (moveTo) {
      this.moveToward(moveTo[0], moveTo[1], dt);
    } else if (this.routed) {
      // Running for it (archers too: don't stop at bow range from the escape point).
      if (head) this.walk(head.x, head.z, dt);
      else this.moveToward(tgt.x, tgt.z, dt);
    } else if (this.guard && tgt === this.guard) {
      if (Math.hypot(tgt.x - this.x, tgt.z - this.z) > 0.6) this.moveToward(tgt.x, tgt.z, dt);
      else this.facing = angleLerp(this.facing, 0, Math.min(1, dt * 4));
    } else if (surfDist(this.x, this.z, this.r, tgt) <= reach) {
      if (d.thief) this.steal();
      else this.attack(tgt);
    } else if (head) {
      this.walk(head.x, head.z, dt);
    } else {
      const [ax, az] = aimPoint(this.x, this.z, tgt);
      this.moveToward(ax, az, dt, structId(tgt));
    }

    const bob = this.flying ? Math.sin(G.time * 3 + this.x) * 0.15 : 0;
    this.m.group.position.set(this.x, this.flyH + bob, this.z);
    this.m.group.rotation.y = this.facing;
    const spd = this.curSpeed();
    this.m.anim(dt, this.moving, spd, this.swingT);
    if (this.moving && !this.flying && (this.isBoss || this.scale >= 1.8 || d.model === 'mammoth')) {
      // Heavy footfalls you can hear and feel coming.
      this.stepT -= dt * Math.max(0.6, spd / 1.6);
      if (this.stepT <= 0) {
        this.stepT = 0.62;
        const sc = d.model === 'mammoth' ? 2.6 : Math.min(2.8, this.scale);
        Sfx.at('stomp', this.x, this.z, Math.min(1, 0.3 * sc));
        dust(this.x + (Math.random() - 0.5) * this.r, this.z + (Math.random() - 0.5) * this.r, 0.35 * sc);
        if (this.isBoss) shakeAt(this.x, this.z, 0.07 * sc, 0.35);
      }
    }
    if (this.aura) this.aura.rotation.y += dt * 1.5;
    this.bar.set(this.hp / this.maxHp, this.x, 2.2 * Math.min(this.scale, 2.6) + 0.25 + this.flyH + (this.d.model === 'mammoth' ? 3.5 : 0), this.z, this.isBoss || this.hp < this.maxHp || this.shieldHp > 0, this.shieldHp / this.shieldMax);
  }

  /** Up and over a wall, to its far side. */
  private startClimb(w: St.Structure): void {
    this.climbDur = this.climbT = CLIMB_TIME[this.type] ?? 1.4;
    // Across the wall: z for a wall running along x, x for one running along z.
    const alongX = St.runsAlongX(w);
    this.climbAlongZ = alongX;
    const from = alongX ? this.z : this.x;
    const mid = alongX ? w.z : w.x;
    const dir = from < mid ? 1 : -1;
    this.climb0 = from;
    this.climb1 = mid + dir * ((alongX ? w.hd : w.hw) + this.r + 0.3);
    this.climbH = 2 + w.level * 0.3;
    this.facing = alongX ? (dir > 0 ? 0 : Math.PI) : dir * (Math.PI / 2);
    this.kx = this.kz = 0;
    Sfx.at('grapple', this.x, this.z, 0.7);
  }

  private climbUpdate(dt: number): void {
    this.climbT -= dt;
    const k = 1 - Math.max(0, this.climbT) / this.climbDur;
    const up = Math.min(1, k / 0.5);
    const down = k > 0.68 ? (k - 0.68) / 0.32 : 0;
    const y = this.climbH * (k < 0.68 ? 1 - (1 - up) * (1 - up) : 1 - down * down);
    const f = k < 0.42 ? 0 : k > 0.72 ? 1 : (k - 0.42) / 0.3;
    const c = this.climb0 + (this.climb1 - this.climb0) * f;
    if (this.climbAlongZ) this.z = c;
    else this.x = c;
    const g = this.m.group;
    g.position.set(this.x, y, this.z);
    g.rotation.y = this.facing;
    this.m.anim(dt, true, 5, 1);
    if (this.climbT <= 0) {
      if (this.climbAlongZ) this.z = this.climb1;
      else this.x = this.climb1;
      g.position.y = 0;
      dust(this.x, this.z, 0.6);
      this.retargetT = 0;
    }
    this.bar.set(this.hp / this.maxHp, this.x, 2.2 * this.scale + 0.25 + y, this.z, this.hp < this.maxHp);
  }

  /** Thief at the treasury: grab what's there and run. */
  private steal(): void {
    if (this.fleeing) return;
    const cap = 60 + this.wave * 28;
    let take = St.treasury() === St.market.coin ? Math.min(cap, St.market.pile) : 0;
    St.market.pile -= take;
    const purse = Math.min(cap - take, Math.floor(G.coins * 0.15 * Diff.now(this.wave).steal));
    G.coins -= purse;
    take = Math.round(take + purse);
    this.loot = take;
    this.fleeing = true;
    if (this.goal) this.goal.x = this.x + (Math.random() - 0.5) * 16;
    this.retargetT = 0;
    this.speed *= 1.12;
    burst(this.x, 1.4, this.z, 0xffd23f, 10, { speed: 3, up: 5, size: 0.12 });
    text(this.x, 2.6, this.z, take > 0 ? `-${take} coins!` : 'Nothing to steal!', 'red', 1.4);
    Sfx.at('steal', this.x, this.z, 1);
    emit('threat', { kind: 'stolen', amount: take, e: this });
  }

  /** A thief made it off the field with the loot. */
  private escape(): void {
    this.alive = false;
    this.removed = true;
    this.bar.hide();
    if (this.loot > 0) emit('threat', { kind: 'escaped', amount: this.loot });
    this.loot = 0;
  }

  private curSpeed(): number {
    let s = this.speed * CampFx.speed;
    if (this.slowT > 0) s *= 1 - this.slowAmt;
    if (this.chargeT > 0) s *= 3;
    return s;
  }

  private moveToward(tx: number, tz: number, dt: number, ignoreId?: string): void {
    let dx = tx - this.x;
    let dz = tz - this.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.02) return;
    dx /= len;
    dz /= len;
    const ghost = this.flying || !!this.d.ethereal;
    if (!ghost) {
      [dx, dz] = St.steer(this.x, this.z, dx, dz, this.r, ignoreId);
      [dx, dz] = St.steerWalls(this.x, this.z, dx, dz, this.r, ignoreId);
    }
    this.step(dx, dz, Math.min(len, this.curSpeed() * dt), ghost, dt);
  }

  /** Walk along a heading from a flow field (it already leads round buildings, not walls). */
  private walk(dx: number, dz: number, dt: number): void {
    [dx, dz] = St.steerWalls(this.x, this.z, dx, dz, this.r);
    this.step(dx, dz, this.curSpeed() * dt, false, dt);
  }

  private step(dx: number, dz: number, dist: number, ghost: boolean, dt: number): void {
    this.x += dx * dist;
    this.z += dz * dist;
    this.vx = dx * this.curSpeed();
    this.vz = dz * this.curSpeed();
    this.x = clamp(this.x, MAP.minX, MAP.maxX);
    if (!ghost) {
      // Standing walls stop them (they batter or climb), and so do buildings.
      St.pushOutWalls(this, this.r);
      St.pushOut(this, this.r);
    }
    this.facing = angleLerp(this.facing, Math.atan2(dx, dz), Math.min(1, dt * 10));
    this.moving = true;
  }

  private attack(t: Target): void {
    this.vx = this.vz = 0;
    const [ax, az] = aimPoint(this.x, this.z, t);
    this.facing = angleLerp(this.facing, Math.atan2(ax - this.x, az - this.z), 0.3);
    if (this.atkT > 0) return;
    const d = this.d;
    if (d.bomb) {
      this.exploded = true;
      explode(this.x, this.z, d.bomb.radius, d.bomb.dmg * foeDmg(this.wave), 'defenders');
      this.alive = false;
      this.hp = 0;
      this.deathT = 0;
      this.bar.hide();
      setModelMat(this.m, null);
      this.m.group.visible = false;
      return;
    }
    this.atkT = this.interval;
    this.swingT = 0;
    // War drums on the field make every blow land harder.
    const dmg = this.dmg * CampFx.dmg;
    if (d.ranged || d.breath) {
      const ty = t.isStruct ? 1.4 : (t.aimY ?? 1.1);
      const sy = (this.flyH || 1.5 * this.scale) + (this.flying ? 0.3 : 0);
      if (d.lob) {
        this.lobAt(t);
      } else if (d.breath) {
        const big = this.type === 'dragon';
        beam(this.x, sy, this.z, ax, ty, az, 0xff7a1a, big ? 0.6 : 0.3, 0.35);
        beam(this.x, sy, this.z, ax, ty, az, 0xffe27a, big ? 0.25 : 0.12, 0.3);
        burst(ax, ty, az, 0xff8a2a, big ? 14 : 6, { glow: true, speed: 3, up: 2, life: 0.5 });
        t.damage(dmg, 'fire', this);
        if (big) splashDefenders(ax, az, 2.5, dmg * 0.4);
        Sfx.at('fire', this.x, this.z, 0.7);
      } else if (d.magic) {
        const col = this.type === 'frostmage' || this.type === 'witch' ? 0x9fe8ff : this.type === 'shaman' ? 0x9aff7a : this.type === 'lich' ? 0x7dff9a : 0xb08aff;
        const slow = d.slowOnHit ?? 0;
        Proj.magic(this.x, sy, this.z, t, dmg, col, true, (hit) => {
          if (!slow) return;
          if (hit === hero) heroSlow(slow, 2);
          else if (hit.isStruct) (hit as St.Structure).freeze?.(1.2);
          else applySlow(hit as unknown as Statused, slow, 2);
        });
        Sfx.at('magic', this.x, this.z, 0.4);
      } else {
        Proj.arrow(this.x, sy, this.z, t, dmg, true);
        Sfx.at('arrow', this.x, this.z, 0.5);
      }
      return;
    }
    const isWall = t.isStruct && (t as St.Structure).kind === 'wall';
    const mul = t.isStruct && (isWall || d.siege) ? d.wallMul ?? 1 : 1;
    const dealt = dmg * mul;
    t.damage(dealt, 'melee', this);
    if (isWall) {
      const th = CFG.wall.thorns[(t as St.Structure).level - 1] ?? 0;
      if (th > 0) {
        this.damage(dealt * th, 'magic');
        if (Math.random() < 0.3) burst(ax, 1.2, az, 0x6ad8ff, 3, { glow: true, speed: 2, up: 2 });
      }
    }
    if (d.slowOnHit && !t.isStruct) {
      if (t === hero) heroSlow(d.slowOnHit, 1.5);
      else applySlow(t as unknown as Statused, d.slowOnHit, 1.5);
    }
    const steal = (d.lifesteal ?? 0) + (this.affix === 'vampiric' ? 0.6 : 0);
    if (steal > 0) this.hp = Math.min(this.maxHp, this.hp + dealt * steal);
    Sfx.at('hit', this.x, this.z, 0.5);
    if (this.isBoss || d.siege) {
      G.shake = Math.min(0.6, G.shake + (this.isBoss ? 0.25 : 0.12));
      burst(ax, 0.4, az, 0x9a8a7a, 10, { speed: 4, up: 4, size: 0.2 });
    }
  }

  dispose(): void {
    scene.remove(this.m.group);
    this.bar.dispose();
  }
}

/** Damage hero, soldiers and rangers in a circle. */
function splashDefenders(x: number, z: number, radius: number, dmg: number): void {
  for (const u of defenders()) if (u.alive && Math.hypot(u.x - x, u.z - z) < radius + u.r) u.damage(dmg, 'fire');
}

/**
 * Explosion. 'defenders': hurts structures and defenders (a sapper reaching its target).
 * 'enemies': a sapper shot before it got there blows up its friends instead.
 */
export function explode(x: number, z: number, radius: number, dmg: number, who: 'defenders' | 'enemies'): void {
  if (who === 'defenders') {
    for (const s of St.allStructures()) {
      if (!s.alive) continue;
      const [ax, az] = aimPoint(x, z, s);
      if (Math.hypot(ax - x, az - z) < radius) s.damage(s.kind === 'keep' ? dmg * 0.5 : dmg, 'splash');
    }
    splashDefenders(x, z, radius, dmg * 0.4);
  } else {
    for (const e of enemies) {
      if (!e.alive || Math.hypot(e.x - x, e.z - z) >= radius + e.r) continue;
      e.damage(dmg, 'splash');
      e.knock(x, z, 7);
    }
  }
  boom(x, 0.4, z, radius, { big: radius >= 2.8 });
  shakeAt(x, z, 0.3, 0.7);
  Sfx.at('explode', x, z, 1);
}

function summonAround(e: Enemy, type: EnemyType, n: number): void {
  if (Units.aliveCount() > 140) return;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + Math.random();
    Units.spawnEnemy(type, e.x + Math.cos(a) * 1.8, e.z + Math.sin(a) * 1.8 - 1, Math.max(1, G.wave), { summoned: true });
  }
  burst(e.x, 1, e.z, e.d.undead ? 0x7dff9a : 0x8a1c1c, 16, { speed: 5, up: 5, size: 0.2, glow: e.d.undead });
  text(e.x, 4.5, e.z, `Summons ${CFG.enemies[type].name.toLowerCase()}s!`, 'red');
}

// ───────────────────────────── Soldiers & rangers ─────────────────────────────

/** A garrison post by a wall (layout.ts), with the spots an archer uses there. */
interface Post {
  x: number;
  z: number;
  /** The wall's slot. */
  wall: number;
  /** Facing out over the wall. */
  face: number;
  /** On top of the wall (archers, on stone), at the foot of its ladder, and where one lands knocked off it. */
  walk: { x: number; z: number };
  foot: { x: number; z: number };
  fall: { x: number; z: number };
}
function makePost(p: PostDef, inward: number): Post {
  const w = L.walls[p.wall];
  return {
    ...wallPoint(w, p.along, inward), wall: p.wall, face: outFacing(w),
    walk: wallPoint(w, p.along, 0.3), foot: wallPoint(w, p.along, 1.25), fall: wallPoint(w, p.along, 1.6),
  };
}
let POSTS = L.soldierPosts.map((p) => makePost(p, 1.05));
/** Archers' places along the wall walk (or behind a palisade, which has none). */
let RANGER_POSTS = L.rangerPosts.map((p) => makePost(p, 2.4));

/** How high a unit is lifted while it's crossing a standing wall (it hops over). */
function hopY(x: number, z: number, r: number): number {
  let y = 0;
  for (const w of St.S.walls) {
    if (!w || !w.alive) continue;
    const ax = St.runsAlongX(w);
    // Distance across the wall's middle, and along it from its centre.
    const d = ax ? Math.abs(z - w.z) : Math.abs(x - w.x);
    const a = ax ? Math.abs(x - w.x) : Math.abs(z - w.z);
    const band = (ax ? w.hd : w.hw) + r * 0.5 + 0.1;
    if (d >= band || a > (ax ? w.hw : w.hd)) continue;
    const H = w.level >= 2 ? wallTopY(w.level) : 2.4;
    y = Math.max(y, H * Math.min(1, (1 - d / band) * 1.8));
  }
  return y;
}
export { hopY as wallHop };

/**
 * No orders to give. `out`: the hero is out past the wall (the March's warband goes with him).
 * `active`: the garrison has come out to fight beside him, which it does while there are foes
 * about him out there; once it has been quiet round him a few seconds, it goes back to the wall.
 */
export const Sally = { active: false, out: false, cool: 0, calm: 0 };
/** Soldiers in the warband (they hold the front's gate in a row this long). */
let bandN = 0;
/** Foes this close to the hero (a camp this close to its edge) call the garrison out. */
const SALLY_NEAR = 14;
const SALLY_CAMP = 16;
/** Seconds of quiet round him before the garrison goes home. */
const SALLY_CALM = 4;

function fightNear(x: number, z: number): boolean {
  for (const e of enemies) if (e.alive && e.emergeT <= 0 && e.flyH < 4 && Math.hypot(e.x - x, e.z - z) < SALLY_NEAR) return true;
  return !!campNear(x, z, SALLY_CAMP);
}

function updateSally(dt: number): void {
  if (Sally.cool > 0) Sally.cool -= dt;
  const inGame = G.phase === 'wave' || G.phase === 'build';
  const depth = L.depth(hero.x, hero.z);
  if (!Sally.out) Sally.out = inGame && hero.alive && depth < -1.6;
  else if (!inGame || !hero.alive || depth > 0.8) Sally.out = false;
  const fight = Sally.out && fightNear(hero.x, hero.z);
  Sally.calm = fight ? SALLY_CALM : Math.max(0, Sally.calm - dt);
  if (!Sally.active) {
    if (fight) {
      Sally.active = true;
      if (soldiers.some((s) => s.alive && !s.band) && Sally.cool <= 0) {
        Sally.cool = 14;
        emit('threat', { kind: 'sally' });
      }
    }
  } else if (!Sally.out || Sally.calm <= 0) Sally.active = false;
}

export class Soldier implements Target {
  readonly isStruct = false;
  readonly hw = 0;
  readonly hd = 0;
  readonly r: number;
  readonly ranged: boolean;
  alive = true;
  removed = false;
  x: number;
  z: number;
  /** Height above the ground (archers on the wall walk; soldiers hopping the wall). */
  y = 0;
  vy = 0;
  hp = 1;
  maxHp = 1;
  dmg = 1;
  post: Post;
  /** Place in the escort ring while following the hero. */
  slot = 0;
  /** A company of the hero's warband (the March North's): goes wherever he goes out past the wall, and holds the gate of the front while he's back inside. Never posted on a wall. */
  band = false;
  target: Enemy | Breakable | null = null;
  atkT = 0;
  retargetT = 0;
  swingT = 1;
  flashT = 0;
  deathT = 0;
  facing = Math.PI;
  moving = false;
  slowT = 0;
  slowAmt = 0;
  stunT = 0;
  m: UnitModel;
  bar: Bar;

  constructor(post: Post, ranged: boolean) {
    this.post = post;
    this.ranged = ranged;
    this.r = ranged ? CFG.ranger.r : CFG.soldier.r;
    const door = Hooks.door?.(ranged) ?? (ranged ? St.range.door : St.barracks.door);
    this.x = door.x;
    this.z = door.z;
    this.refreshStats();
    this.hp = this.maxHp;
    this.m = unitModel(ranged ? 'ranger' : 'soldier', !G.autotest);
    this.m.group.position.set(this.x, 0, this.z);
    if (!G.autotest) scene.add(this.m.group);
    this.bar = new Bar(0.9, 0x5fd35f, 0.12);
  }

  get aimY(): number {
    return this.y + 1.1;
  }

  /** Out with the hero (the garrison when it has come out to fight, the warband whenever he's out). */
  private get out(): boolean {
    return this.band ? Sally.out : Sally.active;
  }

  /** Where it stands when not out with him: its post, or (the warband) in a row behind the front's gate. */
  private home(): { x: number; z: number } {
    if (!this.band) return this.post;
    return { x: L.park.x + (this.slot - (bandN - 1) / 2) * 1.15, z: L.park.z + 1.1 };
  }

  refreshStats(): void {
    const mul = Stat.soldierMul();
    const ratio = this.maxHp > 1 ? this.hp / this.maxHp : 1;
    if (this.ranged) {
      const L = clamp(St.range.level - 1, 0, CFG.ranger.hp.length - 1);
      this.maxHp = CFG.ranger.hp[L] * mul;
      this.dmg = CFG.ranger.dmg[L] * mul * Stat.towerDmg();
    } else {
      const L = clamp(St.barracks.level - 1, 0, CFG.soldier.hp.length - 1);
      this.maxHp = CFG.soldier.hp[L] * mul;
      this.dmg = CFG.soldier.dmg[L] * mul;
    }
    this.hp = this.maxHp * ratio;
  }

  damage(amount: number, _kind: DamageKind): void {
    if (!this.alive) return;
    this.hp -= amount;
    hitPulse(this.m);
    if (this.hp <= 0) {
      this.alive = false;
      this.deathT = 0;
      this.bar.hide();
      setModelMat(this.m, null);
      Sfx.at('die', this.x, this.z, 0.7);
    }
  }

  heal(n: number): void {
    if (this.alive) this.hp = Math.min(this.maxHp, this.hp + n);
  }

  /** An archer's spot: up on a stone wall, or on the ground behind a palisade or a gap. */
  private stand(): { x: number; z: number; y: number } {
    const p = this.post;
    const seg = St.S.walls[p.wall];
    if (seg && seg.alive && seg.level >= 2) return { x: p.walk.x, z: p.walk.z, y: wallTopY(seg.level) };
    return { x: p.x, z: p.z, y: 0 };
  }

  private findTarget(onWall: boolean): Enemy | Breakable | null {
    let best: Enemy | Breakable | null = null;
    let bd = Infinity;
    if (this.ranged) {
      // Archers pick off whoever is climbing the wall first.
      const range = CFG.ranger.range + (onWall ? CFG.ranger.wallRange : 0);
      for (const e of enemies) {
        if (!e.alive || e.emergeT > 0) continue;
        const ds = Math.hypot(e.x - this.x, e.z - this.z);
        if (ds > range) continue;
        const s = ds - (e.climbT > 0 || (e.d.climber && St.wallDist(e.x, e.z) < 3) ? 8 : 0);
        if (s < bd) {
          bd = s;
          best = e;
        }
      }
      return best;
    }
    if (this.out) {
      // Out with the hero: fight whatever is around him, then tear down the camp.
      for (const e of enemies) {
        if (!e.alive || e.flying || e.emergeT > 0 || e.climbT > 0) continue;
        const ds = Math.hypot(e.x - this.x, e.z - this.z);
        if (ds > 2.5 && Math.hypot(e.x - hero.x, e.z - hero.z) > 8) continue;
        if (ds < bd) {
          bd = ds;
          best = e;
        }
      }
      return best ?? campNear(hero.x, hero.z, 7);
    }
    const home = this.home();
    for (const e of enemies) {
      if (!e.alive || e.flying) continue;
      const ds = Math.hypot(e.x - this.x, e.z - this.z);
      const dp = Math.hypot(e.x - home.x, e.z - home.z);
      if (dp > CFG.soldier.engage && ds > 3.5) continue;
      // Behind a standing wall they can only reach the ones hammering at it.
      const w = St.wallBetween(this.x, this.z, e.x, e.z);
      if (w && surfDist(e.x, e.z, e.r, w) > 0.3) continue;
      if (ds < bd) {
        bd = ds;
        best = e;
      }
    }
    return best;
  }

  private moveToward(tx: number, tz: number, dt: number, fast = false): void {
    let dx = tx - this.x;
    let dz = tz - this.z;
    const L = Math.hypot(dx, dz);
    if (L < 0.02) return;
    dx /= L;
    dz /= L;
    [dx, dz] = St.steer(this.x, this.z, dx, dz, this.r);
    let sp = CFG.soldier.speed;
    // Running to catch up with the hero.
    if (fast) sp = Math.max(sp, Stat.heroSpeed() * 0.92 * (Hooks.speedAt?.(this.x, this.z) ?? 1));
    sp *= this.slowT > 0 ? 1 - this.slowAmt : 1;
    const step = Math.min(L, sp * dt);
    const ox = this.x;
    const oz = this.z;
    this.x += dx * step;
    this.z += dz * step;
    // Unless they're out with the hero, soldiers stay behind a standing wall (one their post is behind).
    if (!this.ranged && !this.out) St.keepInside(this, this.r, ox, oz, this.home());
    St.pushOut(this, this.r);
    this.facing = angleLerp(this.facing, Math.atan2(dx, dz), Math.min(1, dt * 10));
    this.moving = true;
  }

  /** Archers: up the ladder onto the wall walk, or tumbling off when the wall falls. Returns true while busy. */
  private climb(dt: number, spot: { x: number; z: number; y: number }): boolean {
    if (this.y > spot.y + 0.05) {
      // The wall went down under them.
      this.vy -= 22 * dt;
      this.y = Math.max(spot.y, this.y + this.vy * dt);
      this.x += (this.post.fall.x - this.x) * Math.min(1, dt * 5);
      this.z += (this.post.fall.z - this.z) * Math.min(1, dt * 5);
      this.m.group.rotation.x = Math.min(0.9, this.m.group.rotation.x + dt * 3);
      if (this.y <= spot.y) {
        const fall = Math.max(1, -this.vy * 0.25);
        this.vy = 0;
        this.m.group.rotation.x = 0;
        if (!G.autotest) {
          dust(this.x, this.z, 0.6);
          text(this.x, 2.2, this.z, 'Knocked off the wall!', 'red', 1.1);
        }
        this.damage(this.maxHp * 0.12 * fall, 'melee');
      }
      return true;
    }
    if (spot.y > 0 && this.y < spot.y) {
      // Walk to the foot of the wall, then up the ladder.
      const foot = this.post.foot;
      if (this.y <= 0 && Math.hypot(this.x - foot.x, this.z - foot.z) > 0.25) {
        this.moveToward(foot.x, foot.z, dt);
        return true;
      }
      this.y = Math.min(spot.y, this.y + dt * 5);
      this.z += (spot.z - this.z) * Math.min(1, dt * 6);
      this.x += (spot.x - this.x) * Math.min(1, dt * 6);
      this.facing = angleLerp(this.facing, this.post.face, Math.min(1, dt * 10));
      this.moving = true;
      return true;
    }
    if (spot.y > 0) this.y = spot.y;
    return false;
  }

  update(dt: number): void {
    if (!this.alive) {
      this.deathT += dt;
      if (cartoonDeath(this.m, this.deathT, this.x, this.z, 1, 0xe8eef8)) this.removed = true;
      this.m.group.position.y = Math.max(this.m.group.position.y, this.y);
      return;
    }
    if (this.slowT > 0) this.slowT -= dt;
    updateLook(this.m, dt, this.slowT > 0 || this.stunT > 0 ? 'chill' : null, G.time);
    this.moving = false;
    const spot = this.ranged ? this.stand() : null;
    if (this.stunT > 0 && !(spot && this.y > spot.y + 0.05)) {
      this.stunT -= dt;
      this.place(0);
      return;
    }
    this.atkT -= dt;
    this.retargetT -= dt;
    this.swingT += dt / 0.3;
    if (spot && this.climb(dt, spot)) {
      this.place(dt);
      return;
    }
    const onWall = !!spot && spot.y > 0;
    if (this.retargetT <= 0 || (this.target && !this.target.alive)) {
      this.retargetT = 0.3;
      this.target = this.findTarget(onWall);
    }
    const haste = Stat.haste();
    const t = this.target;
    if (this.ranged) {
      const home = spot!;
      if (Math.hypot(home.x - this.x, home.z - this.z) > 0.3) this.moveToward(home.x, home.z, dt);
      if (t) {
        this.facing = angleLerp(this.facing, Math.atan2(t.x - this.x, t.z - this.z), 0.3);
        if (this.atkT <= 0 && !this.moving) {
          this.atkT = CFG.ranger.interval / haste;
          this.swingT = 0;
          Proj.arrow(this.x, this.y + 1.5, this.z, t as Enemy, this.dmg, false);
          Sfx.at('arrow', this.x, this.z, 0.4);
        }
      } else if (!this.moving) this.facing = angleLerp(this.facing, this.post.face, Math.min(1, dt * 5));
      this.place(dt);
      return;
    }
    const out = this.out;
    // Too far behind the hero: drop everything and catch up.
    const lagging = out && Math.hypot(this.x - hero.x, this.z - hero.z) > 13;
    if (t && !lagging) {
      if (surfDist(this.x, this.z, this.r, t) <= CFG.soldier.range) {
        this.facing = angleLerp(this.facing, Math.atan2(t.x - this.x, t.z - this.z), 0.3);
        if (this.atkT <= 0) {
          this.atkT = CFG.soldier.interval / haste;
          this.swingT = 0;
          t.damage(this.dmg, 'melee', this);
          Sfx.at('hit', this.x, this.z, 0.4);
        }
      } else this.moveToward(t.x, t.z, dt, out);
    } else if (out) {
      // Escort ring round the hero.
      const n = Math.max(1, soldiers.length);
      const a = (this.slot / Math.min(n, 6)) * Math.PI * 2 + 0.6;
      const rr = this.slot < 6 ? 2.1 : 3.2;
      const sx = hero.x + Math.cos(a) * rr;
      const sz = hero.z + Math.sin(a) * rr;
      if (Math.hypot(sx - this.x, sz - this.z) > 0.5) this.moveToward(sx, sz, dt, true);
      else this.facing = angleLerp(this.facing, hero.facing, Math.min(1, dt * 5));
      // The warband gets its breath back inside the walls.
      if (this.band && L.depth(this.x, this.z) > 0) this.hp = Math.min(this.maxHp, this.hp + 5 * dt);
    } else {
      const inside = L.depth(this.x, this.z);
      const spot = this.home();
      if (Math.hypot(spot.x - this.x, spot.z - this.z) > 0.3) this.moveToward(spot.x, spot.z, dt, inside < 0 || this.band);
      else this.facing = angleLerp(this.facing, this.post.face, Math.min(1, dt * 5));
      if (inside > 0) this.hp = Math.min(this.maxHp, this.hp + 5 * dt);
    }
    this.y = hopY(this.x, this.z, this.r);
    this.place(dt);
  }

  private place(dt: number): void {
    this.m.group.position.set(this.x, this.y, this.z);
    this.m.group.rotation.y = this.facing;
    this.m.anim(dt, this.moving, CFG.soldier.speed, this.swingT);
    this.bar.set(this.hp / this.maxHp, this.x, this.y + 2.4, this.z);
  }

  dispose(): void {
    scene.remove(this.m.group);
    this.bar.dispose();
  }
}

// ───────────────────────────── Workers ─────────────────────────────

export type WorkerKind = 'lumber' | 'miner';

/** A place away from the village where a worker gathers and sells (the March North's forward halls and freed villages). */
export interface WorkSite {
  /** Where it waits when there's nothing to do. */
  x: number;
  z: number;
  /** How far from there it goes for resources (only the far lands' nodes). */
  reach: number;
  /** Where it takes what it gathers, and what happens there. */
  drop(): { x: number; z: number };
  sell(items: ResType[], from: THREE.Vector3): void;
}

export class Worker {
  kind: WorkerKind;
  site: WorkSite | null;
  removed = false;
  x: number;
  z: number;
  home: { x: number; z: number };
  state: 'seek' | 'go' | 'work' | 'deliver' | 'idle' = 'seek';
  node: ResNode | null = null;
  stack: ResType[] = [];
  t = 0;
  swung = false;
  swingT = 1;
  facing = 0;
  moving = false;
  m: UnitModel;
  stackGroup: THREE.Group;
  stackMeshes: THREE.Mesh[] = [];
  shown = -1;

  constructor(kind: WorkerKind, site: WorkSite | null = null) {
    this.kind = kind;
    this.site = site;
    this.home = site ? { x: site.x, z: site.z } : kind === 'lumber' ? { x: -11, z: 19.4 } : { x: 11, z: 19.4 };
    this.x = this.home.x + (Math.random() - 0.5);
    this.z = this.home.z;
    this.m = unitModel(kind, !G.autotest);
    this.m.group.scale.setScalar(0.9);
    this.stackGroup = new THREE.Group();
    this.stackGroup.position.set(0, 1.1, -0.45);
    this.m.body.add(this.stackGroup);
    if (!G.autotest) scene.add(this.m.group);
    if (!G.autotest) burst(this.x, 1, this.z, 0xffd54a, 12, { speed: 3, up: 4 });
  }

  private release(): void {
    if (this.node && this.node.reservedBy === this) this.node.reservedBy = null;
    this.node = null;
  }

  private moveToward(tx: number, tz: number, dt: number): number {
    let dx = tx - this.x;
    let dz = tz - this.z;
    const L = Math.hypot(dx, dz);
    if (L < 0.02) return L;
    dx /= L;
    dz /= L;
    [dx, dz] = St.steer(this.x, this.z, dx, dz, 0.4);
    const step = Math.min(L, Stat.workerSpeed() * dt);
    this.x += dx * step;
    this.z += dz * step;
    St.pushOut(this, 0.4);
    this.facing = angleLerp(this.facing, Math.atan2(dx, dz), Math.min(1, dt * 10));
    this.moving = true;
    return L;
  }

  update(dt: number): void {
    this.moving = false;
    this.swingT += dt / 0.35;
    const types: ResType[] = this.kind === 'lumber' ? ['wood'] : ['crystal', 'gold', 'stone'];
    switch (this.state) {
      case 'seek': {
        const n = World.findForWorker(types, this.x, this.z, this, this.site);
        if (n) {
          n.reservedBy = this;
          this.node = n;
          this.state = 'go';
        } else {
          this.state = this.stack.length ? 'deliver' : 'idle';
          this.t = 1.5;
        }
        break;
      }
      case 'idle':
        this.t -= dt;
        if (Math.hypot(this.home.x - this.x, this.home.z - this.z) > 0.6) this.moveToward(this.home.x, this.home.z, dt);
        if (this.t <= 0) this.state = 'seek';
        break;
      case 'go': {
        const n = this.node;
        if (!n || n.state !== 'grown') {
          this.release();
          this.state = 'seek';
          break;
        }
        const d = Math.hypot(n.x - this.x, n.z - this.z) - n.r - 0.4;
        if (d > 0.5) this.moveToward(n.x, n.z, dt);
        else {
          this.state = 'work';
          this.t = 0;
          this.swung = false;
        }
        break;
      }
      case 'work': {
        const n = this.node;
        if (!n || n.state !== 'grown') {
          this.release();
          this.state = this.stack.length ? 'deliver' : 'seek';
          break;
        }
        this.facing = angleLerp(this.facing, Math.atan2(n.x - this.x, n.z - this.z), Math.min(1, dt * 8));
        this.t += dt;
        const need = CFG.worker.harvest * CFG.res[n.type].hard;
        if (!this.swung && this.t >= need - 0.12) {
          this.swung = true;
          this.swingT = 0;
        }
        if (this.t >= need) {
          this.t = 0;
          this.swung = false;
          const r = World.harvest(n);
          if (r) {
            this.stack.push(r);
            Sfx.at(r === 'wood' ? 'chop' : 'mine', this.x, this.z, 0.35);
          }
          if (this.stack.length >= Stat.workerCap() || n.state !== 'grown') {
            this.release();
            this.state = 'deliver';
          }
        }
        break;
      }
      case 'deliver': {
        const p = this.site ? this.site.drop() : St.market.drop;
        const L = this.moveToward(p.x, p.z, dt);
        if (L < 1.0) {
          const from = new THREE.Vector3(this.x, 1.6, this.z);
          if (this.site) this.site.sell(this.stack, from);
          else St.deliver(this.stack, from);
          this.stack = [];
          this.state = 'seek';
        }
        break;
      }
    }
    this.m.group.position.set(this.x, 0, this.z);
    this.m.group.rotation.y = this.facing;
    this.m.anim(dt, this.moving, Stat.workerSpeed(), this.swingT);
    if (this.removed) return;
    if (this.shown !== this.stack.length) {
      this.shown = this.stack.length;
      for (const m of this.stackMeshes) this.stackGroup.remove(m);
      this.stackMeshes = [];
      let y = 0;
      for (const t of this.stack) {
        const m = makeMesh(itemGeo(t), false, false, Mat.unit);
        m.position.y = y + ITEM_H[t] / 2;
        y += ITEM_H[t];
        this.stackGroup.add(m);
        this.stackMeshes.push(m);
      }
    }
  }

  /** Sent home for good (the March North's forward hall was lost). */
  dispose(): void {
    this.release();
    this.removed = true;
    scene.remove(this.m.group);
  }
}

// ───────────────────────────── Lists & API ─────────────────────────────

export const enemies: Enemy[] = [];
export const soldiers: Soldier[] = [];
export const rangers: Soldier[] = [];
export const workers: Worker[] = [];

/** Other friendly things out on the field that enemies fight (the March North's battering ram). */
export const escorts: Target[] = [];

const _defenders: Target[] = [];
/** Hero, soldiers, rangers and escorts: everything enemies can fight. */
export function defenders(): Target[] {
  _defenders.length = 0;
  _defenders.push(hero);
  for (const s of soldiers) _defenders.push(s);
  for (const s of rangers) _defenders.push(s);
  for (const e of escorts) if (e.alive) _defenders.push(e);
  return _defenders;
}

const _sep: Enemy[] = [];

function separate(): void {
  const list = _sep;
  list.length = 0;
  for (const e of enemies) if (e.alive && e.climbT <= 0 && e.emergeT <= 0) list.push(e);
  const blockers = defenders();
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if (a.flying !== b.flying) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const rr = a.r + b.r;
      if (Math.abs(dx) > rr || Math.abs(dz) > rr) continue;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = rr - d;
        const nx = dx / d;
        const nz = dz / d;
        let wa = b.r / rr;
        let wb = a.r / rr;
        // Camp guards give way to anyone on the march, so a ram rolling out can't get wedged.
        if (a.guard && !b.guard) {
          wa = 1;
          wb = 0;
        } else if (b.guard && !a.guard) {
          wa = 0;
          wb = 1;
        }
        a.x -= nx * push * wa;
        a.z -= nz * push * wa;
        b.x += nx * push * wb;
        b.z += nz * push * wb;
      }
    }
    if (a.flying) continue;
    for (const u of blockers) {
      if (!u.alive) continue;
      const dx = a.x - u.x;
      const dz = a.z - u.z;
      const rr = a.r + u.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        a.x += (dx / d) * (rr - d);
        a.z += (dz / d) * (rr - d);
      }
    }
  }
  for (const a of list) {
    if (a.flying || a.d.ethereal) continue;
    // Separation must never shove anyone into a building or off the side of the field: a crowd
    // pressing on the keep or bunched on a flank would sink in, then snap back out the moment
    // one of them took a step.
    a.x = clamp(a.x, MAP.minX, MAP.maxX);
    // Nor through a standing wall.
    St.pushOutWalls(a, a.r);
    St.pushOut(a, a.r);
  }
}

function updateList<T extends { removed: boolean; update(dt: number): void; dispose(): void }>(list: T[], dt: number): void {
  for (const u of list) u.update(dt);
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].removed) {
      list[i].dispose();
      list.splice(i, 1);
    }
  }
}

export const Units = {
  spawnEnemy(type: EnemyType, x: number, z: number, wave: number, o: SpawnOpts = {}): Enemy {
    const e = new Enemy(type, x, z, wave, o);
    enemies.push(e);
    if (e.isBoss && !o.summoned) {
      Sfx.play('roar');
      G.shake = Math.max(G.shake, 0.4);
    }
    return e;
  },

  addWorker(kind: WorkerKind, site: WorkSite | null = null): Worker {
    const w = new Worker(kind, site);
    workers.push(w);
    return w;
  },

  spawnSoldier(ranged = false): void {
    const list = ranged ? rangers : soldiers;
    const posts = ranged ? RANGER_POSTS : POSTS;
    const used = new Set(list.filter((s) => s.alive).map((s) => s.post));
    const post = posts.find((p) => !used.has(p)) ?? posts[0];
    const s = new Soldier(post, ranged);
    list.push(s);
    if (!G.autotest) burst(s.x, 1, s.z, ranged ? 0x3f7a3a : 0x4f78c4, 10, { speed: 3, up: 4 });
  },

  soldierCap(ranged: boolean): number {
    if (ranged) return St.range.level > 0 ? CFG.ranger.cap[St.range.level - 1] : 0;
    return St.barracks.level > 0 ? CFG.soldier.cap[St.barracks.level - 1] + (Hooks.soldierBonus?.() ?? 0) : 0;
  },

  fillSoldiers(): void {
    for (const ranged of [false, true]) {
      const list = ranged ? rangers : soldiers;
      const cap = Units.soldierCap(ranged);
      while (list.filter((s) => s.alive && !s.band).length < cap) Units.spawnSoldier(ranged);
    }
  },

  /** Soldiers of the garrison (or archers) alive, not counting the warband. */
  garrison(ranged: boolean): number {
    let n = 0;
    for (const s of ranged ? rangers : soldiers) if (s.alive && !s.band) n++;
    return n;
  },

  /** Bring the warband up to `want` (the March North's companies): the missing ones muster at the door. */
  fillBand(want: number): void {
    let have = 0;
    for (const s of soldiers) if (s.alive && s.band) have++;
    for (; have < want; have++) {
      const s = new Soldier(POSTS[0], false);
      s.band = true;
      soldiers.push(s);
      if (!G.autotest) burst(s.x, 1, s.z, 0xd8a03a, 10, { speed: 3, up: 4 });
    }
  },

  refreshDefenders(): void {
    for (const s of soldiers) s.refreshStats();
    for (const s of rangers) s.refreshStats();
  },

  /** The front moved (layout.ts): give the garrison the new line's posts. They walk there. */
  repost(): void {
    POSTS = L.soldierPosts.map((p) => makePost(p, 1.05));
    RANGER_POSTS = L.rangerPosts.map((p) => makePost(p, 2.4));
    for (const [list, posts] of [[soldiers, POSTS], [rangers, RANGER_POSTS]] as const) {
      let i = 0;
      for (const s of list) {
        if (!s.alive || s.band) continue;
        // An archer up on the old wall climbs down first.
        if (s.y > 0) {
          s.x = s.post.foot.x;
          s.z = s.post.foot.z;
          s.y = 0;
        }
        s.post = posts[i++ % posts.length];
      }
    }
  },

  boss(): Enemy | null {
    return enemies.find((e) => e.alive && e.d.boss) ?? enemies.find((e) => e.alive && e.champion) ?? null;
  },

  /** Enemies still to beat this wave (camp guards and routed enemies don't count). */
  aliveCount(): number {
    let n = 0;
    for (const e of enemies) if (e.hostile) n++;
    return n;
  },

  update(dt: number): void {
    updateList(enemies, dt);
    separate();
    updateSally(dt);
    // The warband takes the places nearest the hero; the garrison rings round it when it comes out too.
    let slot = 0;
    for (const s of soldiers) if (s.alive && s.band) s.slot = slot++;
    bandN = slot;
    for (const s of soldiers) if (s.alive && !s.band) s.slot = slot++;
    updateList(soldiers, dt);
    updateList(rangers, dt);
    for (const w of workers) w.update(dt);
    for (let i = workers.length - 1; i >= 0; i--) if (workers[i].removed) workers.splice(i, 1);
  },
};
