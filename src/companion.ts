import * as THREE from 'three';
import { scene } from './engine';
import { CFG, hpScale } from './config';
import { G } from './state';
import { MODE } from './mode';
import { enemies, type Enemy } from './units';
import { hero } from './hero';
import { PadKit, retuneOffer } from './pads';
import { petDragonModel, petCrownGeo, bowlGeo, bowlFoodGeo, eggGeo, makeMesh, updateLook, type PetForm, type UnitModel } from './models';
import { Proj } from './projectiles';
import { burst, puff, spark, text, dropCoins, ring, pop } from './fx';
import { Sfx } from './audio';
import { on, emit } from './events';
import { World } from './world';
import { Support } from './support';
import { angleLerp, clamp } from './util';

/**
 * The pet dragon (Classic). The boss of wave 10 leaves an egg; what hatches lives by the keep, grows a stage after
 * every boss (10 stages) and, when it has been fed, flies beside the hero and fights. It eats once a wave: the hero buys
 * a meal at its bowl, priced against the village's income (CFG.pet), so it costs about the same share all game.
 *
 * Skip meals and it shows: it sulks by its empty bowl, sleeps through the fighting, grumbles when the hero walks past
 * and, hungry two waves in a row, raids the purse and drops the coins by the trees (all there to pick up again; the
 * end of the next wave sweeps them up anyway). How well it was fed decides what it grows into: noble, hearty or
 * scrappy. It's never hurt and never leaves.
 *
 * Supporters (support.ts) have a bowl that never empties: no meals to buy, a golden dragon, a few tricks. It fights
 * exactly as hard as a well-fed one, so paying never makes the siege easier than feeding it with coins.
 *
 * The balance bot plays with ?pet=feed (the default), skip, gold or none.
 */

export const STAGES = ['Hatchling', 'Whelp', 'Fledgling', 'Youngling', 'Juvenile', 'Young Drake', 'Drake', 'Wyrm', 'Great Wyrm', 'Elder Dragon'];
const FORM_NAME: Record<PetForm, string> = { noble: 'Noble', hearty: 'Hearty', scrappy: 'Scrappy', golden: 'Golden' };
const FORM_MUL: Record<PetForm, number> = { noble: 1, golden: 1, hearty: 0.88, scrappy: 0.72 };
const NAMES = ['Ember', 'Cinder', 'Pip', 'Sparky', 'Toast', 'Biscuit', 'Smudge', 'Ash', 'Nugget', 'Scorch'];

/** Where the bowl's pad is, the bowl itself and the dragon's nest (between the keep and the archery range). */
const BOWL_PAD = { x: 5.0, z: 8.7 };
const BOWL = { x: 5.25, z: 11.05 };
const NEST = { x: 4.9, z: 12.6 };

const params = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
/** The bot's way with the dragon: feed it every wave, never feed it, a supporter's, or no dragon at all. */
export type PetPolicy = 'feed' | 'skip' | 'gold' | 'none';
export const petPolicy: PetPolicy = (['feed', 'skip', 'gold', 'none'] as const).find((p) => p === params.get('pet')) ?? 'feed';

/** Classic only, and the bot can play without it. */
const enabled = (): boolean => MODE === 'classic' && !(G.autotest && petPolicy === 'none');

export interface PetSave {
  name: string;
  stage: number;
  form: PetForm;
  fed: boolean;
  streak: number;
  dw: number;
  df: number;
  inc: number[];
  le: number;
  spent: number;
  meals: number;
  raids: number;
}

const P = {
  hatched: false,
  name: NAMES[0],
  /** 1 (hatchling) … 10 (elder). */
  stage: 1,
  form: 'hearty' as PetForm,
  /** Fed for the coming (or current) wave. */
  fed: false,
  /** Waves in a row it went without. */
  streak: 0,
  /** Waves since it last grew, and how many of them it was fed for. */
  dw: 0,
  df: 0,
  /** What the village earned in each of the last few waves (meal prices follow it), and the running total at the last clear. */
  inc: [] as number[],
  le: 0,
  /** Coins spent on meals, meals eaten, raids (for the bot's report). */
  spent: 0,
  meals: 0,
  raids: 0,
  /** Coins it ran off with that the bot hasn't got back yet (the game drops real coins instead). */
  stash: 0,
};

