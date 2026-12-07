import * as THREE from 'three';
import { scene } from './engine';
import { G, type Research } from './state';
import { CFG } from './config';
import {
  Mat, wallGeo, towerGeo, smithGeo, barracksGeo, lumberGeo, lodgeGeo, catBaseGeo, rangeGeo, academyGeo,
  frostTowerGeo, mageTowerGeo, ballistaBaseGeo, fireTowerGeo, spireGeo, spikesGeo, tarGeo, cannonBaseGeo, aerieGeo, roostGeo,
} from './models';
import * as St from './structures';
import { Units } from './units';
import { World, MINE_POS, QUARRY_SIGN_POS, type Rect } from './world';
import { hero } from './hero';
import { burst, fly, text, puff, spark } from './fx';
import { Sfx } from './audio';
import { emit } from './events';
import { easeOutBack } from './util';
import { L, EXTRA_WALLS_FROM, wallPoint, wallSize } from './layout';
import { Hooks } from './hooks';

export interface Req {
  /** Waves cleared. */
  wave?: number;
  keep?: number;
  built?: string[];
  flag?: string;
}

export interface Stage {
  name: string;
  icon: string;
  cost: number;
  req?: Req;
  desc?: string;
  /** Free, and done by standing on the pad this many seconds (tearing a wall down, claiming a fortress). */
  hold?: number;
  /** Coins it gives back, shown on the pad instead of a price. */
  refund?: () => number;
  buy: (s: Slot) => void;
}

interface PadView {
  group: THREE.Group;
  fill: THREE.Mesh;
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
  label: THREE.Sprite;
  labelCanvas: HTMLCanvasElement;
  labelTex: THREE.CanvasTexture;
  faceKey: string;
  labelKey: string;
  anim: number;
  state: 'in' | 'shown' | 'out' | 'hidden';
}

export interface Slot {
  id: string;
  pad: { x: number; z: number };
  stages: Stage[];
  /** Slot ids that must be built before any stage shows. */
  needs?: string[];
  /** Preview of what the pad builds (`turn`: its rotation about the vertical), shown while the hero is near the pad. */
  ghost?: { geo: () => THREE.BufferGeometry; x: number; z: number; hw: number; hd: number; turn?: number };
  rebuild?: (s: Slot) => void;
  /** Temporary pads (merchant) are not saved. */
  temp?: boolean;
  /** Hidden while this says so, whatever else holds. */
  hide?: () => boolean;
  /**
   * Once started, it stays on show (locked, saying what it waits for) while its next stage
   * waits on the keep or a wave, rather than vanishing (the worker pads: how to hire more).
   */
  teaser?: boolean;
  /** Group label used by the build list. */
  group?: string;
  stage: number;
  paid: number;
  destroyed: boolean;
  visible: boolean;
  acc: number;
  cooldown: number;
  view: PadView | null;
  struct: St.Structure | null;
  ghostMesh: THREE.Mesh | null;
  /** How far the preview has faded in (0 to 1). */
  ghostA: number;
  /** On show locked (a teaser waiting on its next stage): seen, but nothing to buy yet. */
  locked: boolean;
}

type SlotDef = Pick<Slot, 'id' | 'pad' | 'stages'> & Partial<Pick<Slot, 'needs' | 'ghost' | 'rebuild' | 'temp' | 'group' | 'hide' | 'teaser'>>;

export const slots: Slot[] = [];
const byId = new Map<string, Slot>();

function def(d: SlotDef): void {
  const s: Slot = {
    ...d, stage: 0, paid: 0, destroyed: false, visible: false, acc: 0, cooldown: 0, view: null, struct: null, ghostMesh: null, ghostA: 0, locked: false,
  };
  slots.push(s);
  byId.set(s.id, s);
}

// ───────────────────────────── Slot definitions ─────────────────────────────

const WZ = CFG.map.wallZ;
/** Archer towers and special towers share one row, 5 units behind the wall. */
const ROW_Z = WZ + 5;
const ROW_PAD_Z = ROW_Z + 3.4;
const FRONT_Z = ROW_Z;
const BACK_Z = ROW_Z;
const TRAP_Z = WZ - 7;
const keepReq = (k: number[]): Req[] => k.map((v) => (v <= 1 ? {} : { keep: v }));

function wallSlot(i: number, req0: Req): void {
  const w = L.walls[i];
  const mk = (lv: number) => (s: Slot) => St.buildWall(i, lv, s);
  const hp = CFG.wall.hp;
  const n = CFG.wall.names;
  const size = wallSize(w);
  def({
    id: 'wall' + i,
    group: 'Walls',
    // On the home side, 2 units back.
    pad: wallPoint(w, 0, 2.0),
    ghost: { geo: () => wallGeo(1), x: w.x, z: w.z, hw: size.hw + (w.alongX ? 0 : 0.1), hd: size.hd + (w.alongX ? 0.1 : 0), turn: St.wallTurn(w) },
    stages: [
      { name: n[0], icon: '🪵', cost: 25, req: req0, desc: 'Blocks raiders', buy: mk(1) },
      { name: n[1], icon: '🧱', cost: 80, req: { keep: 2 }, desc: `Wall HP ${hp[0]} → ${hp[1]}`, buy: mk(2) },
      { name: n[2], icon: '🧱', cost: 220, req: { keep: 3 }, desc: `Wall HP ${hp[1]} → ${hp[2]}`, buy: mk(3) },
      { name: n[3], icon: '🛡️', cost: 480, req: { keep: 4 }, desc: `Wall HP ${hp[2]} → ${hp[3]}`, buy: mk(4) },
      { name: n[4], icon: '🔷', cost: 1200, req: { keep: 5 }, desc: `HP ${hp[4]}, reflects 20% of hits`, buy: mk(5) },
      { name: n[5], icon: '💠', cost: 2600, req: { keep: 6 }, desc: `HP ${hp[5]}, reflects 35% of hits`, buy: mk(6) },
    ],
    rebuild: (s) => St.buildWall(i, s.stage, s),
  });
}

/** An archer tower at (x, z), its pad 3.4 in front (toward the camera). */
function towerSlot(id: string, x: number, cost: number, req0: Req, z = BACK_Z): void {
  const mk = (lv: number) => (s: Slot) => St.buildTower(s, x, z, lv);
  def({
    id,
    group: 'Towers',
    pad: { x, z: z + 3.4 },
    ghost: { geo: () => towerGeo(1), x, z, hw: 1.3, hd: 1.3 },
    stages: [
      { name: 'Archer Tower', icon: '🏹', cost, req: req0, desc: 'Shoots raiders in range', buy: mk(1) },
      { name: 'Tower Lv 2', icon: '🏹', cost: 160, req: { wave: 3 }, desc: 'Stone tower, more damage', buy: mk(2) },
      { name: 'Tower Lv 3', icon: '🏹', cost: 420, req: { keep: 3 }, desc: 'Fires two arrows at once', buy: mk(3) },
      { name: 'Tower Lv 4', icon: '🏹', cost: 1500, req: { keep: 5 }, desc: 'Longer range, faster arrows', buy: mk(4) },
      { name: 'Tower Lv 5', icon: '🏹', cost: 3500, req: { keep: 6 }, desc: 'Fires three arrows at once', buy: mk(5) },
    ],
    rebuild: (s) => St.buildTower(s, x, z, s.stage),
  });
}

