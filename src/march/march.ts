/**
 * The March North: a second game alongside Classic, played on one map that keeps growing north.
 *
 *   The valley     Hold it for ten waves, as in Classic (enemies find their way round buildings).
 *   Each land      Its people raise a fortress at the far end. Build a ram (or a catapult), walk
 *                  it there (your soldiers follow you out), break the gate, beat the lord and stand
 *                  on his banner. Where the road forks there are two holds: the one you take picks
 *                  whose land comes next.
 *   The front      moves up behind the fortress: a new wall line, a forward base to build in the
 *                  courtyard, an outpost and a village to free out on the next field, and the old
 *                  wall, now inside, to keep or tear down. If the enemy takes the hall back, the
 *                  front falls back a line.
 *
 * Research and the castle stay at home; forward bases buy off the walk back piece by piece. Some
 * waves come after a longer lull, to go back and see to things. The lands are shuffled for each
 * game (plan.ts). Everything is done by walking: no orders. Shared code calls in through hooks.ts.
 */
import { G, addCoins } from '../state';
import { CFG, waveClearBonus } from '../config';
import { L } from '../layout';
import { Hooks } from '../hooks';
import { isMarch } from '../mode';
import { on, emit } from '../events';
import { costOf, getSlot, refreshPads } from '../pads';
import * as St from '../structures';
import { Units, enemies, soldiers, escorts } from '../units';
import { camps } from '../camps';
import { hero, SPAWN } from '../hero';
import { Nav } from '../nav';
import { gainXp } from '../progress';
import { Diff } from '../difficulty';
import { Save, type SaveData } from '../save';
import { UI } from '../ui';
import { Sfx } from '../audio';
import { text, dropCoins, puff } from '../fx';
import { land } from '../world';
import type { Objective } from '../tutorial';
import { SPOT, fortN, fortS, holdAt, lineZ, type MarchLayout } from './layout';
import { FACTIONS, bossFor } from './factions';
import { newSeed, planLands } from './plan';
import { Acts, Region, refundOf } from './region';
import { MS, ahead, regionOf } from './state';
import type { Fortress, FortSave } from './fortress';
import { rollOut, type SiegeKind } from './ram';
import * as Base from './base';
import { defineArmy, refillBand, bandSize } from './army';
import { VILLAGE_INFO } from './village';

/** Waves of the valley before the Warlord raises his fortress; waves in each later land before its people raise theirs. */
export const ERA1 = 10;
export const ERA = 8;
/** Lulls: after taking a fortress, after losing one, and before every fifth wave. */
const REST_CAPTURE = 60;
const REST_FALL = 30;
const REST_LULL = 25;

const lay = L as MarchLayout;
let horizon: { dispose(): void } | null = null;
let hintT = 0;
let spawnT = 0;
/** Seconds until a banner that waits for another to finish. */
const news: { t: number; show: () => void }[] = [];
const later = (t: number, show: () => void): void => void news.push({ t, show });

// ───────────────────────────── Lands ─────────────────────────────

/** Lay land r out, from the seed and the forks taken so far. */
function openLand(r: number): Region {
  const plan = planLands(MS.seed, r, MS.chose)[r - 1];
  const next = plan.fork ? plan.fork.map((id) => FACTIONS[id]) : null;
  const reg = new Region(r, plan, next);
  MS.regions[r - 1] = reg;
  return reg;
}

/** Plain country north of the last land laid out, fading into forest and mountains. */
function layHorizon(): void {
  horizon?.dispose();
  const z0 = lineZ(MS.regions.length) - 1;
  horizon = land({
    z0, z1: z0 - 80, seed: MS.seed * 13 + MS.regions.length, tint: null, bare: [], line: null, gravel: [],
    roads: [[[0, z0], [0, z0 - 40]]], clear: [], groves: [], veins: [], horizon: true,
  });
}

/** How far north the hero may go: up to the fortress ahead, into its courtyard once it's up. */
function setLimit(): void {
  const next = ahead();
  const up = !!next && next.forts.some((f) => f.state !== 'hidden');
  lay.minZ = up ? fortN(MS.front + 1) + 1 : fortS(MS.front + 1);
}