// ───────────────────────────── Meals ─────────────────────────────

const round = (n: number): number => (n < 100 ? Math.round(n / 5) * 5 : n < 1000 ? Math.round(n / 10) * 10 : Math.round(n / 50) * 50);

/** What a meal costs now. */
export function mealCost(): number {
  const c = CFG.pet;
  const w = G.wavesCleared + 1;
  const avg = P.inc.length ? P.inc.reduce((s, v) => s + v, 0) / P.inc.length : 0;
  return round(Math.max(c.mealMin + c.mealPerWave * w, avg * c.meal));
}

const hungry = (): boolean => P.hatched && !P.fed && !Support.owned;

/** The bowl's pad shows: hatched, not fed, between or during waves. */
export function wantsFood(): boolean {
  return enabled() && hungry() && (G.phase === 'build' || G.phase === 'wave') && !(G.autotest && petPolicy === 'skip');
}

function feed(how: 'bowl' | 'scene' | 'free'): void {
  if (!P.hatched || P.fed) return;
  P.fed = true;
  P.meals++;
  P.streak = 0;
  showFood(true);
  if (how !== 'free' && view) {
    Sfx.play('chest', 0.7);
    text(view.x, view.y + 1.6, view.z, pick(['*happy chomping*', '*crunch crunch*', 'Yum!', '*purrs like a furnace*']), 'gold', 1.6);
    view.hearts = 2.5;
    view.wake = true;
  }
  emit('statsChanged');
}

/** Pay for a meal from the purse (the growth scene's button). False if the purse is short. */
export function feedFromPurse(): boolean {
  const cost = mealCost();
  if (!hungry() || G.coins < cost) return false;
  G.coins -= cost;
  P.spent += cost;
  feed('scene');
  return true;
}

// ───────────────────────────── The world: bowl, nest, dragon ─────────────────────────────

interface View {
  m: UnitModel | null;
  form: PetForm;
  crown: THREE.Mesh | null;
  x: number;
  y: number;
  z: number;
  facing: number;
  /** Current size (eases toward the stage's). */
  size: number;
  cd: number;
  target: Enemy | null;
  retarget: number;
  emoteT: number;
  hearts: number;
  stillT: number;
  /** Just fed: hop up from the nest. */
  wake: boolean;
  /** Raid flight: where the coins go, how far along (0–1), and the coins. */
  raid: { x: number; z: number; t: number; coins: number } | null;
  /** A supporter's loop-the-loop (seconds left). */
  trick: number;
}

let view: View | null = null;
let bowl: THREE.Mesh | null = null;
let food: THREE.Mesh | null = null;
let foodT = 0;
let egg: THREE.Mesh | null = null;

const pick = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)];
const stageSize = (): number => CFG.pet.size[clamp(P.stage, 1, 10) - 1] * (P.form === 'scrappy' ? 0.88 : 1);
const lookForm = (): PetForm => (Support.owned ? 'golden' : P.form);

function showFood(on: boolean): void {
  if (!food) return;
  food.visible = on;
  foodT = on ? 2.2 : 0;
  if (on) pop(food, 0.35);
}

function buildBowl(): void {
  if (bowl || G.autotest) return;
  bowl = makeMesh(bowlGeo());
  bowl.position.set(BOWL.x, 0, BOWL.z);
  scene.add(bowl);
  food = makeMesh(bowlFoodGeo(), true, false);
  food.position.set(BOWL.x, 0, BOWL.z);
  food.visible = false;
  scene.add(food);
}