const SPECIAL_GEO: Record<St.SpecialKind, (lv: number) => THREE.BufferGeometry> = {
  frost: frostTowerGeo, mage: mageTowerGeo, ballista: ballistaBaseGeo, fire: fireTowerGeo, spire: spireGeo,
  cannon: cannonBaseGeo, aerie: aerieGeo, roost: roostGeo,
};

function specialSlot(id: string, kind: St.SpecialKind, x: number, stages: Omit<Stage, 'buy'>[], z = FRONT_Z): void {
  const mk = (lv: number) => (s: Slot) => St.buildSpecial(s, kind, x, z, lv);
  def({
    id,
    group: 'Towers',
    pad: { x, z: z + (ROW_PAD_Z - ROW_Z) },
    ghost: { geo: () => SPECIAL_GEO[kind](1), x, z, hw: 1.3, hd: 1.3 },
    stages: stages.map((st, i) => ({ ...st, buy: mk(i + 1) })),
    rebuild: (s) => St.buildSpecial(s, kind, x, z, s.stage),
  });
}

/** A defense that stands in the village rather than on the tower row. */
function fieldSlot(id: string, kind: St.SpecialKind, x: number, z: number, pad: { x: number; z: number }, stages: Omit<Stage, 'buy'>[]): void {
  const size = kind === 'roost' ? 2.3 : kind === 'aerie' ? 1.9 : 1.75;
  const mk = (lv: number) => (s: Slot) => St.buildSpecial(s, kind, x, z, lv);
  def({
    id,
    group: 'Towers',
    pad,
    ghost: { geo: () => SPECIAL_GEO[kind](1), x, z, hw: size, hd: size },
    stages: stages.map((st, i) => ({ ...st, buy: mk(i + 1) })),
    rebuild: (s) => St.buildSpecial(s, kind, x, z, s.stage),
  });
}

function trapSlot(id: string, kind: St.TrapKind, x: number, req0: Req, z = TRAP_Z): void {
  const mk = (lv: number) => (s: Slot) => St.buildTrap(s, kind, x, z, lv);
  const stages: Stage[] =
    kind === 'spikes'
      ? [
          { name: 'Spike Pit', icon: '📌', cost: 150, req: req0, desc: 'Stabs every raider that walks over it', buy: mk(1) },
          { name: 'Spike Pit Lv 2', icon: '📌', cost: 400, req: { keep: 3 }, desc: 'Sharper, more spikes', buy: mk(2) },
          { name: 'Spike Pit Lv 3', icon: '📌', cost: 1100, req: { keep: 5 }, desc: 'Steel spikes', buy: mk(3) },
          { name: 'Spike Pit Lv 4', icon: '📌', cost: 3000, req: { keep: 7 }, desc: 'Gilded death', buy: mk(4) },
        ]
      : [
          { name: 'Tar Pit', icon: '🛢️', cost: 500, req: req0, desc: 'Slows raiders by 35%', buy: mk(1) },
          { name: 'Tar Pit Lv 2', icon: '🛢️', cost: 1400, req: { keep: 5 }, desc: 'Slows by 45%', buy: mk(2) },
          { name: 'Burning Tar', icon: '🔥', cost: 3500, req: { keep: 7 }, desc: 'Slows by 55% and sets them alight', buy: mk(3) },
        ];
  def({
    id,
    group: 'Traps',
    pad: { x, z },
    ghost: { geo: () => (kind === 'spikes' ? spikesGeo(1) : tarGeo(1)), x, z, hw: 1.8, hd: 1.8 },
    stages,
  });
}

function upgradeSlot(
  id: string, x: number, z: number, icon: string, name: string, costs: number[], reqs: Req[],
  desc: (i: number) => string, apply: (lv: number) => void, needs?: string[], group = 'Hero',
): void {
  def({
    id,
    group,
    pad: { x, z },
    needs,
    stages: costs.map((cost, i) => ({
      name: costs.length > 1 ? `${name} ${i + 1}/${costs.length}` : name,
      icon,
      cost,
      req: reqs[i],
      desc: desc(i),
      buy: () => apply(i + 1),
    })),
  });
}

function researchSlot(key: keyof Research, x: number, z: number, icon: string, name: string, costs: number[], desc: string, firstKeep = 3): void {
  const reqs = keepReq([0, 1, 2, 3, 4].map((k) => Math.min(8, firstKeep + k)));
  upgradeSlot('r_' + key, x, z, icon, name, costs, reqs, () => desc, (lv) => {
    G.research[key] = lv;
    emit('statsChanged');
  }, ['academy'], 'Academy');
}