/** The front is line k now (forward, or back). */
function setFront(k: number): void {
  MS.front = k;
  lay.setFront(k);
  Units.repost();
  Nav.invalidate();
  setLimit();
  const p = Base.spawnPoint();
  SPAWN.x = p.x;
  SPAWN.z = p.z;
}

// ───────────────────────────── The story ─────────────────────────────

/** The fortress ahead goes up. */
function reveal(animate: boolean): void {
  const reg = ahead();
  if (!reg || reg.forts.some((f) => f.state !== 'hidden')) return;
  reg.raise(animate);
  setLimit();
  // Off the line the walls rise on.
  const s = fortS(reg.r);
  if (hero.z < s + 1.6 && hero.z > fortN(reg.r) - 2) hero.z = s + 1.6;
  if (!animate) return;
  for (const f of reg.forts) f.fillGuards(G.wavesCleared + 1);
  const lord = CFG.enemies[reg.faction.lord].name;
  later(2.8, () => {
    if (reg.land.fork) {
      const [a, b] = reg.land.fork.map((id) => FACTIONS[id].land);
      UI.banner('The road forks', `Two holds bar the way: west to ${a}, east to ${b}. Take one`, 'act', 6);
    } else UI.banner(`${lord}'s fortress`, 'Build a battering ram and walk beside it to the gate', 'act', 5);
    Sfx.play('act');
  });
  emit('march', 'fortress');
}

/** A banner is yours: the hold comes down, the front moves north and the next land opens. */
function capture(f: Fortress, animate: boolean): void {
  if (f.state === 'taken') return;
  const reg = regionOf(f.hold.region)!;
  const r = reg.r;
  f.fall(animate);
  for (const o of reg.forts) if (o !== f && o.state !== 'abandoned') o.abandon(animate);
  if (reg.land.fork) MS.chose[r] = f.hold.side as -1 | 1;
  for (const e of MS.siege) e.dispose();
  MS.siege.length = 0;
  Base.prepareBase(f);
  Base.hallOf(f).mend();
  // Their next people regroup: the first two waves come thinner while the new line goes up.
  MS.ease = [0.6, 0.8];
  setFront(r);
  // Losing their fortress breaks the wave still out on the field: they run.
  for (const e of enemies) if (e.alive && e.hostile) e.rout();
  MS.since = G.wavesCleared;
  if (!regionOf(r + 1)) {
    openLand(r + 1);
    layHorizon();
  }
  // The next land's village is held from the start.
  regionOf(r + 1)?.village?.fillGuards(G.wavesCleared + 1);
  refreshPads(true);
  if (!animate) return;
  const w = G.wavesCleared + 1;
  // The lord's war chest: enough to put up the first of the new wall line and its towers.
  const coins = Math.round(waveClearBonus(w) * 6 * Diff.coins(w));
  dropCoins(f.claim.x, f.claim.z + 1.5, coins);
  gainXp(40 + w * 6);
  text(f.claim.x, 4.5, f.claim.z, `The fortress is yours! +${coins}`, 'gold big', 2.6);
  const next = ahead()!;
  UI.banner('The front moves north', 'Build your new wall line. Your forward base is in the courtyard.', 'act', 5);
  later(5.4, () => {
    UI.banner(next.faction.land, next.faction.sub, 'act', 4.4);
    Sfx.play('act');
  });
  Sfx.play('act');
  // Time to dig in before the next wave.
  if (G.phase === 'build') {
    G.buildTimer += REST_CAPTURE;
    G.buildTotal += REST_CAPTURE;
  } else MS.rest += REST_CAPTURE;
  emit('march', 'captured');
  if (G.phase === 'build') Save.write();
}