/** Make (or remake, after a change of form) the dragon's model. */
function syncModel(): void {
  if (!P.hatched) return;
  if (!view) {
    view = { m: null, form: lookForm(), crown: null, x: NEST.x, y: 0.3, z: NEST.z, facing: 0, size: stageSize(), cd: 1, target: null, retarget: 0, emoteT: 3, hearts: 0, stillT: 0, wake: false, raid: null, trick: 0 };
  }
  if (G.autotest) return;
  const form = lookForm();
  if (view.m && view.form === form) {
    if (view.crown) view.crown.visible = form === 'golden' && P.stage >= 5;
    return;
  }
  if (view.m) scene.remove(view.m.group);
  view.form = form;
  view.m = petDragonModel(form);
  view.crown = makeMesh(petCrownGeo(), true, false);
  view.crown.position.set(0, 0.84, 1.3);
  view.crown.visible = form === 'golden' && P.stage >= 5;
  view.m.body.add(view.crown);
  scene.add(view.m.group);
}

/** Every simulation tick. */
export function updatePet(dt: number): void {
  if (!enabled() || !P.hatched || !view) return;
  if (G.autotest) countFoes();
  const v = view;
  // The meal disappears from the bowl a moment after it's served (a supporter's stays heaped).
  if (food) {
    if (Support.owned) food.visible = true;
    else if (foodT > 0) {
      foodT -= dt;
      if (foodT <= 0) food.visible = false;
    }
  }
  const want = stageSize();
  v.size += (want - v.size) * Math.min(1, dt * 1.5);
  const active = !hungry();
  if (v.raid && v.raid.t < 0) {
    // Eyeing the purse until its banner is up, so the flight is seen.
    v.raid.t += dt / RAID_FLIGHT;
    sulk(v, dt);
    if (v.raid.t >= 0) text(v.x, v.y + 1 + v.size, v.z, '*grabs your purse*', 'red', 1.6);
  } else if (v.raid) raidFlight(v, dt);
  else if (!active) sulk(v, dt);
  else if (G.phase === 'wave' && enemies.some((e) => e.alive && e.hostile)) fight(v, dt);
  else follow(v, dt);
  place(v, dt, (active && !v.raid) || (v.raid && v.raid.t >= 0) ? 'fly' : 'rest');
}

/** Hungry: curled up by the empty bowl. Grumbles when the hero comes near. */
function sulk(v: View, dt: number): void {
  v.target = null;
  const dx = NEST.x - v.x;
  const dz = NEST.z - v.z;
  const d = Math.hypot(dx, dz);
  if (d > 0.2) {
    const step = Math.min(d, 6 * dt);
    v.x += (dx / d) * step;
    v.z += (dz / d) * step;
    v.facing = angleLerp(v.facing, Math.atan2(dx, dz), Math.min(1, dt * 4));
  } else v.facing = angleLerp(v.facing, Math.atan2(BOWL.x - v.x, BOWL.z - v.z), Math.min(1, dt * 2));
  v.y += (0.45 * v.size - v.y) * Math.min(1, dt * 3);
  v.emoteT -= dt;
  if (v.emoteT > 0 || G.autotest) return;
  const near = hero.alive && Math.hypot(hero.x - v.x, hero.z - v.z) < 4.5;
  v.emoteT = near ? 2.6 + Math.random() * 1.5 : 5 + Math.random() * 3;
  const grumpy = P.streak >= CFG.pet.raidFrom - 1;
  const lines = near
    ? grumpy
      ? ['*stomach rumbles*', '*glares at the empty bowl*', '😤', '*smoke from the nostrils*', '*taps the bowl with a claw*']
      : ['🍖?', '*sad little growl*', '*looks at you, then the bowl*', '*sniff sniff*', '*tiny hungry squeak*']
    : ['z z z', '*rumble*', '…'];
  text(v.x, v.y + 1.2 + v.size, v.z, pick(lines), near ? '' : 'dim', 1.8);
}

/** Fed, nothing to fight: stays at the hero's shoulder. Stand still beside it for a cuddle. */
function follow(v: View, dt: number): void {
  v.target = null;
  const side = hero.facing + Math.PI * 0.75;
  const tx = hero.alive ? hero.x + Math.sin(side) * 1.6 : NEST.x;
  const tz = hero.alive ? hero.z + Math.cos(side) * 1.6 : NEST.z;
  steerTo(v, tx, tz, 1.3 + v.size * 0.6, 9, dt);
  if (hero.alive && !hero.moving && Math.hypot(hero.x - v.x, hero.z - v.z) < 2.8) v.stillT += dt;
  else v.stillT = 0;
  if (v.stillT > 1.5 && v.hearts <= 0 && !G.autotest) {
    v.hearts = 2;
    v.stillT = -4;
    text(v.x, v.y + 1 + v.size, v.z, pick(['💛', '*nuzzles*', '*happy rumble*', '*rolls over*']), 'gold', 1.5);
    // A supporter's dragon shows off.
    if (Support.owned && Math.random() < 0.6) v.trick = 1.4;
  }
}

