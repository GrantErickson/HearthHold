/**
 * "Support the keep": the game's one purchase, bought once. It fills the dragon's bowl for good (no meals to buy, no
 * sulking, no raids), turns the dragon golden and gives it a few extra tricks. It never makes the waves easier than
 * feeding the dragon with coins does: a supporter just doesn't pay for the meals.
 *
 * The store purchase isn't wired up yet, so nothing offers it to players. In test mode the dragon's screen has a
 * switch that pretends it was bought (kept on this device), and the balance bot plays as a supporter with ?pet=gold.
 */

const KEY = 'hearthold-supporter';
const params = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');

let owned = false;
try {
  owned = localStorage.getItem(KEY) === '1';
} catch {
  /* storage blocked */
}
if (params.get('pet') === 'gold') owned = true;

export const Support = {
  /** This device has supported the keep. */
  get owned(): boolean {
    return owned;
  },
  /** Whether the purchase can be offered here. False until the store purchase is set up. */
  get offered(): boolean {
    return false;
  },
  /** Test mode only: pretend the purchase was made (or undo it). */
  setTest(on: boolean): void {
    owned = on;
    try {
      if (on) localStorage.setItem(KEY, '1');
      else localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  },
};