/** The front's hall has fallen: the enemy takes the fortress back and the front falls back a line. */
function fallBack(): void {
  const f = MS.front;
  if (f < 1) return;
  const reg = regionOf(f)!;
  const lost = reg.taken;
  // Everything you built from the fortress north lies in ruins.
  for (const s of St.allStructures()) if (s.alive && s.kind !== 'keep' && s.z < fortS(f) + 2) St.ruin(s);
  if (lost) {
    Base.ruinBase(lost);
    lost.retake();
  }
  regionOf(f + 1)?.village?.lose();
  // The line behind takes the brunt again: walls torn down there come back as ruins to rebuild.
  for (let k = 0; k < CFG.map.segCount; k++) {
    const i = lay.lineFirst[f - 1] + k;
    if (!MS.torn.delete(i)) continue;
    const s = getSlot('wall' + i);
    if (s && s.stage > 0) {
      // Rubble where it stood, to rebuild.
      s.rebuild?.(s);
      if (s.struct) St.ruin(s.struct);
      else s.destroyed = true;
    }
    // Not torn down any more (loading the game mustn't tear it down again).
    const t = getSlot('tear' + i);
    if (t) t.stage = 0;
  }
  // The siege pads and the banner are there to be used again.
  for (const id of [`r${f}ram`, `r${f}catapult`, ...reg.forts.map((o) => o.id + 'claim')]) {
    const s = getSlot(id);
    if (!s) continue;
    s.stage = 0;
    s.paid = 0;
  }
  // Engines out on the field are lost with it.
  for (const e of MS.siege) e.dispose();
  MS.siege.length = 0;
  MS.ease = [0.7];
  setFront(f - 1);
  MS.since = G.wavesCleared;
  // The rest of the wave stays to hold what they've taken; war camps pitched past the fortress
  // are inside their lines now (and would only send men to beat on its walls).
  for (const e of enemies) if (e.alive && (e.hostile || e.z < fortS(f) + 2)) e.rout();
  for (const c of camps) if (c.z < fortS(f) + 2) c.removed = true;
  if (hero.alive && hero.z < fortS(f) + 1.6) {
    hero.x = 0;
    hero.z = fortS(f) + 3;
  }
  MS.rest += REST_FALL;
  refreshPads(true);
  UI.banner('The hall has fallen!', `${reg.faction.name} take the fortress back. Hold the line behind it`, 'red', 5);
  Sfx.play('lose', 0.6);
  G.shake = Math.max(G.shake, 0.6);
  emit('march', 'fellBack');
}

function tearDown(i: number): void {
  MS.torn.add(i);
  const w = St.S.walls[i];
  // Loading a game replays the purchase: no coins (the saved purse has them) and no show.
  if (G.phase !== 'menu' && w) {
    const n = refundOf(i);
    addCoins(n);
    text(w.x, 3, w.z, `Wall torn down: +${n}`, 'gold big', 1.6);
    for (let k = -4; k <= 4; k += 2) puff(w.x + k, 0.8, w.z, 0x9a8e82, { n: 2, spread: 0.8, size: 0.8, life: 1, up: 1.6, out: 1, grow: 0.6 });
    Sfx.play('crumble', 0.8);
  }
  St.removeWall(i);
}

function onWaveClear(info: unknown): void {
  const w = (info as { wave: number }).wave;
  Base.mendHalls();
  refillBand();
  // Freed villages pay their tithe.
  for (const reg of MS.regions) {
    const v = reg.village;
    if (v?.active && v.kind === 'tithe') addCoins(Math.round(waveClearBonus(w) * 0.25 * Diff.coins(w)));
  }
  const next = ahead();
  if (!next || next.forts.some((f) => f.state !== 'hidden')) return;
  if (MS.front === 0 ? w >= ERA1 : w - MS.since >= ERA) reveal(true);
}

function onMarch(what: unknown): void {
  if (what === 'lordDown') {
    // His relic, as a boss's would be.
    G.pendingRelics++;
    UI.banner('The lord has fallen!', 'Stand on his banner to claim the fortress', 'gold', 4);
  } else if (what === 'seatLost') fallBack();
}

// ───────────────────────────── Every tick ─────────────────────────────

