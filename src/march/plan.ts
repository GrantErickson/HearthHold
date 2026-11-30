/**
 * The shape of one March, shuffled for each new game: whose land comes next, where the road forks,
 * which side the outpost and the village are on and what the village is good for. It's all drawn
 * from the game's seed (kept in the checkpoint) and the forks the player has taken, so loading a
 * game lays the same lands out again.
 */
import { mulberry32 } from '../util';
import { OUTLANDS, type FactionId } from './factions';

export type VillageKind = 'tithe' | 'militia' | 'woodsmen';

export interface Land {
  r: number;
  faction: FactionId;
  /** The fortress at its far end is two holds side by side, each on the road to a different people: [west, east]. */
  fork: [FactionId, FactionId] | null;
  /** Out on its field (from the second land on): the outpost's side (0: none) and the village on the other. */
  outpost: -1 | 0 | 1;
  village: VillageKind | null;
}

const VILLAGES: VillageKind[] = ['tithe', 'militia', 'woodsmen'];

function shuffled<T>(list: readonly T[], r: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * The lands up to `upTo`, given the seed and the hold taken at each fork so far (`chose[r]`: -1 west,
 * 1 east). A fork not yet decided leads to its west road for the lands after it (they aren't laid out yet).
 */
export function planLands(seed: number, upTo: number, chose: Record<number, -1 | 1>): Land[] {
  const order = shuffled(OUTLANDS, mulberry32(seed));
  const lands: Land[] = [];
  const seen = new Set<FactionId>(['raiders']);
  const next = (r: () => number, not: FactionId[]): FactionId => {
    const fresh = order.find((f) => !seen.has(f) && !not.includes(f));
    if (fresh) return fresh;
    // Every people met: any of them again, as long as it's not the one just left.
    const pool = OUTLANDS.filter((f) => !not.includes(f));
    return pool[Math.floor(r() * pool.length)];
  };
  for (let r = 1; r <= upTo; r++) {
    const rand = mulberry32(seed * 7919 + r * 104729);
    const prev = lands[r - 2];
    let faction: FactionId;
    if (r === 1) faction = 'raiders';
    else if (prev.fork) faction = prev.fork[chose[r - 1] === 1 ? 1 : 0];
    else faction = next(rand, [prev.faction]);
    seen.add(faction);
    // The first fortress is always the Warlord's one hold; after that the road forks every so often.
    let fork: [FactionId, FactionId] | null = null;
    if (r >= 2 && rand() < (r === 2 ? 0.7 : 0.5)) {
      const a = next(rand, [faction]);
      const b = next(rand, [faction, a]);
      fork = rand() < 0.5 ? [a, b] : [b, a];
    }
    const outpost: -1 | 0 | 1 = r === 1 ? 0 : rand() < 0.5 ? -1 : 1;
    const village = r === 1 ? null : VILLAGES[Math.floor(rand() * VILLAGES.length)];
    lands.push({ r, faction, fork, outpost, village });
  }
  return lands;
}

/** A fresh seed for a new March. */
export const newSeed = (): number => Math.floor(Math.random() * 2 ** 31);
