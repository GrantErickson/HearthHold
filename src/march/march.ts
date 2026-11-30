/**
 * The March North: a second game alongside Classic, played on one map that grows north.
 *
 *   Era I (waves 1–10)  Hold the valley, as in Classic.
 *   Then               The Warlord raises his fortress at the north edge. Build a battering ram,
 *                      walk it to his gate (your soldiers follow you out), break the gate, beat
 *                      the Warlord and stand on his banner to claim the fortress.
 *   The front moves    The fortress comes down and the map opens north: a second wall line to
 *                      build, a trading post in his hall, a gold outpost out in the raider lands,
 *                      and the old wall, now inside, can be torn down for coins.
 *
 * Everything is done by walking: no orders. Shared code calls in through hooks.ts; the ground is
 * laid out in layout.ts here.
 */
import * as THREE from 'three';
import { G, addCoins } from '../state';
import { CFG, setBoss, waveClearBonus } from '../config';
import { L, wallPoint } from '../layout';
import { Hooks } from '../hooks';
import { isMarch } from '../mode';
import { on, emit } from '../events';
import { PadKit, getSlot, makeStaticPad, refreshPads, type Req, type Stage } from '../pads';
import * as St from '../structures';
import { Units, enemies } from '../units';
import { hero, popItem, stackTop, SPAWN } from '../hero';
import { Nav } from '../nav';
import { Stat, gainXp } from '../progress';
import { Diff } from '../difficulty';
import { Save, type SaveData } from '../save';
import { UI } from '../ui';
import { Sfx } from '../audio';
import { fly, text, dropCoins, puff } from '../fx';
import type { Objective } from '../tutorial';
import { MARCH, type MarchLayout } from './layout';
import { Fort, type FortSave } from './fortress';
import { rollOut, type Ram } from './ram';

/** Waves of the first era; the fortress goes up when the last is cleared. */
export const ERA1 = 10;
const RAM_COST = 300;
/** Share of what an old wall cost that tearing it down gives back. */
const REFUND = 0.4;

const lay = L as MarchLayout;
const FT = MARCH.fort;
let ram: Ram | null = null;
/** Old (first-line) wall slots torn down. */
const torn = new Set<number>();
let trade: { show(on: boolean): void } | null = null;
let sellT = 0;
let hintT = 0;
/** Seconds until the fortress's banner (after the wave-cleared one). */
let newsT = -1;
/** Seconds until the welcome to a new March (after the Act I banner). */
let welcomeT = -1;

// ───────────────────────────── Pads ─────────────────────────────

function refundOf(i: number): number {
  const s = getSlot('wall' + i);
  if (!s) return 0;
  let paid = 0;
  for (let k = 0; k < s.stage; k++) paid += s.stages[k].cost;
  return Math.round(paid * REFUND);
}

/** The first stage needs the second front open, as well as whatever it needed before. */
const onFront2 = (stages: Omit<Stage, 'buy'>[]): Omit<Stage, 'buy'>[] =>
  stages.map((s, i) => (i === 0 ? { ...s, req: { ...s.req, flag: 'mFront2' } } : s));

