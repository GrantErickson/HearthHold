/**
 * Whose land it is. Each land north of the valley belongs to one of the enemy peoples: they send
 * the waves while you hold the line in front of it, man its fortress and are led by its lord.
 * Their act number (1–5) picks the sky, the guards and the tunnel parties the shared game uses.
 */
import type { EnemyType, ResType } from '../state';

export type FactionId = 'raiders' | 'beasts' | 'dead' | 'frozen' | 'legion';

export interface Faction {
  id: FactionId;
  /** The act whose look and guards they share (config ACTS). */
  act: number;
  name: string;
  /** Said when their land opens. */
  land: string;
  sub: string;
  /** [type, weight, first wave]. */
  roster: [EnemyType, number, number][];
  /** Who holds the fortress; who may lead every tenth wave (once the wave is near the one they lead in Classic). */
  lord: EnemyType;
  bosses: EnemyType[];
  champions: EnemyType[];
  /** What their land is rich in (the outpost's vein), and the fortress's colours. */
  vein: ResType;
  /** A wash over the ground of their land (css rgba). */
  tint: string;
  wood: number;
  cloth: number;
}

export const FACTIONS: Record<FactionId, Faction> = {
  raiders: {
    id: 'raiders', act: 1, name: 'The Raider Clans', land: 'The Clanlands', sub: 'The Warlord holds the north edge of the valley',
    roster: [['raider', 3, 1], ['runner', 1.5, 4], ['brute', 1, 6], ['archer', 1.5, 9], ['shield', 1, 12], ['berserker', 0.6, 24], ['sapper', 0.5, 26], ['ram', 0.3, 30]],
    lord: 'warlord', bosses: ['chieftain'], champions: ['chieftain', 'brute'],
    vein: 'gold', tint: 'rgba(150,118,72,0.16)', wood: 0x5a3a22, cloth: 0xa8322a,
  },
  beasts: {
    id: 'beasts', act: 2, name: 'The Beast Tribes', land: 'The Beast Hills', sub: 'Wolves, berserkers and siege rams pour from the hills',
    roster: [['raider', 2, 1], ['runner', 1, 1], ['wolf', 3, 1], ['brute', 0.8, 1], ['archer', 1.2, 1], ['shield', 0.8, 12], ['berserker', 2, 14], ['sapper', 1, 18], ['shaman', 0.8, 18], ['ram', 0.5, 24]],
    lord: 'trollking', bosses: ['mammoth'], champions: ['berserker', 'brute'],
    vein: 'gold', tint: 'rgba(70,110,40,0.22)', wood: 0x5a3c22, cloth: 0x6a8a2c,
  },
  dead: {
    id: 'dead', act: 3, name: 'The Restless Dead', land: 'The Barrowlands', sub: 'Something stirs in the old barrows',
    roster: [['skeleton', 4, 1], ['raider', 1, 1], ['archer', 1, 1], ['bat', 2, 1], ['brute', 0.6, 1], ['shield', 0.8, 12], ['necro', 0.8, 15], ['wraith', 1.5, 18], ['golem', 0.4, 26]],
    lord: 'lich', bosses: ['wraithqueen'], champions: ['necro', 'golem'],
    vein: 'crystal', tint: 'rgba(90,84,110,0.3)', wood: 0x4a4250, cloth: 0x5a3a7a,
  },
  frozen: {
    id: 'frozen', act: 4, name: 'The Frozen North', land: 'The Frostmarch', sub: 'Winter comes, and the giants with it',
    roster: [['icewolf', 3, 1], ['wolf', 1, 1], ['raider', 1, 1], ['archer', 1, 1], ['shield', 0.8, 12], ['berserker', 1, 14], ['frostmage', 1.2, 16], ['scaler', 1.1, 22], ['thief', 0.35, 26], ['giant', 0.5, 28]],
    lord: 'jarl', bosses: ['witch'], champions: ['frostmage', 'giant'],
    vein: 'crystal', tint: 'rgba(220,232,240,0.28)', wood: 0x6a6a72, cloth: 0xb8e0ee,
  },
  legion: {
    id: 'legion', act: 5, name: 'The Dark Legion', land: 'The Ashen Reach', sub: 'The Dread King marches on HearthHold',
    roster: [['raider', 1.5, 1], ['shield', 1.5, 1], ['archer', 1.2, 1], ['berserker', 1, 14], ['sapper', 0.8, 18], ['knight', 2.5, 20], ['scaler', 1, 20], ['drake', 1, 24], ['thief', 0.4, 26], ['trebuchet', 0.4, 30]],
    lord: 'dreadking', bosses: ['dragon'], champions: ['knight', 'knight'],
    vein: 'gold', tint: 'rgba(70,48,44,0.3)', wood: 0x3a2a26, cloth: 0x5a1a2e,
  },
};

/** The wave each boss leads in Classic: a people's boss doesn't come much before it (it was balanced for that wave). */
const BOSS_WAVE: Partial<Record<EnemyType, number>> = {
  chieftain: 10, warlord: 20, trollking: 30, mammoth: 40, lich: 50, wraithqueen: 60, jarl: 70, witch: 80, dragon: 90, dreadking: 100,
};

/** Who leads wave w (a tenth wave) against you from this people's land; null: Classic's boss for that wave. */
export function bossFor(f: Faction, w: number): EnemyType | null {
  const own = f.bosses.filter((b) => (BOSS_WAVE[b] ?? 0) <= w + 10).pop();
  if (own) return own;
  // Classic's, unless that's the lord waiting in this people's fortress.
  const classic = (Object.keys(BOSS_WAVE) as EnemyType[]).find((b) => BOSS_WAVE[b] === w) ?? null;
  return classic === f.lord ? 'chieftain' : null;
}

/** The peoples past the valley, in no particular order (the plan shuffles them). */
export const OUTLANDS: FactionId[] = ['beasts', 'dead', 'frozen', 'legion'];