/** Nobody of yours ends up behind the enemy's stockade (a crowd can squeeze someone through a palisade). */
function keepOut(): void {
  const reg = ahead();
  if (!reg || !reg.stockade.up) return;
  const s = fortS(reg.r);
  const n = fortN(reg.r);
  const behind = (u: { x: number; z: number }) => u.z < s - 0.2 && (u.z < n + 0.4 || !reg.holds.some((h) => Math.abs(u.x - h.cx) < h.hw - 0.4));
  if (hero.alive && behind(hero)) hero.z = s + 1.4;
  for (const u of soldiers) if (u.alive && behind(u)) u.z = s + 1.4;
  for (const u of escorts) if (u.alive && behind(u)) u.z = s + 1.4;
}

function update(dt: number): void {
  keepOut();
  for (const reg of MS.regions) reg.update(dt);
  for (let i = MS.siege.length - 1; i >= 0; i--) {
    const e = MS.siege[i];
    e.update(dt);
    if (!e.removed) continue;
    e.dispose();
    MS.siege.splice(i, 1);
    // Another can be built in a moment.
    const s = getSlot(`r${MS.front + 1}${e.kind}`);
    if (s) {
      s.stage = 0;
      s.paid = 0;
      s.cooldown = 6;
    }
  }
  Base.updateBases(dt);
  spawnT -= dt;
  if (spawnT <= 0) {
    spawnT = 0.5;
    const p = Base.spawnPoint();
    SPAWN.x = p.x;
    SPAWN.z = p.z;
  }
  for (let i = news.length - 1; i >= 0; i--) {
    news[i].t -= dt;
    if (news[i].t <= 0) {
      news[i].show();
      news.splice(i, 1);
    }
  }
  if (hintT > 0) hintT -= dt;
  else {
    const reg = ahead();
    const gate = reg?.forts.find((f) => f.state === 'standing' && hero.alive && Math.hypot(hero.x - f.gatePoint.x, hero.z - f.gatePoint.z) < 6);
    if (gate && !MS.siege.some((e) => e.alive)) {
      hintT = 14;
      UI.toast('Only a battering ram breaks this gate. Build one behind your wall');
    }
  }
}

// ───────────────────────────── Objective ─────────────────────────────

function objective(): Objective | null {
  const reg = ahead();
  if (reg && reg.forts.some((f) => f.held)) {
    const fallen = reg.forts.find((f) => f.state === 'fallen');
    if (fallen) return { text: 'Stand on the banner to claim the fortress', target: fallen.claim };
    const br = reg.forts.find((f) => f.state === 'breached');
    if (br) return { text: `The gate is down! Defeat ${CFG.enemies[reg.faction.lord].name}`, target: br.lord ? { x: br.lord.x, z: br.lord.z } : null };
    const ram = MS.siege.find((e) => e.alive && e.kind === 'ram');
    if (!ram) {
      const s = getSlot(`r${reg.r}ram`);
      if (!s?.visible) return null;
      const cost = costOf(s) - s.paid;
      return { text: cost > G.coins ? `Save ${cost} coins for a battering ram` : 'Build a battering ram behind the wall', target: s.pad };
    }
    if (ram.atGate && ram.target) return { text: 'Guard the ram while it breaks the gate', target: { x: ram.target.gatePoint.x, z: ram.target.gatePoint.z + 1 } };
    const side = reg.land.fork ? ' (it heads for the hold on your side)' : '';
    return { text: ram.escorted ? 'Keep going: the ram rolls while you are beside it' : `Walk beside the ram to roll it to the gate${side}`, target: { x: ram.x, z: ram.z } };
  }
  if (MS.front >= 1) {
    let built = 0;
    let pad: { x: number; z: number } | null = null;
    let bd = Infinity;
    for (let k = 0; k < CFG.map.segCount; k++) {
      const s = getSlot('wall' + (lay.lineFirst[MS.front] + k));
      if (!s) continue;
      if (s.stage > 0) built++;
      else if (s.visible) {
        const d = Math.hypot(s.pad.x - hero.x, s.pad.z - hero.z);
        if (d < bd) {
          bd = d;
          pad = s.pad;
        }
      }
    }
    if (built < 4 && pad) return { text: 'Build your new wall line in the north', target: pad };
  }
  return null;
}

