/**
 * The warband: companies of foot soldiers raised at home who go wherever the hero goes out past
 * the wall, and hold the front's gate while he's back inside (they're never posted on a wall).
 * They muster at the barracks, or the forward barracks once there is one (base.ts), and fallen
 * ones are replaced between waves. Siege engines are in ram.ts.
 */
import { G } from '../state';
import { PadKit } from '../pads';
import { Units, soldiers } from '../units';
import { MS } from './state';

/** Soldiers in a company. */
export const COMPANY = 4;
const COSTS = [450, 1100, 2400];

export function defineArmy(): void {
  PadKit.def({
    id: 'company',
    group: 'Army',
    pad: { x: -13.2, z: 6.2 },
    needs: ['barracks'],
    stages: COSTS.map((cost, i) => ({
      name: `Raise a Company ${i + 1}/${COSTS.length}`,
      icon: '⚔️',
      cost,
      req: i === 0 ? { wave: 8 } : { keep: 3 + i },
      desc: i === 0 ? 'Four soldiers who march out with you, and hold the gate when you go home' : 'Four more for your warband',
      buy: () => {
        MS.companies = i + 1;
        // Loading a game musters them after everything else is back.
        if (G.phase !== 'menu') Units.fillBand(MS.companies * COMPANY);
      },
    })),
  });
}

/** Replace the fallen (between waves). */
export function refillBand(): void {
  if (MS.companies > 0) Units.fillBand(MS.companies * COMPANY);
}

export const bandSize = (): number => soldiers.filter((s) => s.alive && s.band).length;