/** Must be called once at boot, before the world is generated. */
export function initSlots(): void {
  if (slots.length) return;
  // Walls: center first, then the flanks.
  wallSlot(2, {});
  wallSlot(3, {});
  wallSlot(1, { wave: 1 });
  wallSlot(4, { wave: 1 });
  wallSlot(0, { wave: 3 });
  wallSlot(5, { wave: 3 });
  // A test layout's extra walls (?walls=outer, ?walls=ring).
  for (let i = EXTRA_WALLS_FROM; i < L.walls.length; i++) wallSlot(i, { wave: 2 });

  towerSlot('tower2', -9, 50, { flag: 'firstWall' });
  towerSlot('tower3', 9, 50, { flag: 'firstWall' });
  towerSlot('tower1', -20, 90, { wave: 2 });
  towerSlot('tower4', 20, 90, { wave: 2 });

  specialSlot('ballista', 'ballista', 0, SPECIAL_STAGES.ballista);
  specialSlot('frost', 'frost', -14.5, SPECIAL_STAGES.frost);
  specialSlot('mage', 'mage', 14.5, SPECIAL_STAGES.mage);
  specialSlot('fire', 'fire', -25.5, SPECIAL_STAGES.fire);
  specialSlot('spire', 'spire', 25.5, SPECIAL_STAGES.spire);

  // Counter-siege: cannons out-range trebuchets; griffins and the dragon fly anywhere.
  fieldSlot('cannon1', 'cannon', -4.8, -8.4, { x: -4.8, z: -5.0 }, cannonStages({ wave: 26, keep: 4 }));
  fieldSlot('cannon2', 'cannon', 4.8, -8.4, { x: 4.8, z: -5.0 }, cannonStages({ wave: 33, keep: 4 }));
  fieldSlot('aerie', 'aerie', 15.6, -6.0, { x: 11.4, z: -6.0 }, [
    { name: 'Griffin Aerie', icon: '🦅', cost: 9000, req: { wave: 36, keep: 5 }, desc: '2 griffin riders hunt enemies anywhere on the field' },
    { name: 'Aerie Lv 2', icon: '🦅', cost: 19000, req: { keep: 6 }, desc: '3 griffins, stronger dives' },
    { name: 'Aerie Lv 3', icon: '🦅', cost: 38000, req: { keep: 7 }, desc: '4 griffins' },
    { name: 'Aerie Lv 4', icon: '🦅', cost: 72000, req: { keep: 8 }, desc: '5 armored griffins' },
  ]);
  fieldSlot('roost', 'roost', -16.4, -6.6, { x: -11.6, z: -6.4 }, [
    { name: 'Dragon Roost', icon: '🐉', cost: 45000, req: { wave: 56, keep: 7 }, desc: 'Your own dragon burns enemy columns' },
    { name: 'Roost Lv 2', icon: '🐉', cost: 110000, req: { wave: 70, keep: 8 }, desc: 'Hotter, longer fire' },
    { name: 'Roost Lv 3', icon: '🐉', cost: 240000, req: { wave: 84, keep: 8 }, desc: 'Ancient dragon' },
  ]);

  trapSlot('spikes1', 'spikes', -15, { wave: 5 });
  trapSlot('spikes0', 'spikes', 0, { wave: 7 });
  trapSlot('spikes2', 'spikes', 15, { wave: 9 });
  trapSlot('tar1', 'tar', -7.5, { wave: 18 });
  trapSlot('tar2', 'tar', 7.5, { wave: 18 });

  const keepDesc = [
    'Unlocks stone walls, barracks, quarry',
    'Keep archers, catapult, gold mine, academy',
    'Iron walls, heavy catapult',
    'Runic walls, tower Lv 4, crystals, more workers',
    'Adamant walls, tower Lv 5, trebuchet',
    'A mighty keep, deeper research',
    'The Crown of HearthHold',
  ];
  const keepCost = [200, 700, 1800, 4000, 8000, 15000, 26000];
  const keepWave = [3, 8, 13, 24, 38, 55, 72];
  def({
    id: 'keep',
    group: 'Keep',
    pad: { x: 0, z: 6.0 },
    stages: keepCost.map((cost, i) => ({
      name: `Keep Lv ${i + 2}`, icon: '🏰', cost, req: { wave: keepWave[i] }, desc: keepDesc[i], buy: () => St.setKeepLevel(i + 2),
    })),
  });

  upgradeSlot('marketup', -13.2, -1, '🏪', 'Market Upgrade', [150, 500, 2000, 6000], [{ wave: 2 }, { keep: 3 }, { keep: 4 }, { keep: 6 }],
    (i) => `Sells faster, coins ×${CFG.market.valueMul[i]} → ×${CFG.market.valueMul[i + 1]}`, (lv) => St.setMarketLevel(lv + 1), undefined, 'Economy');
  upgradeSlot('backpack', -13.2, 2.6, '🎒', 'Bigger Backpack', [60, 180, 450, 900, 2200, 4500], [{ flag: 'firstSale' }, { wave: 2 }, { keep: 2 }, { keep: 3 }, { keep: 4 }, { keep: 5 }],
    (i) => `Carry ${CFG.hero.cap[i]} → ${CFG.hero.cap[i + 1]}`, (lv) => { G.up.backpack = lv; }, undefined, 'Economy');

  def({
    id: 'blacksmith',
    group: 'Hero',
    pad: { x: 9, z: 2.6 },
    ghost: { geo: smithGeo, x: 9, z: -1, hw: 2.1, hd: 1.6 },
    stages: [{ name: 'Blacksmith', icon: '⚒️', cost: 120, req: { wave: 2 }, desc: 'Forge hero upgrades', buy: () => St.placeBuilding('blacksmith', smithGeo(), 9, -1, 2.1, 1.6) }],
  });
  const smith = ['blacksmith'];
  const H = CFG.hero;
  upgradeSlot('sword', 7.4, 2.6, '⚔️', 'Sharper Sword', [80, 200, 450, 900, 1600, 2800, 4500, 7000, 11000, 17000], keepReq([1, 1, 2, 3, 4, 5, 5, 6, 7, 8]),
    (i) => `Damage ${H.dmg[i]} → ${H.dmg[i + 1]}`, (lv) => { G.up.sword = lv; }, smith);
  upgradeSlot('armor', 10.6, 2.6, '🛡️', 'Armor', [90, 240, 550, 1100, 2000, 3500, 6000, 10000], keepReq([1, 1, 2, 3, 4, 5, 6, 7]),
    (i) => `Max HP ${H.hp[i]} → ${H.hp[i + 1]}`, (lv) => {
      G.up.armor = lv;
      hero.hp = 1e9;
      emit('statsChanged');
    }, smith);
  upgradeSlot('tools', 13.8, 2.6, '⛏️', 'Better Tools', [70, 200, 500, 1500, 3500], keepReq([1, 1, 2, 4, 5]),
    (i) => `Gather ${Math.round((H.harvest[i] / H.harvest[i + 1] - 1) * 100)}% faster`, (lv) => { G.up.tools = lv; }, smith);
  upgradeSlot('boots', 13.8, -1, '👢', 'Swift Boots', [100, 300, 700, 1800, 4000], keepReq([1, 2, 3, 5, 6]),
    (i) => `Speed ${H.speed[i]} → ${H.speed[i + 1]}`, (lv) => { G.up.boots = lv; }, smith);

  const sold = CFG.soldier.cap;
  def({
    id: 'barracks',
    group: 'Army',
    pad: { x: -9, z: 6.0 },
    ghost: { geo: barracksGeo, x: -9, z: 11, hw: 2.4, hd: 2.1 },
    stages: [
      {
        name: 'Barracks', icon: '🛡️', cost: 250, req: { keep: 2 }, desc: `Trains ${sold[0]} soldiers`,
        buy: () => { St.placeBuilding('barracks', barracksGeo(), -9, 11, 2.4, 2.1); St.setBarracksLevel(1); },
      },
      ...[300, 700, 1400, 3500, 7000].map((cost, i): Stage => ({
        name: `Barracks Lv ${i + 2}`, icon: '🛡️', cost, req: { keep: [2, 3, 4, 5, 6][i] }, desc: `Up to ${sold[i + 1]} tougher soldiers`, buy: () => St.setBarracksLevel(i + 2),
      })),
    ],
  });

  const rc = CFG.ranger.cap;
  def({
    id: 'range',
    group: 'Army',
    pad: { x: 9, z: 6.0 },
    ghost: { geo: rangeGeo, x: 9, z: 11, hw: 2.4, hd: 2.1 },
    stages: [
      {
        name: 'Archery Range', icon: '🎯', cost: 600, req: { keep: 3 }, desc: `Trains ${rc[0]} rangers who shoot from the wall`,
        buy: () => { St.placeBuilding('range', rangeGeo(), 9, 11, 2.4, 2.1); St.setRangeLevel(1); },
      },
      ...[900, 2200, 5000].map((cost, i): Stage => ({
        name: `Archery Range Lv ${i + 2}`, icon: '🎯', cost, req: { keep: [4, 5, 6][i] }, desc: `Up to ${rc[i + 1]} sharper rangers`, buy: () => St.setRangeLevel(i + 2),
      })),
    ],
  });

  const hireReq = (i: number): Req | undefined => (i >= 4 ? { keep: 5 } : undefined);
  def({
    id: 'lumber',
    group: 'Economy',
    teaser: true,
    pad: { x: -11, z: 17.4 },
    ghost: { geo: lumberGeo, x: -11, z: 21.5, hw: 1.8, hd: 1.5 },
    stages: [
      { name: 'Lumber Camp', icon: '🪓', cost: 80, req: { wave: 1 }, desc: 'Lets you hire lumberjacks', buy: () => St.placeBuilding('lumber', lumberGeo(), -11, 21.5, 1.8, 1.5) },
      ...[60, 110, 170, 250, 500, 900].map((cost, i): Stage => ({
        name: `Hire Lumberjack ${i + 1}/6`, icon: '🧔', cost, req: hireReq(i), desc: 'Chops and sells wood for you', buy: () => Units.addWorker('lumber'),
      })),
    ],
  });

  def({
    id: 'quarry',
    group: 'Economy',
    pad: { x: 16.2, z: 6.4 },
    stages: [{ name: 'Open Quarry', icon: '⛏️', cost: 120, req: { keep: 2 }, desc: `Stone sells for ${CFG.res.stone.value} coins. Then hire miners`, buy: () => World.openArea('stone', !G.autotest) }],
  });

  def({
    id: 'miners',
    group: 'Economy',
    teaser: true,
    pad: { x: 11, z: 17.4 },
    ghost: { geo: lodgeGeo, x: 11, z: 21.5, hw: 1.8, hd: 1.5 },
    stages: [
      { name: "Miners' Lodge", icon: '🏠', cost: 200, req: { built: ['quarry'] }, desc: 'Lets you hire miners', buy: () => St.placeBuilding('miners', lodgeGeo(), 11, 21.5, 1.8, 1.5) },
      ...[120, 200, 300, 450, 800, 1300].map((cost, i): Stage => ({
        name: `Hire Miner ${i + 1}/6`, icon: '👷', cost, req: hireReq(i), desc: 'Mines stone, gold and crystal for you', buy: () => Units.addWorker('miner'),
      })),
    ],
  });

  def({
    id: 'goldmine',
    group: 'Economy',
    pad: { x: 16.4, z: 12.6 },
    stages: [{ name: 'Open Gold Mine', icon: '🔶', cost: 450, req: { keep: 3 }, desc: `Gold ore sells for ${CFG.res.gold.value} coins`, buy: () => World.openArea('gold', !G.autotest) }],
  });

  def({
    id: 'crystal',
    group: 'Economy',
    pad: { x: 14.6, z: 31 },
    stages: [{ name: 'Open Crystal Cavern', icon: '💎', cost: 3000, req: { keep: 5 }, desc: `Crystals sell for ${CFG.res.crystal.value} coins`, buy: () => World.openArea('crystal', !G.autotest) }],
  });

  def({
    id: 'catapult',
    group: 'Towers',
    pad: { x: 0, z: -5.2 },
    ghost: { geo: () => catBaseGeo(1), x: 0, z: -8.6, hw: 1.1, hd: 1.4 },
    stages: [
      { name: 'Catapult', icon: '☄️', cost: 900, req: { keep: 3 }, desc: 'Hurls boulders at groups', buy: (s) => St.buildCatapult(s, 1) },
      { name: 'Heavy Catapult', icon: '☄️', cost: 2000, req: { keep: 4 }, desc: 'Bigger boulders, faster', buy: (s) => St.buildCatapult(s, 2) },
      { name: 'Great Trebuchet', icon: '☄️', cost: 6000, req: { keep: 6 }, desc: 'Huge range, crushing boulders', buy: (s) => St.buildCatapult(s, 3) },
    ],
    rebuild: (s) => St.buildCatapult(s, s.stage),
  });

  def({
    id: 'academy',
    group: 'Academy',
    pad: { x: 0, z: 20.2 },
    ghost: { geo: academyGeo, x: 0, z: 25, hw: 2.7, hd: 2.1 },
    stages: [{ name: 'Academy', icon: '📜', cost: 800, req: { keep: 3 }, desc: 'Research upgrades for the whole village', buy: () => St.placeBuilding('academy', academyGeo(), 0, 25, 2.6, 2.0) }],
  });
  researchSlot('fletching', -7.4, 20.2, '🪶', 'Fletching', [400, 900, 1800, 3500, 6500], 'Towers, rangers and ballista +10% damage');
  researchSlot('masonry', -4.2, 20.2, '🧱', 'Masonry', [450, 1000, 2000, 3800, 7000], 'Walls, towers and keep +10% HP');
  researchSlot('drill', 4.2, 20.2, '🎖️', 'Drill', [400, 900, 1800, 3500, 6500], 'Soldiers +10% HP and damage, train faster');
  researchSlot('commerce', 7.4, 20.2, '🪙', 'Commerce', [300, 700, 1500, 3000, 6000], 'Goods sell for 6% more, kills drop 8% more');
  researchSlot('alchemy', -4.6, 27.4, '⚗️', 'Alchemy', [600, 1300, 2600, 4800, 8500], 'Magic towers, catapult and traps +10% damage', 4);
  researchSlot('logistics', 4.6, 27.4, '📦', 'Logistics', [300, 700, 1400, 2800, 5500], 'Workers 12% faster and carry 1 more');

  // Glory of HearthHold: an endless sink for late-game coins.
  def({
    id: 'glory',
    group: 'Academy',
    pad: { x: 0, z: 29.8 },
    needs: ['academy'],
    stages: Array.from({ length: 60 }, (_, i): Stage => ({
      name: `Glory of HearthHold ${i + 1}`,
      icon: '🌟',
      cost: Math.round((3000 * Math.pow(1.22, i)) / 50) * 50,
      req: { keep: 5 },
      desc: '+2% damage and HP for everything',
      buy: () => {
        G.research.glory = i + 1;
        emit('statsChanged');
      },
    })),
  });

  // Travelling merchant (offers are set by happenings.ts)
  for (const [id, x] of [['merchant1', -4.4], ['merchant2', 4.4]] as const) {
    def({
      id, temp: true, group: 'Merchant', pad: { x, z: 6.0 },
      stages: [{ name: 'Merchant', icon: '🛒', cost: 100, req: { flag: 'merchant' }, desc: '', buy: () => undefined }],
    });
  }
  // The game mode's own pads (the March North's).
  Hooks.slots?.();
}

