/** Where the March stands: the front, the lands laid out so far, and what's been done in them. */
import type { Region } from './region';
import type { Siege } from './ram';

export const MS = {
  /** This game's shuffle (plan.ts). */
  seed: 1,
  /** The wall line that's the front (0: the valley's). */
  front: 0,
  /** Waves cleared when the front last moved. */
  since: 0,
  /** At each fork, the hold taken: -1 west, 1 east. */
  chose: {} as Record<number, -1 | 1>,
  /** Lands laid out so far (index r - 1). */
  regions: [] as Region[],
  /** Wall slots torn down (inner walls, for coins). */
  torn: new Set<number>(),
  /** Siege engines out on the field. */
  siege: [] as Siege[],
  /** Extra seconds the next lull gets (after taking or losing a fortress). */
  rest: 0,
  /** Companies raised for the warband. */
  companies: 0,
  /** Share of the coming waves' enemies (the enemy regrouping after a fortress changes hands), next first. */
  ease: [] as number[],
};

export const regionOf = (r: number): Region | undefined => MS.regions[r - 1];
/** The land whose fortress is ahead of the front. */
export const ahead = (): Region | undefined => MS.regions[MS.front];