function defineSlots(): void {
  const K = PadKit;
  K.def({
    id: 'ram', temp: true, group: 'Army', pad: MARCH.ramPad,
    stages: [{ name: 'Battering Ram', icon: '🐏', cost: RAM_COST, req: { flag: 'mRam' }, desc: 'Breaks the fortress gate. Rolls while you walk beside it', buy: () => { ram = rollOut(); } }],
  });
  K.def({
    id: 'claim', temp: true, group: 'March', pad: MARCH.claim,
    stages: [{ name: 'Claim the Fortress', icon: '🚩', cost: 0, hold: 2.5, req: { flag: 'mLordDown' }, desc: 'Stand here to raise your banner', buy: () => capture(true) }],
  });

  const f2: Req = { flag: 'mFront2' };
  // The second wall line, centre first like the first.
  for (const k of [2, 3, 1, 4, 0, 5]) K.wallSlot(MARCH.secondWalls + k, f2);
  const row = MARCH.front2 + 5;
  K.towerSlot('f2tower2', -9, 50, f2, row);
  K.towerSlot('f2tower3', 9, 50, f2, row);
  K.towerSlot('f2tower1', -20, 90, f2, row);
  K.towerSlot('f2tower4', 20, 90, f2, row);
  K.specialSlot('f2ballista', 'ballista', 0, onFront2(K.SPECIAL_STAGES.ballista), row);
  K.specialSlot('f2frost', 'frost', -14.5, onFront2(K.SPECIAL_STAGES.frost), row);
  K.specialSlot('f2mage', 'mage', 14.5, onFront2(K.SPECIAL_STAGES.mage), row);
  K.specialSlot('f2fire', 'fire', -25.5, onFront2(K.SPECIAL_STAGES.fire), row);
  K.specialSlot('f2spire', 'spire', 25.5, onFront2(K.SPECIAL_STAGES.spire), row);
  // Cannons a little further back, either side of the hall.
  K.fieldSlot('f2cannon1', 'cannon', -6.6, MARCH.front2 + 11.4, { x: -6.6, z: MARCH.front2 + 14.6 }, onFront2(K.cannonStages({ wave: 26, keep: 4 })));
  K.fieldSlot('f2cannon2', 'cannon', 6.6, MARCH.front2 + 11.4, { x: 6.6, z: MARCH.front2 + 14.6 }, onFront2(K.cannonStages({ wave: 33, keep: 4 })));
  const trap = MARCH.front2 - 7;
  for (const [id, x] of [['f2spikes1', -15], ['f2spikes0', 0], ['f2spikes2', 15]] as const) K.trapSlot(id, 'spikes', x, f2, trap);
  for (const [id, x] of [['f2tar1', -7.5], ['f2tar2', 7.5]] as const) K.trapSlot(id, 'tar', x, { ...f2, wave: 18 }, trap);
  // Once the front has moved, the old line's towers and traps would guard nothing: the ones never
  // built stop being offered (those standing can still be upgraded).
  for (const id of ['tower1', 'tower2', 'tower3', 'tower4', 'ballista', 'frost', 'mage', 'fire', 'spire', 'cannon1', 'cannon2', 'catapult', 'spikes0', 'spikes1', 'spikes2', 'tar1', 'tar2']) {
    const s = getSlot(id);
    if (s) s.hide = () => !!G.flags.mFront2 && s.stage === 0;
  }

  // The outpost round the gold vein, out past the new wall.
  for (let i = MARCH.outpostWalls; i < L.walls.length; i++) K.wallSlot(i, f2);
  K.towerSlot('otower', MARCH.outpost.tower.x, 90, f2, MARCH.outpost.tower.z);

  // The old wall is inside now: stand on its far side to tear it down for coins.
  for (let i = 0; i < CFG.map.segCount; i++) {
    K.def({
      id: 'tear' + i, group: 'Walls', pad: wallPoint(L.walls[i], 0, -2.2),
      stages: [{
        name: 'Tear Down Wall', icon: '⛏️', cost: 0, hold: 1.4, refund: () => refundOf(i),
        req: { flag: 'mFront2', built: ['wall' + i] }, desc: 'An inner wall now. Hold to take it down', buy: () => tearDown(i),
      }],
    });
    const s = getSlot('wall' + i);
    if (s) s.hide = () => torn.has(i);
  }
}

