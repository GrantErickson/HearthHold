/**
 * Where a game mode plugs into the shared game. The March North (src/march/) fills these in when
 * it loads; Classic leaves them empty. Shared code calls them without importing the mode, so
 * removing a mode means deleting its folder and its one import in main.ts.
 */
import type { Objective } from './tutorial';
import type { SaveData } from './save';
import type { EnemyType, Target } from './state';

/** What enemies are ultimately marching on (the keep, or the March's forward hall). */
export interface Seat extends Target {
  hp: number;
  maxHp: number;
  id: string;
}

export const Hooks = {
  /** Define the mode's own build pads (called at the end of initSlots, before the world is generated). */
  slots: null as null | (() => void),
  /** Boot, after the base and the pads exist: build the mode's own world. */
  init: null as null | (() => void),
  /** Every simulation tick. */
  update: null as null | ((dt: number) => void),
  /** The mode's part of the checkpoint; laying the ground out again before the village's purchases are replayed; and putting the rest back after. */
  save: null as null | (() => unknown),
  prepare: null as null | ((data: unknown, d: SaveData) => void),
  restore: null as null | ((data: unknown, d: SaveData) => void),
  /** The mode's objective between waves (shown after the tutorial and new-pad notices), or null. */
  objective: null as null | (() => Objective | null),
  /** Areas the world generator keeps clear. */
  reserved: null as null | (() => { x: number; z: number; hw: number; hd: number }[]),
  /** The autotest bot: where the hero should go for the mode's goals, or null. */
  botGoal: null as null | (() => { x: number; z: number; near: number } | null),
  /** A word for the bot's report on how the mode is going. */
  botNote: null as null | (() => string),
  /** A line on how the mode's game is going, sent with player feedback. */
  describe: null as null | (() => string),
  /** How far the mode's game has got, for the anonymous play stats (stats.ts): a few short values. */
  progress: null as null | (() => Record<string, string | number>),
  /** The autotest bot: a place nearer than the market to turn what the hero carries into coins. */
  botSell: null as null | (() => { x: number; z: number } | null),

  /** The act (1–5: whose enemies, the sky, the guards) for a wave. Classic's follows the wave number. */
  act: null as null | ((w: number) => number),
  /** The enemies a wave is drawn from: [type, weight, first wave], or null for Classic's. */
  roster: null as null | ((w: number) => [EnemyType, number, number][] | null),
  /** The boss of a wave that ends in 0, or the champions of one that ends in 5 (null: Classic's). */
  boss: null as null | ((w: number) => EnemyType | null),
  champions: null as null | ((w: number) => EnemyType[] | null),
  /** How many of a wave's enemies come (1: all; the March North's are fewer just after a fortress changes hands). */
  waveScale: null as null | ((w: number) => number),
  /** Extra seconds before the next wave (a lull to go home and see to things). */
  buildBonus: null as null | ((next: number) => number),

  /** What enemies march on once nothing else is in reach (null: the keep). */
  seat: null as null | (() => Seat | null),
  /** Where thieves run for the coins (null: the market). */
  treasury: null as null | (() => { x: number; z: number } | null),
  /** Where new soldiers and archers come out (null: the barracks and range at home). */
  door: null as null | ((ranged: boolean) => { x: number; z: number } | null),
  /** More soldiers than the barracks holds (the March's freed militia). */
  soldierBonus: null as null | (() => number),
  /** How much faster the hero (and whoever runs with him) moves here: roads. */
  speedAt: null as null | ((x: number, z: number) => number),
  /** Share of the full price a ruined building costs to rebuild (null: half). */
  rebuildMul: null as null | ((id: string) => number | null),
};
