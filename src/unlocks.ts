/**
 * What a player has earned on this device, kept apart from the checkpoint so a new game doesn't
 * forget it. Holding all 100 waves of the Classic siege unlocks "Start further on" on the main
 * menu: a new Classic game at the head of Act II, III, IV or V (every 20 waves), with the village a
 * typical player would have built by then. Nobody can skip ahead before that (the insiders' test
 * panel aside: see insider.ts).
 */
import { CFG } from './config';
import { G } from './state';
import { on } from './events';
import { MODE } from './mode';
import { Save } from './save';

const KEY = 'hearthold-champion';

/** Where a champion can start a new game: the first wave of each later act. */
export const SKIP_TO = [21, 41, 61, 81];

/** Whether this device has held all 100 waves of the Classic siege. */
export function isChampion(): boolean {
  try {
    if (localStorage.getItem(KEY) === '1') return true;
  } catch {
    /* ignore */
  }
  // Won before this was kept: a Classic checkpoint already past wave 100.
  const d = Save.read('classic');
  return !!d && (d.endless || d.wavesCleared >= CFG.totalWaves);
}

on('victory', () => {
  if (MODE !== 'classic' || G.autotest) return;
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    /* ignore: the endless checkpoint still says so */
  }
});