/** Fed, in a fight: fireballs at whatever is near the hero, or at whatever is closest to the keep. */
function fight(v: View, dt: number): void {
  v.retarget -= dt;
  if (v.retarget <= 0 || !v.target?.alive) {
    v.retarget = 0.4;
    v.target = chooseTarget();
  }
  const t = v.target;
  if (!t) {
    follow(v, dt);
    return;
  }
  // Hover a few units short of it, on the hero's side.
  const ax = hero.alive ? hero.x : 0;
  const az = hero.alive ? hero.z : 8;
  let dx = ax - t.x;
  let dz = az - t.z;
  const L = Math.hypot(dx, dz) || 1;
  dx /= L;
  dz /= L;
  const keep = Math.min(6, L);
  steerTo(v, t.x + dx * keep, t.z + dz * keep, 2.2 + v.size * 0.8, 10, dt);
  v.facing = angleLerp(v.facing, Math.atan2(t.x - v.x, t.z - v.z), Math.min(1, dt * 6));
  v.cd -= dt;
  const range = CFG.pet.range;
  if (v.cd <= 0 && Math.hypot(t.x - v.x, t.z - v.z) < range) {
    v.cd = CFG.pet.interval;
    const flight = clamp(Math.hypot(t.x - v.x, t.z - v.z) / 16, 0.3, 0.8);
    const dmg = CFG.pet.dmg * hpScale(Math.max(1, G.wave)) * CFG.pet.stageMul[P.stage - 1] * FORM_MUL[Support.owned ? 'golden' : P.form];
    const fx = Math.sin(v.facing);
    const fz = Math.cos(v.facing);
    Proj.fireball(v.x + fx * v.size, v.y + 0.3, v.z + fz * v.size, t.x + t.vx * flight, t.z + t.vz * flight, t.flying ? t.aimY : 0.3, dmg, CFG.pet.splash, dmg * CFG.pet.burn, flight);
    fired += dmg * (1 + CFG.pet.burn);
    if (!G.autotest) Sfx.at('fire', v.x, v.z, 0.35);
  }
}

function chooseTarget(): Enemy | null {
  let best: Enemy | null = null;
  let bd = Infinity;
  // Near the hero first.
  if (hero.alive) {
    for (const e of enemies) {
      if (!e.alive || !e.hostile) continue;
      const d = Math.hypot(e.x - hero.x, e.z - hero.z);
      if (d < 12 && d < bd) {
        bd = d;
        best = e;
      }
    }
    if (best) return best;
  }
  // Otherwise whatever has got closest to the keep.
  for (const e of enemies) {
    if (!e.alive || !e.hostile) continue;
    const d = Math.hypot(e.x, e.z - 13);
    if (d < bd) {
      bd = d;
      best = e;
    }
  }
  return best && best.z > CFG.map.wallZ - 22 ? best : null;
}

function steerTo(v: View, tx: number, tz: number, ty: number, speed: number, dt: number): void {
  const dx = tx - v.x;
  const dz = tz - v.z;
  const L = Math.hypot(dx, dz);
  if (L > 0.05) {
    const step = Math.min(L, speed * dt * Math.min(1, L / 2 + 0.3));
    v.x += (dx / L) * step;
    v.z += (dz / L) * step;
    if (L > 0.4) v.facing = angleLerp(v.facing, Math.atan2(dx, dz), Math.min(1, dt * 5));
  }
  v.y += (ty + Math.sin(G.time * 2.2) * 0.12 - v.y) * Math.min(1, dt * 3);
}

/** Seconds for the raid's flight out to the trees and back. */
const RAID_FLIGHT = 3;
/** Seconds the raid waits after the build phase starts, for its banner to come up after the wave's. */
const RAID_WAIT = 3.5;