/** Special towers that can stand on more than one line (the March North builds them at its second front too). */
const SPECIAL_STAGES: Record<'ballista' | 'frost' | 'mage' | 'fire' | 'spire', Omit<Stage, 'buy'>[]> = {
  ballista: [
    { name: 'Ballista', icon: '🎯', cost: 1100, req: { wave: 16 }, desc: 'Giant bolts pierce whole lines of enemies' },
    { name: 'Ballista Lv 2', icon: '🎯', cost: 2200, req: { keep: 4 }, desc: 'Heavier bolts' },
    { name: 'Ballista Lv 3', icon: '🎯', cost: 4500, req: { keep: 5 }, desc: 'Iron-tipped bolts, faster reload' },
    { name: 'Ballista Lv 4', icon: '🎯', cost: 9000, req: { keep: 7 }, desc: 'Siege-breaker bolts' },
  ],
  frost: [
    { name: 'Frost Tower', icon: '❄️', cost: 1400, req: { wave: 22 }, desc: 'Slows everything nearby' },
    { name: 'Frost Tower Lv 2', icon: '❄️', cost: 2800, req: { keep: 5 }, desc: 'Wider, colder aura' },
    { name: 'Frost Tower Lv 3', icon: '❄️', cost: 6000, req: { keep: 6 }, desc: 'Halves enemy speed' },
  ],
  mage: [
    { name: 'Mage Tower', icon: '⚡', cost: 2000, req: { wave: 26 }, desc: 'Chain lightning ignores armor' },
    { name: 'Mage Tower Lv 2', icon: '⚡', cost: 3500, req: { keep: 5 }, desc: 'Lightning jumps further' },
    { name: 'Mage Tower Lv 3', icon: '⚡', cost: 7000, req: { keep: 6 }, desc: 'Stronger storms' },
    { name: 'Mage Tower Lv 4', icon: '⚡', cost: 13000, req: { keep: 7 }, desc: 'Archmage: six jumps' },
  ],
  fire: [
    { name: 'Fire Tower', icon: '🔥', cost: 2600, req: { wave: 32 }, desc: 'Fireballs that set groups alight' },
    { name: 'Fire Tower Lv 2', icon: '🔥', cost: 4500, req: { keep: 6 }, desc: 'Bigger fireballs' },
    { name: 'Fire Tower Lv 3', icon: '🔥', cost: 9000, req: { keep: 7 }, desc: 'Hotter flames' },
    { name: 'Fire Tower Lv 4', icon: '🔥', cost: 16000, req: { keep: 8 }, desc: 'Inferno' },
  ],
  spire: [
    { name: 'Holy Spire', icon: '✨', cost: 5000, req: { wave: 44 }, desc: 'Heals troops, mends walls, smites undead' },
    { name: 'Holy Spire Lv 2', icon: '✨', cost: 9000, req: { keep: 7 }, desc: 'Stronger blessings' },
    { name: 'Holy Spire Lv 3', icon: '✨', cost: 16000, req: { keep: 8 }, desc: 'Radiant' },
  ],
};