function tearDown(i: number): void {
  torn.add(i);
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

// ───────────────────────────── The story ─────────────────────────────

function reveal(animate: boolean): void {
  Fort.raise(animate);
  G.flags.mFort = true;
  // The hero may go into the courtyard now (its walls and the stockade keep him from going round),
  // and steps back off the line the walls rise on.
  if (lay.front === 1) lay.minZ = FT.n + 1;
  if (hero.z < FT.s + 1.6) hero.z = FT.s + 1.6;
  if (!animate) return;
  Fort.fillGuards(G.wavesCleared + 1);
  newsT = 2.8;
  emit('march', 'fortress');
}

/** The banner is yours: the fortress comes down and the front moves north. */
function capture(animate: boolean): void {
  if (Fort.state === 'taken') return;
  Fort.fall(animate);
  ram?.dispose();
  ram = null;
  lay.advance();
  Nav.invalidate();
  Units.repost();
  SPAWN.x = MARCH.respawn.x;
  SPAWN.z = MARCH.respawn.z;
  G.flags.mFront2 = true;
  G.flags.mLordDown = false;
  G.flags.mRam = false;
  trade?.show(true);
  refreshPads(true);
  if (!animate) return;
  const w = G.wavesCleared + 1;
  // His war chest: enough to put up the first of the new wall line and its towers.
  const coins = Math.round(waveClearBonus(w) * 6 * Diff.coins(w));
  dropCoins(MARCH.claim.x, MARCH.claim.z + 1.5, coins);
  gainXp(40 + w * 6);
  text(MARCH.claim.x, 4.5, MARCH.claim.z, `The fortress is yours! +${coins}`, 'gold big', 2.6);
  UI.banner('The front moves north', 'Build your new wall line. Sell at the trading post in his hall.', 'act', 5);
  Sfx.play('act');
  emit('march', 'captured');
  if (G.phase === 'build') Save.write();
}

function onWaveClear(info: unknown): void {
  const w = (info as { wave: number }).wave;
  if (w >= ERA1 && Fort.state === 'hidden') reveal(true);
}

function onLordDown(what: unknown): void {
  if (what !== 'lordDown') return;
  G.flags.mLordDown = true;
  // His relic, as a boss's would be.
  G.pendingRelics++;
  UI.banner('The Warlord has fallen!', 'Stand on his banner to claim the fortress', 'gold', 4);
}

// ───────────────────────────── Every tick ─────────────────────────────

/** The trading post in the hall: what you carry turns straight into coins. */
function sellAtPost(dt: number): void {
  const p = MARCH.trade;
  if (Fort.state !== 'taken' || !hero.alive || !hero.stack.length || Math.abs(hero.x - p.x) > 1.4 || Math.abs(hero.z - p.z) > 1.4) {
    sellT = 0;
    return;
  }
  sellT -= dt;
  const mul = CFG.market.valueMul[St.market.level - 1] * Stat.sellMul();
  while (sellT <= 0 && hero.stack.length) {
    sellT += 0.06;
    const from = stackTop();
    const t = popItem();
    if (!t) break;
    addCoins(Math.round(CFG.res[t].value * mul));
    G.flags.firstSale = G.flags.firstCollect = true;
    if (!G.autotest) {
      const hall = new THREE.Vector3(MARCH.hall.x - 2.2, 1.2, MARCH.hall.z + MARCH.hall.hd);
      fly(t, from, () => hall, { dur: 0.3, arc: 1 });
      fly('coin', hall.clone(), () => new THREE.Vector3(hero.x, 1.3, hero.z), { dur: 0.35, arc: 0.8 });
    }
    Sfx.play('drop');
    Sfx.play('coin', 0.6);
  }
}

function update(dt: number): void {
  Fort.update(dt);
  if (ram) {
    ram.update(dt);
    if (ram.removed) {
      ram.dispose();
      ram = null;
      // Another can be built in a moment.
      const s = getSlot('ram');
      if (s) {
        s.stage = 0;
        s.paid = 0;
        s.cooldown = 6;
      }
    }
  }
  G.flags.mRam = Fort.state === 'standing' && !ram;
  sellAtPost(dt);
  if (newsT > 0) {
    newsT -= dt;
    if (newsT <= 0) {
      UI.banner("The Warlord's fortress", 'Build a battering ram and walk beside it to his gate', 'act', 5);
      Sfx.play('act');
    }
  }
  if (welcomeT > 0) {
    welcomeT -= dt;
    if (welcomeT <= 0) UI.banner('The March North', `Hold the valley for ${ERA1} waves, then push north`, 'gold', 4);
  }
  if (hintT > 0) hintT -= dt;
  else if (Fort.state === 'standing' && !ram && hero.alive && Math.hypot(hero.x, hero.z - FT.s) < 6) {
    hintT = 14;
    UI.toast('Only a battering ram breaks this gate. Build one behind your wall');
  }
}

// ───────────────────────────── Objective ─────────────────────────────

function objective(): Objective | null {
  switch (Fort.state) {
    case 'standing': {
      if (!ram) {
        const s = getSlot('ram');
        if (!s?.visible) return null;
        const short = RAM_COST - s.paid > G.coins;
        return { text: short ? `Save ${RAM_COST} coins for a battering ram` : 'Build a battering ram behind the wall', target: s.pad };
      }
      if (ram.atGate) return { text: 'Guard the ram while it breaks the gate', target: { x: 0, z: FT.s + 2 } };
      return { text: ram.escorted ? 'Keep going: the ram rolls while you are beside it' : 'Walk beside the ram to roll it to the fortress gate', target: { x: ram.x, z: ram.z } };
    }
    case 'breached':
      return { text: 'The gate is down! Defeat the Warlord', target: Fort.lord ? { x: Fort.lord.x, z: Fort.lord.z } : null };
    case 'fallen':
      return { text: 'Stand on the banner to claim the fortress', target: MARCH.claim };
    case 'taken': {
      let built = 0;
      let pad: { x: number; z: number } | null = null;
      let bd = Infinity;
      for (let k = 0; k < CFG.map.segCount; k++) {
        const s = getSlot('wall' + (MARCH.secondWalls + k));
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
      return null;
    }
  }
  return null;
}

// ───────────────────────────── Save ─────────────────────────────

interface MarchSave {
  fort: FortSave;
  /** A ram out on the field: x, z, health. */
  ram: [number, number, number] | null;
}

function save(): MarchSave {
  return {
    fort: Fort.save(),
    ram: ram?.alive ? [+ram.x.toFixed(2), +ram.z.toFixed(2), +(ram.hp / ram.maxHp).toFixed(3)] : null,
  };
}

function restore(data: unknown, d: SaveData): void {
  const m = data as MarchSave | undefined;
  // The fortress is as strong as the wave it's at.
  G.wavesCleared = d.wavesCleared;
  if (d.wavesCleared >= ERA1) reveal(false);
  if (m?.fort?.state === 'taken') {
    capture(false);
    return;
  }
  Fort.restore(m?.fort);
  G.flags.mLordDown = Fort.state === 'fallen';
  Fort.fillGuards(d.wavesCleared + 1);
  if (m?.ram && Fort.state === 'standing') ram = rollOut(m.ram[0], m.ram[1], Math.max(0.05, m.ram[2]), true);
}

// ───────────────────────────── The autotest bot ─────────────────────────────

/** What the bot's hero should do for the siege: clear the ram's way, burn the towers, walk it in, fight, claim. */
function botGoal(): { x: number; z: number; near: number } | null {
  if (!hero.alive) return null;
  switch (Fort.state) {
    case 'standing': {
      if (!ram?.alive) return null;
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
      const tw = Fort.towers.find((t) => t.alive && Math.hypot(t.x - ram!.x, t.z - ram!.z) < 13);
      if (tw) return { x: tw.x, z: tw.z + 1.9, near: 0.3 };
      return { x: ram.x, z: ram.z + 2.4, near: 0.5 };
    }
    case 'breached':
      return Fort.lord?.alive ? { x: Fort.lord.x, z: Fort.lord.z, near: 1.4 } : null;
    case 'fallen':
      return { x: MARCH.claim.x, z: MARCH.claim.z, near: 0.2 };
  }
  return null;
}

// ───────────────────────────── Hooks ─────────────────────────────

/** Plug the March into the shared game (only when it's the mode being played). */
function install(): void {
  // The Warlord waits in his fortress: wave 20 brings another chieftain instead.
  setBoss(20, 'chieftain');
  on('waveClear', onWaveClear);
  on('waveStart', (w) => Fort.fillGuards(w as number));
  // A word on what this game is, after the Act I banner of a new one.
  on('actStart', (a) => {
    if (a === 1 && G.wavesCleared === 0) welcomeT = 2.4;
  });
  on('march', onLordDown);
  Hooks.slots = defineSlots;
  Hooks.init = () => {
    trade = makeStaticPad(MARCH.trade.x, MARCH.trade.z, 'sell', 'Trading Post', 'Sell here: the coins go straight to you');
    trade.show(false);
  };
  Hooks.update = update;
  Hooks.save = save;
  Hooks.restore = restore;
  Hooks.objective = objective;
  Hooks.botGoal = botGoal;
  Hooks.botNote = () => {
    const parts: string[] = [Fort.state];
    if (Fort.state === 'standing') parts.push(`gate ${Math.round((Fort.gateHp / Fort.gateMax) * 100)}%`, `towers ${Fort.towers.filter((t) => t.alive).length}`);
    if (ram) parts.push(`ram ${Math.round((ram.hp / ram.maxHp) * 100)}% z${Math.round(ram.z)}`);
    if (Fort.lord?.alive) parts.push(`lord ${Math.round((Fort.lord.hp / Fort.lord.maxHp) * 100)}%`);
    if (torn.size) parts.push(`torn ${torn.size}`);
    return parts.join(' ');
  };
  Hooks.reserved = () => [
    { x: 0, z: (FT.s + FT.n) / 2, hw: (FT.e - FT.w) / 2 + 1.5, hd: (FT.s - FT.n) / 2 + 1.5 },
    { x: -22, z: FT.s, hw: 9, hd: 1.6 },
    { x: 22, z: FT.s, hw: 9, hd: 1.6 },
    { x: MARCH.trade.x, z: MARCH.trade.z, hw: 1.6, hd: 1.6 },
  ];
}
if (isMarch) install();

/** For the console (?debug: HH.March). */
export const March = {
  get fort() {
    return Fort;
  },
  get ram() {
    return ram;
  },
  reveal: () => reveal(true),
  capture: () => capture(true),
  torn,
};