/** Hungry too long: off with some coins, dropped by the trees. */
function raidFlight(v: View, dt: number): void {
  const r = v.raid!;
  r.t += dt / RAID_FLIGHT;
  const k = Math.min(1, r.t);
  const sx = NEST.x;
  const sz = NEST.z;
  // Out to the trees and back.
  const out = k < 0.5 ? k * 2 : (1 - k) * 2;
  const tx = sx + (r.x - sx) * out;
  const tz = sz + (r.z - sz) * out;
  v.facing = angleLerp(v.facing, Math.atan2(tx - v.x, tz - v.z), Math.min(1, dt * 6));
  v.x = tx;
  v.z = tz;
  v.y = 0.4 + Math.sin(k * Math.PI) * 4;
  if (r.coins > 0 && k >= 0.5) {
    dropCoins(r.x, r.z, r.coins);
    burst(r.x, 0.6, r.z, 0xffd54a, 16, { speed: 4, up: 4 });
    Sfx.at('steal', r.x, r.z, 0.7);
    r.coins = 0;
  }
  if (k >= 1) v.raid = null;
}

function place(v: View, dt: number, how: 'fly' | 'rest'): void {
  const m = v.m;
  if (!m) return;
  m.group.position.set(v.x, v.y, v.z);
  let spin = 0;
  if (v.trick > 0) {
    v.trick = Math.max(0, v.trick - dt);
    spin = (1 - v.trick / 1.4) * Math.PI * 2;
  }
  m.group.rotation.set(spin ? -spin : 0, v.facing, 0);
  m.group.scale.setScalar(v.size * (how === 'rest' ? 1 + Math.sin(G.time * 1.6) * 0.025 : 1));
  if (how === 'fly') m.anim(dt, true, 1, 1);
  else {
    // Curled up: wings drooping, head down.
    m.phase = -Math.PI / 2;
    m.anim(0, false, 0, 1);
    m.body.rotation.x = 0.18;
  }
  updateLook(m, dt, null, G.time);
  if (v.hearts > 0) {
    v.hearts -= dt;
    if (Math.random() < dt * 5) burst(v.x, v.y + v.size, v.z, 0xff7aa8, 1, { glow: true, speed: 0.6, up: 1.6, life: 0.7, size: 0.16 });
  }
  if (Support.owned && Math.random() < dt * 2.5) burst(v.x, v.y + v.size * 0.5, v.z, 0xffe27a, 1, { glow: true, speed: 0.4, up: 0.8, life: 0.6, size: 0.1 });
}

// ───────────────────────────── The rhythm: waves, hunger, raids, growing up ─────────────────────────────

/** A boss wave just ended with a hatching or a growth to show: the scene's view (main.ts opens it). */
let sceneDue: 'hatch' | 'grow' | null = null;

function onWaveClear(w: number): void {
  if (!enabled()) return;
  // What the village earned this wave (meal prices follow it).
  const earned = G.stats.earned - P.le;
  P.le = G.stats.earned;
  if (w > 1) {
    P.inc.push(Math.max(0, earned));
    if (P.inc.length > 3) P.inc.shift();
  }
  // The bot's raided coins come back at the end of the next wave, as the real ones would be swept up.
  if (P.stash > 0) {
    G.coins += P.stash;
    P.stash = 0;
  }
  if (!P.hatched) {
    if (w >= CFG.pet.hatch && w % 10 === 0) hatch();
    return;
  }
  // This wave's meal is eaten.
  P.dw++;
  if (P.fed || Support.owned) P.df++;
  else P.streak++;
  P.fed = false;
  if (w % 10 === 0 && P.stage < STAGES.length) grow();
  else if (w % 10 === 0) settleForm();
}

function hatch(): void {
  P.hatched = true;
  P.stage = 1;
  P.form = 'hearty';
  P.dw = P.df = 0;
  P.streak = 0;
  if (P.inc.length === 0) P.inc.push(Math.max(0, G.stats.earned / Math.max(1, G.wavesCleared)));
  buildBowl();
  syncModel();
  // Its first meal is on the house.
  feed('free');
  sceneDue = 'hatch';
}