// ───────────────────────────── Save ─────────────────────────────

interface MarchSave {
  v: 2;
  seed: number;
  front: number;
  since: number;
  chose: Record<number, -1 | 1>;
  /** Lands laid out. */
  lands: number;
  forts: Record<string, FortSave>;
  villages: Record<number, 'held' | 'free'>;
  /** Siege engines out on the field: kind, x, z, health. */
  siege: [SiegeKind, number, number, number][];
  /** The front hall's health. */
  hall: number;
  rest: number;
  ease: number[];
}

function save(): MarchSave {
  const forts: Record<string, FortSave> = {};
  const villages: Record<number, 'held' | 'free'> = {};
  for (const reg of MS.regions) {
    for (const f of reg.forts) forts[f.id] = f.save();
    if (reg.village) villages[reg.r] = reg.village.state;
  }
  const hall = Base.seat();
  return {
    v: 2,
    seed: MS.seed,
    front: MS.front,
    since: MS.since,
    chose: { ...MS.chose },
    lands: MS.regions.length,
    forts,
    villages,
    siege: MS.siege.filter((e) => e.alive).map((e) => [e.kind, +e.x.toFixed(2), +e.z.toFixed(2), +(e.hp / e.maxHp).toFixed(3)]),
    hall: hall ? +(hall.hp / hall.maxHp).toFixed(3) : 1,
    rest: MS.rest,
    ease: [...MS.ease],
  };
}

const asSave = (data: unknown): MarchSave | null => {
  const m = data as MarchSave | undefined;
  return m && m.v === 2 ? m : null;
};

/** Before the purchases are replayed: lay the lands out again (their walls and pads must exist). */
function prepare(data: unknown): void {
  const m = asSave(data);
  if (!m) return;
  MS.seed = m.seed;
  MS.chose = { ...m.chose };
  for (let r = MS.regions.length + 1; r <= m.lands; r++) openLand(r);
  layHorizon();
}

function restore(data: unknown, d: SaveData): void {
  const m = asSave(data);
  // The fortresses are as strong as the wave they're at.
  G.wavesCleared = d.wavesCleared;
  if (!m) return;
  MS.since = m.since;
  MS.rest = m.rest || 0;
  MS.ease = [...(m.ease ?? [])];
  for (const reg of MS.regions) {
    for (const f of reg.forts) f.restore(m.forts[f.id]);
    if (reg.village && m.villages[reg.r] === 'free') reg.village.free(false);
    for (const f of reg.forts) Base.settleBase(f);
  }
  setFront(m.front);
  const reg = ahead();
  for (const f of reg?.forts ?? []) f.fillGuards(d.wavesCleared + 1);
  for (const r of MS.regions) r.village?.fillGuards(d.wavesCleared + 1);
  for (const [kind, x, z, hp] of m.siege) if (reg) MS.siege.push(rollOut(kind, x, z, () => reg.forts, Math.max(0.05, hp), true));
  const hall = Base.seat();
  if (hall) hall.hp = hall.maxHp * Math.max(0.05, Math.min(1, m.hall));
  refillBand();
}

// ───────────────────────────── The autotest bot ─────────────────────────────

/** Which hold the bot takes at a fork. */
const botSide = (): -1 | 1 => ((MS.seed >> 3) & 1 ? 1 : -1);