/** Counter-siege cannons, first unlocked by `first`. */
function cannonStages(first: Req): Omit<Stage, 'buy'>[] {
  return [
    { name: 'Cannon Battery', icon: '💣', cost: 3500, req: first, desc: 'Huge range. Blasts siege engines and archers first' },
    { name: 'Cannon Lv 2', icon: '💣', cost: 7500, req: { keep: 5 }, desc: 'Bigger shot, faster reload' },
    { name: 'Bronze Cannon', icon: '💣', cost: 16000, req: { keep: 6 }, desc: 'Wider blast, longer range' },
    { name: 'Runic Cannon', icon: '💣', cost: 34000, req: { keep: 7 }, desc: 'Devastating' },
  ];
}

/** The pad builders, for a game mode that adds its own (src/march/). */
export const PadKit = { def, wallSlot, towerSlot, specialSlot, fieldSlot, trapSlot, SPECIAL_STAGES, cannonStages };

/** Give a temporary pad a new offer and show it again. */
export function setTempOffer(id: string, st: Omit<Stage, 'req'>): void {
  const s = byId.get(id);
  if (!s) return;
  s.stages[0] = { ...st, req: { flag: 'merchant' } };
  s.stage = 0;
  s.paid = 0;
  s.cooldown = 0;
  if (s.view) {
    s.view.faceKey = '';
    s.view.labelKey = '';
  }
}

/** Change a pad's (first) offer in place: price, name, description. Its sign redraws. */
export function retuneOffer(id: string, patch: Partial<Pick<Stage, 'name' | 'icon' | 'cost' | 'desc'>>): void {
  const s = byId.get(id);
  if (!s) return;
  s.stages[0] = { ...s.stages[0], ...patch };
  if (s.view) {
    s.view.faceKey = '';
    s.view.labelKey = '';
  }
}

export const MERCHANT_CART = { x: -5.4, z: 9.3 };

/** Areas the world generator must keep clear of trees and rocks. */
export function reservedRects(): Rect[] {
  const r: Rect[] = [];
  for (const s of slots) {
    r.push({ x: s.pad.x, z: s.pad.z, hw: 1.6, hd: 1.6 });
    if (s.ghost) r.push({ x: s.ghost.x, z: s.ghost.z, hw: s.ghost.hw + 0.6, hd: s.ghost.hd + 0.6 });
  }
  r.push({ x: 0, z: 13, hw: 4.2, hd: 4.2 });
  r.push({ x: St.market.x, z: St.market.z, hw: 3, hd: 2.2 });
  r.push({ x: St.market.drop.x, z: St.market.drop.z, hw: 1.6, hd: 1.6 });
  r.push({ x: St.market.coin.x, z: St.market.coin.z, hw: 1.6, hd: 1.6 });
  r.push({ x: MINE_POS.x, z: MINE_POS.z, hw: 4.5, hd: 2.2 });
  r.push({ x: QUARRY_SIGN_POS.x, z: QUARRY_SIGN_POS.z, hw: 1, hd: 1 });
  r.push({ x: MERCHANT_CART.x, z: MERCHANT_CART.z, hw: 1.4, hd: 1 });
  r.push(...(Hooks.reserved?.() ?? []));
  return r;
}