/** Meals eaten and waves since the last growth, kept for the scene after the count starts over. */
let lastFed = 0;
let lastOf = 0;

/** How it was fed since it last grew decides what it grows into. */
function settleForm(): void {
  lastFed = P.df;
  lastOf = P.dw;
  const share = P.dw ? P.df / P.dw : 1;
  P.form = share >= 0.8 ? 'noble' : share >= 0.5 ? 'hearty' : 'scrappy';
  P.dw = P.df = 0;
}

function grow(): void {
  P.stage++;
  settleForm();
  syncModel();
  sceneDue = 'grow';
}

/** Build phase: a supporter's bowl fills itself; a dragon hungry too long goes raiding. */
function onBuild(): void {
  if (!enabled() || !P.hatched) return;
  if (Support.owned) {
    feed('free');
    return;
  }
  retuneOffer('bowl', { name: `Feed ${P.name}`, cost: mealCost(), desc: `${P.name} fights beside you next wave` });
  if (P.streak >= CFG.pet.raidFrom && G.wavesCleared % 10 !== 0) raid();
}

function raid(): void {
  const c = CFG.pet;
  const share = Math.min(c.raidMax, c.raid * (1 + 0.25 * (P.streak - c.raidFrom)));
  const coins = Math.floor(G.coins * share);
  if (coins < 5) return;
  G.coins -= coins;
  P.raids++;
  if (G.autotest || !view) {
    P.stash += coins;
    return;
  }
  // Somewhere inside the walls, by the trees.
  let spot = { x: -18, z: 18 };
  for (let i = 0; i < 30; i++) {
    const p = World.chestSpot();
    if (p.z > CFG.map.wallZ + 6 && Math.hypot(p.x - NEST.x, p.z - NEST.z) > 10) {
      spot = p;
      break;
    }
  }
  view.raid = { x: spot.x, z: spot.z, t: -RAID_WAIT / RAID_FLIGHT, coins };
  Sfx.at('roar', view.x, view.z, 0.5);
  emit('happening', { title: '🐉 Raided!', sub: `Hungry ${P.name} flew off with ${coins} coins` });
}

// ───────────────────────────── The scene after a boss ─────────────────────────────

export interface PetScene {
  kind: 'hatch' | 'grow';
  crest: string;
  title: string;
  sub: string;
  lines: string[];
  /** "Fed 7 of 10 waves" style meter, or null. */
  meter: { fed: number; of: number } | null;
  name: string;
  /** The meal button's label, or null when it isn't hungry. */
  feed: string | null;
  canFeed: boolean;
  supporter: boolean;
}

/** A hatching or a growth is waiting to be shown. */
export const sceneWaiting = (): boolean => sceneDue !== null && P.hatched;

/** The scene to show now (once), or null. */
export function takeScene(): PetScene | null {
  const kind = sceneDue;
  sceneDue = null;
  if (!kind || !P.hatched) return null;
  const n = P.name;
  const stage = STAGES[P.stage - 1];
  const cost = mealCost();
  const feedLabel = hungry() ? `🍖 Feed ${n} · 🪙 ${cost}` : null;
  if (kind === 'hatch') {
    return {
      kind, crest: '🥚', title: 'The Chieftain had an egg!', sub: 'It just hatched by the keep. It thinks you are its mother.', meter: null, name: n,
      lines: [
        'A fed dragon flies beside the hero and breathes fire at whatever is closest.',
        'It eats once a wave: buy its meal at the bowl beside the keep. This one is on the house.',
        'A hungry dragon sulks by its bowl and sleeps through the fighting, and it doesn’t stay sulky for long…',
      ],
      feed: null, canFeed: false, supporter: Support.owned,
    };
  }
  const form = Support.owned ? 'golden' : P.form;
  const lines: string[] = [];
  if (form === 'golden') lines.push(`Its bowl never empties. ${n} is golden, glowing and insufferably pleased with itself.`);
  else if (form === 'noble') lines.push(`Well fed, ${n} grew up noble: sapphire scales and a proper fire.`);
  else if (form === 'hearty') lines.push(`Fed now and then, ${n} grew up hearty. Stronger fire comes with more regular meals.`);
  else lines.push(`Mostly hungry, ${n} grew up scrappy: small, grey and a little bitter about it. Its fire is weaker.`);
  if (P.stage === STAGES.length) lines.push(`${n} is fully grown. It will remember every meal.`);
  return {
    kind, crest: '🐉', title: `${n} grew!`, sub: `Now a ${FORM_NAME[form]} ${stage} (stage ${P.stage} of ${STAGES.length})`,
    meter: Support.owned || !lastOf ? null : { fed: lastFed, of: lastOf }, name: n, lines,
    feed: feedLabel, canFeed: G.coins >= cost, supporter: Support.owned,
  };
}