/** What the bot's hero should do for the March: free villages, then the siege (clear the ram's way, burn towers, walk it in, fight, claim). */
function botGoal(): { x: number; z: number; near: number } | null {
  if (!hero.alive) return null;
  for (const reg of MS.regions) {
    const v = reg.village;
    if (!v || !v.reachable || v.state !== 'held') continue;
    const g = v.guardsLeft[0];
    if (g) return { x: g.x, z: g.z, near: 1.2 };
    return { x: v.x, z: v.z + 1.8, near: 0.2 };
  }
  const reg = ahead();
  if (!reg) return null;
  const fallen = reg.forts.find((f) => f.state === 'fallen');
  if (fallen) return { x: fallen.claim.x, z: fallen.claim.z, near: 0.2 };
  const br = reg.forts.find((f) => f.state === 'breached');
  if (br) return br.lord?.alive ? { x: br.lord.x, z: br.lord.z, near: 1.4 } : null;
  const ram = MS.siege.find((e) => e.alive && e.kind === 'ram') ?? MS.siege.find((e) => e.alive);
  if (!ram || !reg.forts.some((f) => f.state === 'standing')) return null;
  let foe: { x: number; z: number } | null = null;
  let bd = 7;
  for (const e of enemies) {
    if (!e.alive || e.flyH > 4 || e.emergeT > 0) continue;
    const d = Math.hypot(e.x - ram.x, e.z - ram.z);
    if (d < bd) {
      bd = d;
      foe = e;
    }
  }
  if (foe) return { x: foe.x, z: foe.z, near: 1.2 };
  const tw = reg.forts.flatMap((f) => f.towers).find((t) => t.alive && Math.hypot(t.x - ram.x, t.z - ram.z) < 13);
  if (tw) return { x: tw.x, z: tw.z + 1.9, near: 0.3 };
  // Walk on the side of the hold to take (the ram heads for the one on the hero's side).
  return { x: ram.x + (reg.land.fork ? botSide() * 1.6 : 0), z: ram.z + 2.4, near: 0.5 };
}

function botNote(): string {
  const reg = ahead();
  const parts: string[] = [`F${MS.front}`];
  if (reg) {
    parts.push(reg.faction.id.slice(0, 3) + (reg.land.fork ? ' fork' : ''));
    for (const f of reg.forts) {
      if (f.state === 'hidden') continue;
      let s = `${f.id}:${f.state}`;
      if (f.state === 'standing') s += ` gate ${Math.round((f.gateHp / f.gateMax) * 100)}% t${f.towers.filter((t) => t.alive).length}`;
      if (f.lord?.alive) s += ` lord ${Math.round((f.lord.hp / f.lord.maxHp) * 100)}%`;
      parts.push(s);
    }
  }
  for (const e of MS.siege) if (e.alive) parts.push(`${e.kind} ${Math.round((e.hp / e.maxHp) * 100)}% z${Math.round(e.z)}`);
  const hall = Base.seat();
  if (hall) parts.push(`hall ${Math.round((hall.hp / hall.maxHp) * 100)}%`);
  if (MS.torn.size) parts.push(`torn ${MS.torn.size}`);
  const free = MS.regions.filter((r) => r.village?.state === 'free').map((r) => r.village!.kind[0]).join('');
  if (free) parts.push(`vil ${free}`);
  const b = Base.baseNote();
  if (b) parts.push(`base ${b}`);
  if (MS.companies) parts.push(`band ${bandSize()}`);
  return parts.join(' ');
}

// ───────────────────────────── Hooks ─────────────────────────────