// ───────────────────────────── Rules ─────────────────────────────

export const getSlot = (id: string): Slot | undefined => byId.get(id);
export const isBuilt = (id: string): boolean => {
  const s = byId.get(id);
  return !!s && s.stage >= 1 && !s.destroyed;
};

function reqMet(req?: Req): boolean {
  if (!req) return true;
  if (req.wave !== undefined && G.wavesCleared < req.wave) return false;
  if (req.keep !== undefined && G.keepLevel < req.keep) return false;
  if (req.flag && !G.flags[req.flag]) return false;
  if (req.built && !req.built.every(isBuilt)) return false;
  return true;
}

function shouldShow(s: Slot): boolean {
  if (s.hide?.()) return false;
  if (s.cooldown > 0) return false;
  if (s.destroyed) return true;
  if (s.stage >= s.stages.length) return false;
  if (s.needs && !s.needs.every(isBuilt)) return false;
  return reqMet(s.stages[s.stage].req);
}

/** What a teaser's next stage waits for (the keep or a wave), if it's on show locked. */
function waitsFor(s: Slot): string | null {
  if (!s.teaser || s.stage < 1 || s.stage >= s.stages.length || s.destroyed || s.cooldown > 0 || s.hide?.()) return null;
  if (s.needs && !s.needs.every(isBuilt)) return null;
  const req = s.stages[s.stage].req;
  if (!req || reqMet(req) || req.flag || (req.built && !req.built.every(isBuilt))) return null;
  if (req.keep !== undefined && G.keepLevel < req.keep) return `keep ${req.keep}`;
  if (req.wave !== undefined && G.wavesCleared < req.wave) return `wave ${req.wave}`;
  return null;
}

export function costOf(s: Slot): number {
  if (s.destroyed) return Math.ceil(s.stages[s.stage - 1].cost * (Hooks.rebuildMul?.(s.id) ?? 0.5));
  return s.stages[s.stage]?.cost ?? 0;
}

export function nameOf(s: Slot): string {
  if (s.destroyed) return `Rebuild ${s.stages[s.stage - 1].name}`;
  return s.stages[s.stage]?.name ?? '';
}

// ───────────────────────────── Pad visuals ─────────────────────────────

const PAD = 2.6;
const INNER = PAD - 0.36;
const baseGeo = new THREE.PlaneGeometry(PAD, PAD).rotateX(-Math.PI / 2);
const fillGeo = new THREE.PlaneGeometry(INNER, INNER).rotateX(-Math.PI / 2).translate(0, 0, -INNER / 2);
const baseMat = new THREE.MeshBasicMaterial({ color: 0x1b2433, transparent: true, opacity: 0.3, depthWrite: false });
const fillMat = new THREE.MeshBasicMaterial({ color: 0xffc83a, transparent: true, opacity: 0.85, depthWrite: false });
const EMOJI_FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
const TEXT_FONT = '"Lilita One","Trebuchet MS",system-ui,sans-serif';

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function drawCoin(c: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  c.fillStyle = '#c9961f';
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#ffd54a';
  c.beginPath();
  c.arc(x, y - r * 0.08, r * 0.86, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#ffe98a';
  c.beginPath();
  c.arc(x, y - r * 0.08, r * 0.55, 0, Math.PI * 2);
  c.fill();
}

export type PadStyle = 'buy' | 'sell' | 'coins' | 'rebuild' | 'refund' | 'locked';

function makeView(x: number, z: number): PadView {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  const base = new THREE.Mesh(baseGeo, baseMat);
  base.position.y = 0.03;
  base.renderOrder = 1;
  const fill = new THREE.Mesh(fillGeo, fillMat);
  fill.position.set(0, 0.04, INNER / 2);
  fill.scale.z = 0.001;
  fill.renderOrder = 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const face = new THREE.Mesh(baseGeo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  face.position.y = 0.05;
  face.renderOrder = 3;
  const labelCanvas = document.createElement('canvas');
  labelCanvas.width = 512;
  labelCanvas.height = 150;
  const labelTex = new THREE.CanvasTexture(labelCanvas);
  labelTex.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false, opacity: 0 }));
  label.scale.set(4.3, 1.26, 1);
  label.position.set(0, 2.5, -0.9);
  label.renderOrder = 40;
  group.add(base, fill, face, label);
  group.visible = false;
  group.scale.setScalar(0.001);
  scene.add(group);
  return { group, fill, canvas, tex, label, labelCanvas, labelTex, faceKey: '', labelKey: '', anim: 0, state: 'hidden' };
}

function drawFace(v: PadView, style: PadStyle, icon: string, cost: number, canAfford: boolean, note = ''): void {
  const key = `${style}|${icon}|${cost}|${canAfford}|${note}`;
  if (key === v.faceKey) return;
  v.faceKey = key;
  const c = v.canvas.getContext('2d')!;
  c.clearRect(0, 0, 256, 256);
  const border =
    style === 'sell' || style === 'refund' ? '#a6ef85' : style === 'coins' ? '#ffd54a' : style === 'rebuild' ? '#ff9a76' : style === 'locked' ? '#9aa4b8' : '#ffffff';
  c.lineWidth = 12;
  c.strokeStyle = border;
  c.setLineDash([30, 16]);
  roundRect(c, 14, 14, 228, 228, 34);
  c.stroke();
  c.setLineDash([]);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const outline = (txt: string, x: number, y: number, size: number, fill: string) => {
    c.font = `${size}px ${TEXT_FONT}`;
    c.lineWidth = size * 0.18;
    c.strokeStyle = 'rgba(20,24,40,0.75)';
    c.lineJoin = 'round';
    c.strokeText(txt, x, y);
    c.fillStyle = fill;
    c.fillText(txt, x, y);
  };
  if (style === 'sell') {
    outline('SELL', 128, 92, 70, '#ffffff');
    c.fillStyle = '#a6ef85';
    c.beginPath();
    c.moveTo(88, 150);
    c.lineTo(168, 150);
    c.lineTo(128, 205);
    c.closePath();
    c.fill();
  } else if (style === 'coins') {
    drawCoin(c, 128, 118, 58);
    outline('COINS', 128, 205, 44, '#ffe98a');
  } else if (style === 'locked') {
    // Faded, with a padlock and what it waits for.
    c.font = `92px ${EMOJI_FONT}`;
    c.globalAlpha = 0.4;
    c.fillText(icon, 128, 98);
    c.globalAlpha = 1;
    c.font = `56px ${EMOJI_FONT}`;
    c.fillText('🔒', 186, 132);
    outline(note.toUpperCase(), 128, 198, 46, '#d6dcea');
  } else {
    c.font = `92px ${EMOJI_FONT}`;
    c.fillStyle = '#ffffff';
    c.fillText(icon, 128, 98);
    if (style === 'refund' && cost <= 0) {
      // Nothing to pay or get back: just stand here.
      outline('HOLD', 128, 196, 54, '#ffffff');
    } else {
      const txt = style === 'refund' ? `+${cost}` : String(cost);
      c.font = `64px ${TEXT_FONT}`;
      const w = c.measureText(txt).width;
      const cx = 128 + 22;
      drawCoin(c, cx - w / 2 - 30, 190, 22);
      outline(txt, cx, 192, 64, style === 'refund' ? '#a6ef85' : canAfford ? '#ffffff' : '#ffb4a8');
    }
  }
  v.tex.needsUpdate = true;
}