export function renamePet(name: string): void {
  const n = name.replace(/[^\p{L}\p{N} '\-]/gu, '').trim().slice(0, 14);
  if (n) P.name = n;
  retuneOffer('bowl', { name: `Feed ${P.name}` });
}

/** Test mode: the supporter switch. */
export function setSupporterTest(onOff: boolean): void {
  Support.setTest(onOff);
  if (onOff) feed('free');
  syncModel();
}

/** Seconds since the scene opened (the game is paused: this is real time). */
let sceneT = 0;

/** While the scene is open: the dragon at the hero's side, growing into its new size (out of the egg, first). */
export function sceneTick(dt: number, kind: 'hatch' | 'grow'): void {
  const v = view;
  if (!v?.m) return;
  sceneT += dt;
  if (egg) egg.rotation.z = Math.sin(sceneT * 34) * 0.06 * Math.min(1, sceneT * 2);
  // A hatchling waits for the egg to crack; a growth swells up after a beat.
  const start = kind === 'hatch' ? 0.95 : 0.5;
  if (sceneT > start) v.size += (stageSize() - v.size) * Math.min(1, dt * 3.5);
  v.m.group.visible = kind !== 'hatch' || sceneT > start;
  v.x += (hero.x + 1.7 - v.x) * Math.min(1, dt * 4);
  v.z += (hero.z + 0.6 - v.z) * Math.min(1, dt * 4);
  v.y += (1.2 + v.size * 0.5 - v.y) * Math.min(1, dt * 4);
  v.facing = angleLerp(v.facing, 0, Math.min(1, dt * 4));
  place(v, dt, 'fly');
  if (sceneT > start && Math.random() < dt * 8) burst(v.x, v.y + v.size * 0.6, v.z, Support.owned ? 0xffe27a : 0xfff2c0, 1, { glow: true, speed: 1.2, up: 1.4, life: 0.6, size: 0.14 });
}

/** The scene opens: a growth starts small and pops up to its new size; a hatching cracks the egg. */
export function sceneStart(kind: 'hatch' | 'grow'): void {
  const v = view;
  if (!v) return;
  sceneT = 0;
  v.x = hero.x + 1.7;
  v.z = hero.z + 0.6;
  v.y = 1.4;
  if (kind === 'grow') {
    v.size = CFG.pet.size[Math.max(0, P.stage - 2)];
    window.setTimeout(() => {
      burst(v.x, v.y, v.z, 0xfff2c0, 26, { glow: true, speed: 4, up: 4, life: 0.8 });
      ring(v.x, v.z, 0xffd54a, 2.6, 0.6);
      Sfx.play('levelup', 0.8);
    }, 500);
  } else {
    v.size = 0.05;
    if (!G.autotest) {
      egg = makeMesh(eggGeo());
      egg.position.set(v.x, 0, v.z);
      scene.add(egg);
      Sfx.play('thunk', 0.6);
      window.setTimeout(() => {
        if (!egg) return;
        burst(egg.position.x, 0.8, egg.position.z, 0xf2ead8, 24, { speed: 4, up: 5, size: 0.18, life: 0.9 });
        puff(egg.position.x, 0.6, egg.position.z, 0xf2ead8, { n: 8, size: 0.5 });
        spark(egg.position.x, 1, egg.position.z, 0xffe27a, 1.6, 0.5);
        Sfx.play('chest');
        scene.remove(egg);
        egg = null;
      }, 950);
    }
  }
}

export function sceneEnd(): void {
  if (egg) {
    scene.remove(egg);
    egg = null;
  }
  if (view?.m) view.m.group.visible = true;
}

// ───────────────────────────── Setup, saving, skipping ahead ─────────────────────────────

/** The bowl's pad (called with the other pads, before the world is laid out). */
export function petSlots(): void {
  if (MODE !== 'classic') return;
  PadKit.def({
    id: 'bowl', temp: true, group: 'Dragon', pad: BOWL_PAD,
    hide: () => !wantsFood(),
    stages: [{ name: `Feed ${P.name}`, icon: '🍖', cost: 50, desc: 'It fights beside you next wave', buy: (s) => {
      // The pad comes back next wave for the next meal.
      s.stage = 0;
      P.spent += mealCost();
      feed('bowl');
    } }],
  });
}

export function initPet(): void {
  on('waveClear', (a) => onWaveClear((a as { wave: number }).wave));
  on('happening', (a) => {
    if (a === 'build') onBuild();
  });
}

export function petSave(): PetSave | undefined {
  if (!P.hatched) return undefined;
  return { name: P.name, stage: P.stage, form: P.form, fed: P.fed, streak: P.streak, dw: P.dw, df: P.df, inc: [...P.inc], le: P.le, spent: P.spent, meals: P.meals, raids: P.raids };
}

export function petRestore(d: PetSave | undefined, earned: number): void {
  P.le = earned;
  if (!d || !enabled()) return;
  Object.assign(P, { ...d, hatched: true, inc: [...(d.inc ?? [])] });
  buildBowl();
  syncModel();
  if (P.fed) showFood(false);
}

/** Skipping ahead (test tools, "Start further on"): a dragon of the right age, hungry for its next meal. */
export function petJump(toCleared: number): void {
  if (!enabled()) return;
  // The next clear's income counts from here, not from the start of the game.
  P.le = G.stats.earned;
  if (toCleared < CFG.pet.hatch) return;
  P.hatched = true;
  P.stage = clamp(Math.floor(toCleared / 10), 1, STAGES.length);
  P.form = 'hearty';
  P.fed = false;
  P.streak = 0;
  P.dw = toCleared % 10;
  P.df = P.dw;
  P.le = G.stats.earned;
  P.inc = [Math.max(0, G.stats.earned / Math.max(1, toCleared)) * 1.4];
  buildBowl();
  syncModel();
}

/** Anonymous play stats (stats.ts): how the dragon is doing. Never its name. */
export function petStats(): Record<string, string | number | boolean> {
  if (!enabled() || !P.hatched) return {};
  return { pet_stage: P.stage, pet_form: Support.owned ? 'golden' : P.form, pet_fed: P.fed || Support.owned, pet_hungry_streak: P.streak, supporter: Support.owned };
}

/** The bot's report column. */
// The balance bot's measure of the dragon's weight: the damage it threw (one target each, burn included) against all
// the enemy health that came at the village since it hatched.
let fired = 0;
let foeHp = 0;
const seen = new WeakSet<Enemy>();
function countFoes(): void {
  for (const e of enemies) {
    if (!e.alive || seen.has(e)) continue;
    seen.add(e);
    foeHp += e.maxHp;
  }
}

export function petNote(): Record<string, string | number> | undefined {
  if (!enabled() || !P.hatched) return undefined;
  const fire = foeHp ? Math.round((fired / foeHp) * 1000) / 10 : 0;
  return { st: P.stage, form: Support.owned ? 'golden' : P.form, meals: P.meals, spent: P.spent, raids: P.raids, meal: mealCost(), fire };
}

export const Pet = {
  get hatched(): boolean {
    return P.hatched;
  },
  get name(): string {
    return P.name;
  },
  get hungry(): boolean {
    return hungry();
  },
  /** Test tools (window.HH.Pet): the whole state, and a scene on demand. */
  get state(): typeof P {
    return P;
  },
  testScene(kind: 'hatch' | 'grow'): void {
    sceneDue = kind;
  },
};