/** Plug the March into the shared game (only when it's the mode being played). */
function install(): void {
  // ?seed=N lays the same March out every time (for testing).
  const fixed = Number(new URLSearchParams(location.search).get('seed'));
  MS.seed = fixed > 0 ? fixed : newSeed();
  Acts.capture = capture;
  Acts.tear = tearDown;
  on('waveClear', onWaveClear);
  on('waveStart', (w) => {
    for (const f of ahead()?.forts ?? []) f.fillGuards(w as number);
    for (const r of MS.regions) r.village?.fillGuards(w as number);
  });
  // A word on what this game is, after the Act I banner of a new one.
  on('actStart', (a) => {
    if (a === 1 && G.wavesCleared === 0) later(2.4, () => UI.banner('The March North', `Hold the valley for ${ERA1} waves, then push north`, 'gold', 4));
  });
  on('march', onMarch);
  Hooks.slots = () => {
    openLand(1);
    defineArmy();
    // Once the front has moved, the valley line's towers and traps guard nothing: the ones never built stop being offered.
    for (const id of ['tower1', 'tower2', 'tower3', 'tower4', 'ballista', 'frost', 'mage', 'fire', 'spire', 'cannon1', 'cannon2', 'catapult', 'spikes0', 'spikes1', 'spikes2', 'tar1', 'tar2']) {
      const s = getSlot(id);
      if (s) s.hide = () => MS.front > 0 && s.stage === 0 && !s.destroyed;
    }
    for (let i = 0; i < CFG.map.segCount; i++) {
      const s = getSlot('wall' + i);
      if (s) s.hide = () => MS.torn.has(i);
    }
  };
  Hooks.init = () => {
    for (const f of MS.regions[0].forts) Base.prepareBase(f);
    layHorizon();
  };
  Hooks.update = update;
  Hooks.save = save;
  Hooks.prepare = prepare;
  Hooks.restore = restore;
  Hooks.objective = objective;
  Hooks.botGoal = botGoal;
  Hooks.botNote = botNote;
  Hooks.describe = () => `seed ${MS.seed}: ${botNote()}`;
  Hooks.progress = () => ({ front: MS.front, people: ahead()?.faction.id ?? '' });
  Hooks.botSell = () => {
    const b = Base.frontBase();
    return b ? holdAt(b.hold, SPOT.trade[0], SPOT.trade[1]) : null;
  };
  // Whose land the enemy comes from: their look, their roster, their bosses.
  const foes = () => (ahead() ?? MS.regions[MS.regions.length - 1])?.faction ?? FACTIONS.raiders;
  Hooks.act = () => foes().act;
  Hooks.roster = (w) => (foes().id === 'raiders' && w <= 20 ? null : foes().roster);
  Hooks.boss = (w) => (w % 10 === 0 ? bossFor(foes(), w) : null);
  // Their own champions once the waves are strong enough for them (Classic's before that).
  Hooks.champions = (w) => (w >= 30 ? foes().champions : null);
  Hooks.buildBonus = (next) => {
    let b = MS.rest;
    MS.rest = 0;
    if (next % 5 === 0 && next >= 15) b += REST_LULL;
    if (b > 0 && !G.autotest) later(2.6, () => UI.banner('A lull', `${b} more seconds before wave ${next}: go and see to things`, 'gold', 3.4));
    return b;
  };
  Hooks.waveScale = () => MS.ease.shift() ?? 1;
  Hooks.seat = Base.seat;
  Hooks.treasury = () => {
    const b = Base.frontBase();
    return b ? holdAt(b.hold, SPOT.trade[0], SPOT.trade[1]) : null;
  };
  Hooks.door = Base.musterPoint;
  Hooks.soldierBonus = () => 3 * MS.regions.filter((r) => r.village?.active && r.village.kind === 'militia').length;
  Hooks.speedAt = Base.speedAt;
  Hooks.rebuildMul = Base.rebuildShare;
  Hooks.reserved = () => {
    const h = MS.regions[0].holds[0];
    return [
      { x: h.cx, z: (h.s + h.n) / 2, hw: h.hw + 1.5, hd: (h.s - h.n) / 2 + 1.5 },
      { x: -22, z: h.s, hw: 9, hd: 1.6 },
      { x: 22, z: h.s, hw: 9, hd: 1.6 },
    ];
  };
}
if (isMarch) install();

/** For the console (?debug: HH.March). */
export const March = {
  state: MS,
  get ahead() {
    return ahead();
  },
  reveal: () => reveal(true),
  /** Take the hold on `side` (-1 west, 1 east; the only one if there's no fork) of the fortress ahead. */
  capture: (side: -1 | 0 | 1 = 0) => {
    const reg = ahead();
    if (!reg) return;
    reveal(false);
    const f = reg.forts.find((o) => o.hold.side === side) ?? reg.forts[0];
    capture(f, true);
  },
  fallBack,
  bases: Base.bases,
  VILLAGE_INFO,
};