function drawLabel(v: PadView, name: string, desc: string): void {
  const key = `${name}|${desc}`;
  if (key === v.labelKey) return;
  v.labelKey = key;
  const c = v.labelCanvas.getContext('2d')!;
  c.clearRect(0, 0, 512, 150);
  c.font = `46px ${TEXT_FONT}`;
  const w1 = c.measureText(name).width;
  c.font = `28px ${TEXT_FONT}`;
  const w2 = desc ? c.measureText(desc).width : 0;
  const w = Math.min(500, Math.max(w1, w2) + 44);
  c.fillStyle = 'rgba(20,24,40,0.78)';
  roundRect(c, 256 - w / 2, desc ? 14 : 40, w, desc ? 122 : 70, 26);
  c.fill();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#ffffff';
  c.font = `46px ${TEXT_FONT}`;
  c.fillText(name, 256, desc ? 56 : 76, 480);
  if (desc) {
    c.fillStyle = '#ffd86b';
    c.font = `28px ${TEXT_FONT}`;
    c.fillText(desc, 256, 106, 480);
  }
  v.labelTex.needsUpdate = true;
}

/** Fixed pads (SELL / COINS) that never get bought. `show(false)` hides one until it's wanted. */
export function makeStaticPad(x: number, z: number, style: 'sell' | 'coins', name: string, desc: string): { show(on: boolean): void } {
  const v = makeView(x, z);
  const sp = { v, draw: () => { drawFace(v, style, '', 0, true); drawLabel(v, name, desc); } };
  sp.draw();
  v.group.visible = true;
  v.group.scale.setScalar(1);
  v.state = 'shown';
  staticPads.push(sp);
  return {
    show(on: boolean): void {
      if (on === (v.state === 'in' || v.state === 'shown')) return;
      v.state = on ? 'in' : 'out';
      v.anim = 0;
      if (on) v.group.visible = true;
    },
  };
}
const staticPads: { v: PadView; draw: () => void }[] = [];

function showView(s: Slot): void {
  if (!s.view) s.view = makeView(s.pad.x, s.pad.z);
  const v = s.view;
  v.group.visible = true;
  v.state = 'in';
  v.anim = 0;
  v.fill.scale.z = 0.001;
  refreshFace(s);
  syncGhost(s);
}

/**
 * The pale preview of what a pad puts up: there while the pad shows and nothing has been built
 * on it yet, and seen only while the hero is near the pad (updatePads fades it in and out), so
 * the map isn't dotted with pale shapes of everything not built. Kept in step on every refresh,
 * since loading a save (and the March's fall back) changes what's built without the pad being
 * walked on.
 */
function syncGhost(s: Slot): void {
  const want = !!s.ghost && s.visible && s.stage === 0 && !s.destroyed;
  if (want && !s.ghostMesh) {
    // Its own material: each preview fades on its own.
    const gm = new THREE.Mesh(s.ghost!.geo(), Mat.ghost.clone());
    gm.position.set(s.ghost!.x, 0.02, s.ghost!.z);
    gm.rotation.y = s.ghost!.turn ?? 0;
    gm.renderOrder = 4;
    gm.visible = false;
    scene.add(gm);
    s.ghostMesh = gm;
    s.ghostA = 0;
  } else if (!want && s.ghostMesh) {
    scene.remove(s.ghostMesh);
    (s.ghostMesh.material as THREE.Material).dispose();
    s.ghostMesh = null;
    s.ghostA = 0;
  }
}

function hideView(s: Slot): void {
  if (s.view && s.view.state !== 'hidden') {
    s.view.state = 'out';
    s.view.anim = 0;
  }
  syncGhost(s);
}

/** The stage bought by standing on the pad (not by paying), if that's what it shows now. */
const holdStage = (s: Slot): Stage | null => (!s.destroyed && s.stages[s.stage]?.hold ? s.stages[s.stage] : null);

function refreshFace(s: Slot): void {
  const v = s.view;
  if (!v) return;
  const cost = costOf(s);
  const remaining = cost - s.paid;
  const icon = s.destroyed ? '🔨' : s.stages[s.stage]?.icon ?? '';
  if (s.locked && !s.visible) {
    const what = waitsFor(s) ?? '';
    drawFace(v, 'locked', icon, 0, false, what);
    drawLabel(v, nameOf(s), what.startsWith('keep') ? `Upgrade the keep to level ${what.slice(5)} to hire more` : `More from ${what}`);
    v.fill.scale.z = 0.001;
    return;
  }
  const hold = holdStage(s);
  if (hold) drawFace(v, 'refund', icon, hold.refund?.() ?? 0, true);
  else drawFace(v, s.destroyed ? 'rebuild' : 'buy', icon, remaining, G.coins >= remaining);
  drawLabel(v, nameOf(s), s.destroyed ? 'Half price' : s.stages[s.stage]?.desc ?? '');
  v.fill.scale.z = Math.max(0.001, hold ? s.acc / hold.hold! : s.paid / Math.max(1, cost));
}

function animView(v: PadView, dt: number, near: boolean): void {
  if (v.state === 'in') {
    v.anim = Math.min(1, v.anim + dt / 0.45);
    v.group.scale.setScalar(Math.max(0.001, easeOutBack(v.anim)));
    if (v.anim >= 1) v.state = 'shown';
  } else if (v.state === 'out') {
    v.anim = Math.min(1, v.anim + dt / 0.25);
    v.group.scale.setScalar(Math.max(0.001, 1 - v.anim));
    if (v.anim >= 1) {
      v.state = 'hidden';
      v.group.visible = false;
    }
  }
  const mat = v.label.material as THREE.SpriteMaterial;
  const target = near && v.state !== 'out' && v.state !== 'hidden' ? 1 : 0;
  mat.opacity += (target - mat.opacity) * Math.min(1, dt * 8);
  v.label.visible = mat.opacity > 0.02;
}

