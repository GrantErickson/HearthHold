import { G, type Upgrades, type Research } from './state';
import { slots, getSlot, refreshPads } from './pads';
import * as St from './structures';
import { Units } from './units';
import { emit } from './events';
import { campsSave, campsRestore } from './camps';
import type { CampKind } from './config';
import { MODE, type Mode } from './mode';
import { Hooks } from './hooks';
import { petSave, petRestore, type PetSave } from './companion';

/** Each mode keeps its own checkpoint. */
const KEYS: Record<Mode, string> = { classic: 'hearthold-save-v2', march: 'hearthold-march-v2' };
const KEY = KEYS[MODE];

export interface SaveData {
  v: 2;
  wavesCleared: number;
  coins: number;
  endless: boolean;
  tut: number;
  flags: Record<string, boolean>;
  stats: typeof G.stats;
  /** [slot id, stage, destroyed (0/1), partial payment] */
  slots: [string, number, number, number][];
  marketPile: number;
  level: number;
  xp: number;
  perks: Record<string, number>;
  relics: string[];
  pendingPerks: number;
  pendingRelics: number;
  up: Upgrades;
  research: Research;
  /** Enemy camps still standing: [kind, x, z, hp fraction, wave]. */
  camps?: [CampKind, number, number, number, number][];
  /** Difficulty nudges (difficulty.ts): losses since the difficulty last changed, losses on this wave, cruising streak. */
  losses?: number;
  retries?: number;
  easy?: number;
  /** The game mode's own part (the March North's fortress and front). */
  mode?: unknown;
  /** The pet dragon, once hatched (companion.ts). */
  pet?: PetSave;
}

export const Save = {
  snapshot(): SaveData {
    const flags = { ...G.flags };
    delete flags.merchant;
    return {
      v: 2,
      wavesCleared: G.wavesCleared,
      coins: Math.floor(G.coins),
      endless: G.endless,
      tut: G.tut,
      flags,
      stats: { ...G.stats },
      slots: slots.filter((s) => !s.temp).map((s) => [s.id, s.stage, s.destroyed ? 1 : 0, s.paid]),
      marketPile: St.market.pile,
      level: G.level,
      xp: Math.floor(G.xp),
      perks: { ...G.perks },
      relics: [...G.relics],
      pendingPerks: G.pendingPerks,
      pendingRelics: G.pendingRelics,
      up: { ...G.up },
      research: { ...G.research },
      camps: campsSave(),
      losses: G.losses,
      retries: G.retries,
      easy: G.easyStreak,
      mode: Hooks.save?.(),
      pet: petSave(),
    };
  },

  /** Write the difficulty nudge counters into the stored checkpoint, leaving everything else as it was saved. */
  patchCounts(): void {
    if (G.autotest) return;
    const d = Save.read();
    if (!d) return;
    d.losses = G.losses;
    d.retries = G.retries;
    d.easy = G.easyStreak;
    if (G.flags.noHarder) d.flags = { ...d.flags, noHarder: true };
    try {
      localStorage.setItem(KEY, JSON.stringify(d));
    } catch {
      /* ignore */
    }
  },

  write(): void {
    if (G.autotest) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(Save.snapshot()));
    } catch {
      /* storage full or blocked: the game keeps running without a checkpoint */
    }
  },

  /** The checkpoint of this mode, or of another one (for the main menu). */
  read(mode: Mode = MODE): SaveData | null {
    try {
      const raw = localStorage.getItem(KEYS[mode]);
      if (!raw) return null;
      const d = JSON.parse(raw) as SaveData;
      return d && d.v === 2 && Array.isArray(d.slots) ? d : null;
    } catch {
      return null;
    }
  },

  clear(mode: Mode = MODE): void {
    try {
      localStorage.removeItem(KEYS[mode]);
    } catch {
      /* ignore */
    }
  },

  /** Rebuild the village by replaying every purchase in the checkpoint. */
  restore(d: SaveData): void {
    G.flags = { ...d.flags };
    // Progression first so HP multipliers are right when structures are built.
    G.level = d.level || 1;
    G.xp = d.xp || 0;
    G.perks = { ...(d.perks ?? {}) };
    G.relics = [...(d.relics ?? [])];
    G.pendingPerks = d.pendingPerks || 0;
    G.pendingRelics = d.pendingRelics || 0;
    // The game mode lays its ground out as it was (the March North's lands, walls and pads) before the purchases are replayed.
    Hooks.prepare?.(d.mode, d);
    for (const [id, stage, destroyed, paid] of d.slots) {
      const s = getSlot(id);
      if (!s || s.temp) continue;
      const n = Math.min(stage, s.stages.length);
      for (let i = 0; i < n; i++) {
        s.stage = i + 1;
        s.stages[i].buy(s);
      }
      s.stage = n;
      s.paid = paid || 0;
      if (destroyed && s.struct) St.ruin(s.struct);
      else if (destroyed && s.stage > 0) s.destroyed = true;
    }
    Hooks.restore?.(d.mode, d);
    G.wavesCleared = d.wavesCleared;
    G.coins = d.coins;
    G.endless = d.endless;
    G.tut = d.tut;
    G.flags = { ...G.flags, ...d.flags };
    G.stats = { ...G.stats, ...d.stats };
    St.market.pile = d.marketPile || 0;
    G.losses = d.losses || 0;
    G.retries = d.retries || 0;
    G.easyStreak = d.easy || 0;
    campsRestore(d.camps);
    petRestore(d.pet, G.stats.earned);
    emit('statsChanged');
    St.repairAll();
    Units.fillSoldiers();
    refreshPads(true);
  },
};
