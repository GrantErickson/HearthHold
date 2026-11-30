/**
 * Where a game mode plugs into the shared game. The March North (src/march/) fills these in when
 * it loads; Classic leaves them empty. Shared code calls them without importing the mode, so
 * removing a mode means deleting its folder and its one import in main.ts.
 */
import type { Objective } from './tutorial';
import type { SaveData } from './save';

export const Hooks = {
  /** Define the mode's own build pads (called at the end of initSlots, before the world is generated). */
  slots: null as null | (() => void),
  /** Boot, after the base and the pads exist: build the mode's own world. */
  init: null as null | (() => void),
  /** Every simulation tick. */
  update: null as null | ((dt: number) => void),
  /** The mode's part of the checkpoint, and putting it back (after the village's purchases are replayed). */
  save: null as null | (() => unknown),
  restore: null as null | ((data: unknown, d: SaveData) => void),
  /** The mode's objective between waves (shown after the tutorial and new-pad notices), or null. */
  objective: null as null | (() => Objective | null),
  /** Areas the world generator keeps clear. */
  reserved: null as null | (() => { x: number; z: number; hw: number; hd: number }[]),
  /** The autotest bot: where the hero should go for the mode's goals, or null. */
  botGoal: null as null | (() => { x: number; z: number; near: number } | null),
  /** A word for the bot's report on how the mode is going. */
  botNote: null as null | (() => string),
};