// ───────────────────────────── Update ─────────────────────────────

let refreshT = 0;
let payFxT = 0;
let lastOn: Slot | null = null;
let denied = false;
/** How long the hero has stood still. Pads pay out only once he has stopped on them, so walking
 * across one on the way somewhere doesn't spend anything. */
let stillT = 0;
const SETTLE = 0.3;
/** A pad's preview shows while the hero is this close to the pad (its label shows from 6.5). */
const GHOST_NEAR = 6;

export function refreshPads(silent: boolean): void {
  for (const s of slots) {
    const v = shouldShow(s);
    // A teaser waiting on its next stage stays on show, locked.
    const lock = !v && !!waitsFor(s);
    if (v && !s.visible) {
      s.visible = true;
      s.locked = false;
      showView(s);
      if (!silent) {
        if (s.stage === 0 && !s.destroyed && !s.temp) emit('unlock', s);
        else Sfx.play('unlock', 0.4);
      }
    } else if (!v && s.visible) {
      s.visible = false;
      s.locked = lock;
      if (lock) showView(s);
      else hideView(s);
    } else if (lock !== s.locked) {
      s.locked = lock;
      if (lock) showView(s);
      else if (!s.visible) hideView(s);
    } else syncGhost(s);
  }
}

function complete(s: Slot): void {
  let label: string;
  if (s.destroyed) {
    s.destroyed = false;
    s.rebuild?.(s);
    label = 'Rebuilt!';
  } else {
    const st = s.stages[s.stage];
    s.stage++;
    st.buy(s);
    label = st.name.replace(/ \d+\/\d+$/, '');
  }
  s.paid = 0;
  s.acc = 0;
  s.cooldown = 0.8;
  s.visible = false;
  hideView(s);
  G.stats.built++;
  burst(s.pad.x, 0.4, s.pad.z, 0xffd54a, 22, { speed: 5, up: 6, size: 0.16, life: 0.8 });
  const bx = s.ghost?.x ?? s.pad.x;
  const bz = s.ghost?.z ?? s.pad.z;
  const big = s.ghost ? Math.max(s.ghost.hw, s.ghost.hd) : 1;
  puff(bx, 0.3, bz, 0xf2ead8, { n: Math.round(6 + big * 2), spread: big * 0.9, size: 0.45, life: 0.8, up: 1.2, out: 2.4, grow: 0.5 });
  for (let i = 0; i < 3; i++) spark(bx + (Math.random() - 0.5) * big * 1.6, 1 + Math.random() * 2.5, bz + (Math.random() - 0.5) * big * 1.6, 0xffe27a, 1.2, 0.4);
  Sfx.play('build');
  text(s.pad.x, 2.6, s.pad.z, label, 'gold big', 1.4);
  emit('purchase', s);
}

function pay(s: Slot, dt: number): void {
  const hold = holdStage(s);
  if (hold) {
    s.acc += dt;
    if (s.acc >= hold.hold!) complete(s);
    return;
  }
  const cost = costOf(s);
  const remaining = cost - s.paid;
  if (remaining <= 0) {
    complete(s);
    return;
  }
  if (G.coins <= 0) {
    if (!denied) {
      denied = true;
      text(hero.x, 2.8, hero.z, 'Need coins!', 'red');
      Sfx.play('deny');
    }
    return;
  }
  const rate = Math.max(30, cost * 1.1);
  s.acc += rate * dt;
  let amt = Math.floor(s.acc);
  if (amt <= 0) return;
  amt = Math.min(amt, remaining, G.coins);
  s.acc = Math.min(1, s.acc - amt);
  G.coins -= amt;
  s.paid += amt;
  payFxT -= dt;
  if (payFxT <= 0) {
    payFxT = 0.05;
    const px = s.pad.x, pz = s.pad.z;
    fly('coin', new THREE.Vector3(hero.x, 1.3, hero.z), () => new THREE.Vector3(px, 0.15, pz), { dur: 0.22, arc: 0.7 });
    Sfx.play('pay');
  }
  if (s.paid >= cost) complete(s);
}

/** The pad the hero is standing on, if any. */
export function padUnderHero(): Slot | null {
  if (!hero.alive) return null;
  let on: Slot | null = null;
  let best = Infinity;
  for (const s of slots) {
    if (!s.visible || s.cooldown > 0) continue;
    const dx = Math.abs(hero.x - s.pad.x);
    const dz = Math.abs(hero.z - s.pad.z);
    if (dx < 1.4 && dz < 1.4 && dx + dz < best) {
      best = dx + dz;
      on = s;
    }
  }
  return on;
}

export function updatePads(dt: number): void {
  refreshT -= dt;
  if (refreshT <= 0) {
    refreshT = 0.25;
    refreshPads(false);
  }
  const on = padUnderHero();
  if (on !== lastOn) {
    denied = false;
    // Stepping off a pad you hold starts it over.
    if (lastOn && holdStage(lastOn)) lastOn.acc = 0;
    lastOn = on;
  }
  stillT = hero.moving ? 0 : stillT + dt;
  if (on && stillT >= SETTLE) pay(on, dt);

  for (const s of slots) {
    if (s.cooldown > 0) s.cooldown -= dt;
    if (!s.view) continue;
    if (s.visible || s.locked) refreshFace(s);
    const near = Math.hypot(hero.x - s.pad.x, hero.z - s.pad.z) < 6.5;
    animView(s.view, dt, near);
  }
  for (const { v } of staticPads) {
    const p = v.group.position;
    animView(v, dt, Math.hypot(hero.x - p.x, hero.z - p.z) < 6.5);
  }
  // Previews show near their pad only.
  const pulse = 0.22 + Math.sin(G.time * 3) * 0.06;
  for (const s of slots) {
    const gm = s.ghostMesh;
    if (!gm) continue;
    const near = hero.alive && Math.hypot(hero.x - s.pad.x, hero.z - s.pad.z) < GHOST_NEAR;
    s.ghostA += ((near ? 1 : 0) - s.ghostA) * Math.min(1, dt * 6);
    gm.visible = s.ghostA > 0.02;
    (gm.material as THREE.MeshBasicMaterial).opacity = pulse * s.ghostA;
  }
}

/** Redraw all canvases once the web font has loaded. */
export function redrawPadText(): void {
  for (const sp of staticPads) {
    sp.v.faceKey = '';
    sp.v.labelKey = '';
    sp.draw();
  }
  for (const s of slots) {
    if (s.view) {
      s.view.faceKey = '';
      s.view.labelKey = '';
      if (s.visible) refreshFace(s);
    }
  }
}
