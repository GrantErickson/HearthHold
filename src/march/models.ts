/**
 * The enemy's fortresses, built from the same cartoon parts as everything else (models.ts):
 * dark palisades with shields in their colours, a barred gate between two timber posts,
 * watchtowers, the lord's war hall, and banners (theirs, or blue once it's yours).
 * Each people builds in its own timber and cloth (`Tint`; the Warlord's is the default).
 */
import { Parts, cachedGeo, type Part } from '../models';

const { box, sbox, cyl, cone, dod, ball, prism, glow } = Parts;
const PI = Math.PI;

export interface Tint {
  wood: number;
  cloth: number;
}
const WARLORD: Tint = { wood: 0x5a3a22, cloth: 0xa8322a };

function mul(c: number, k: number): number {
  const ch = (s: number) => Math.max(0, Math.min(255, Math.round(((c >> s) & 255) * k)));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
/** Two timbers, the stake tips, the rails, the cloth. */
function woods(t: Tint): { W: [number, number]; TIP: number; RAIL: number; RED: number; key: string } {
  return { W: [t.wood, mul(t.wood, 0.87)], TIP: mul(t.wood, 1.36), RAIL: mul(t.wood, 0.69), RED: t.cloth, key: `${t.wood.toString(16)}-${t.cloth.toString(16)}` };
}
const BONE = 0xe8dcc0;
const IRON = 0x4a4e58;
const BLUE = 0x2d63c8;

/** A stretch of sharpened stakes `len` long (along x), `h` tall, shields and spikes facing +z (outward). */
export function palisadeGeo(len: number, h = 2.8, tint: Tint = WARLORD): ReturnType<typeof cachedGeo> {
  const L = Math.round(len * 10) / 10;
  const { W: WOOD, TIP, RAIL, RED, key } = woods(tint);
  return cachedGeo(`mpal${L}x${h}${key}`, () => {
    const p: Part[] = [];
    const n = Math.max(2, Math.round(L / 0.62));
    const step = L / n;
    for (let i = 0; i < n; i++) {
      const x = -L / 2 + step * (i + 0.5);
      const hh = h * (0.92 + ((i * 7) % 5) * 0.03);
      p.push(cyl(0.3, 0.33, hh, 6, WOOD[i % 2], [x, hh / 2, 0]), cone(0.3, 0.55, 6, TIP, [x, hh + 0.27, 0]));
    }
    // Rails behind (inside the fortress), shields and outward stakes in front.
    p.push(box(L, 0.22, 0.16, RAIL, [0, 0.8, -0.34]), box(L, 0.22, 0.16, RAIL, [0, h - 0.7, -0.34]));
    for (let x = -L / 2 + 2.2; x < L / 2 - 1; x += 4.4) {
      p.push(cyl(0.42, 0.42, 0.1, 10, RED, [x, h * 0.55, 0.36], [PI / 2, 0, 0]), cyl(0.12, 0.12, 0.14, 8, IRON, [x, h * 0.55, 0.42], [PI / 2, 0, 0]));
    }
    for (let x = -L / 2 + 1.1; x < L / 2 - 0.4; x += 2.2) p.push(cone(0.09, 1.1, 4, TIP, [x, 0.55, 0.6], [1.0, 0, 0]));
    return p;
  });
}

/** Two big timber posts and the lintel over the gate (the door is separate). */
export const gateFrameGeo = (tint: Tint = WARLORD) => {
  const { W: WOOD, RAIL, RED, key } = woods(tint);
  return cachedGeo('mgateframe' + key, () => {
    const p: Part[] = [];
    for (const sx of [-1, 1]) {
      p.push(box(1.3, 4.4, 1.3, WOOD[0], [sx * 3.1, 2.2, 0]), cone(0.85, 1.1, 4, RED, [sx * 3.1, 4.95, 0], [0, PI / 4, 0]));
      p.push(cone(0.12, 0.9, 5, BONE, [sx * 3.1 + sx * 0.5, 3.8, 0.7], [0.4, 0, sx * -0.9]));
    }
    p.push(box(7.4, 0.7, 1.1, RAIL, [0, 4.2, 0]));
    // A horned skull over the gate, and the Warlord's red banners.
    p.push(ball(0.38, BONE, [0, 4.25, 0.62]), cone(0.1, 0.7, 5, BONE, [-0.45, 4.55, 0.62], [0, 0, 1.0]), cone(0.1, 0.7, 5, BONE, [0.45, 4.55, 0.62], [0, 0, -1.0]));
    for (const sx of [-1, 1]) p.push(sbox(0.9, 1.6, 0.05, RED, [sx * 1.9, 3.1, 0.58]), sbox(0.9, 0.12, 0.06, 0xf2c230, [sx * 1.9, 3.85, 0.6]));
    return p;
  });
};

/** The barred door. */
export const gateDoorGeo = (tint: Tint = WARLORD) => {
  const { W: WOOD, key } = woods(tint);
  return cachedGeo('mgatedoor' + key, () => {
    const p: Part[] = [];
    for (let i = 0; i < 7; i++) p.push(sbox(0.68, 3.6, 0.32, WOOD[i % 2], [-2.04 + i * 0.68, 1.8, 0]));
    for (const y of [0.8, 1.9, 3.0]) p.push(sbox(4.9, 0.2, 0.08, IRON, [0, y, 0.2]));
    for (let i = 0; i < 4; i++) p.push(ball(0.08, 0x8a8e98, [-1.5 + i, 1.9, 0.26]));
    return p;
  });
};

/** What's left of the door. */
export const gateWreckGeo = (tint: Tint = WARLORD) => {
  const { W: WOOD, key } = woods(tint);
  return cachedGeo('mgatewreck' + key, () => {
    const p: Part[] = [];
    for (let i = 0; i < 6; i++) {
      const x = -2 + i * 0.8;
      p.push(sbox(0.6, 0.18, 1.6 + (i % 3) * 0.4, WOOD[i % 2], [x, 0.12, 0.6 + (i % 2) * 0.4], [0, (i - 2.5) * 0.35, 0.1]));
    }
    p.push(sbox(3.2, 0.12, 0.1, IRON, [0.3, 0.2, 1.5], [0, 0.4, 0]));
    p.push(sbox(0.62, 1.4, 0.3, WOOD[0], [-2.1, 0.7, 0], [0, 0, 0.3]), sbox(0.62, 1.1, 0.3, WOOD[1], [2.1, 0.55, 0], [0, 0, -0.35]));
    return p;
  });
};

/** A watchtower of dark timber with a red roof, and the archer up top. */
export const foeTowerGeo = (tint: Tint = WARLORD) => {
  const { W: WOOD, RAIL, RED, key } = woods(tint);
  return cachedGeo('mfoetower' + key, () => {
    const p: Part[] = [];
    for (const sx of [-0.85, 0.85]) for (const sz of [-0.85, 0.85]) p.push(box(0.26, 3.5, 0.26, WOOD[0], [sx, 1.75, sz]));
    p.push(box(1.9, 0.14, 0.14, RAIL, [0, 1.3, 0.85], [0, 0, 0.5]), box(1.9, 0.14, 0.14, RAIL, [0, 1.3, -0.85], [0, 0, -0.5]));
    p.push(box(2.5, 0.25, 2.5, 0x6b4423, [0, 3.5, 0]));
    for (const [x, z, w, d] of [[0, 1.2, 2.5, 0.1], [0, -1.2, 2.5, 0.1], [1.2, 0, 0.1, 2.5], [-1.2, 0, 0.1, 2.5]] as const) p.push(box(w, 0.55, d, WOOD[1], [x, 3.85, z]));
    for (const sx of [-1.1, 1.1]) for (const sz of [-1.1, 1.1]) p.push(box(0.12, 1.3, 0.12, WOOD[0], [sx, 4.25, sz]));
    p.push(cone(2.0, 1.3, 4, RED, [0, 5.45, 0], [0, PI / 4, 0]));
    p.push(sbox(0.7, 0.9, 0.05, RED, [0, 2.4, 0.9]), ball(0.2, BONE, [0, 2.95, 0.92]));
    // The archer: hooded, bow drawn, facing out (+z).
    p.push(cyl(0.26, 0.32, 0.75, 8, 0x6a2a24, [0, 4.1, 0.2]), ball(0.22, 0xe0b08a, [0, 4.62, 0.2]), cone(0.27, 0.42, 8, 0x4a1c18, [0, 4.84, 0.18]));
    p.push(cyl(0.035, 0.035, 1.0, 5, 0x3a2616, [0.22, 4.3, 0.55], [0, 0, 0.15]));
    return p;
  });
};

/** A fallen watchtower. */
export const foeTowerWreckGeo = (tint: Tint = WARLORD) => {
  const { W: WOOD, RED, key } = woods(tint);
  return cachedGeo('mfoetowerwreck' + key, () => [
    dod(0.6, 0x5a4a3a, [0.3, 0.25, 0.1], [0.4, 0, 0], [1.4, 0.5, 1]),
    sbox(2.4, 0.2, 0.3, WOOD[0], [0, 0.18, 0.5], [0, 0.5, 0.15]),
    sbox(2.0, 0.2, 0.3, WOOD[1], [-0.3, 0.14, -0.6], [0, -0.7, 0.1]),
    sbox(0.26, 2.2, 0.26, WOOD[0], [0.9, 0.3, -0.2], [0, 0, 1.3]),
    cone(1.2, 0.8, 4, RED, [-0.7, 0.35, 0.4], [0.5, 0.3, 0.6]),
  ]);
};

/** The Warlord's war hall: a longhouse with a horned ridge. `mine`: your banner flies over it. */
export function hallGeo(mine: boolean, tint: Tint = WARLORD): ReturnType<typeof cachedGeo> {
  const RED = tint.cloth;
  return cachedGeo((mine ? 'mhallmine' : 'mhall') + woods(tint).key, () => {
    const p: Part[] = [];
    p.push(box(7.0, 2.4, 4.8, 0x6b4a2e, [0, 1.2, 0]), box(7.2, 0.4, 5.0, 0x4a3220, [0, 0.2, 0]));
    for (const x of [-3.3, -1.1, 1.1, 3.3]) p.push(box(0.3, 2.5, 0.3, 0x3e2716, [x, 1.25, 2.45]));
    // A thatched roof with a dark ridge and eaves, so it reads as a roof from above.
    p.push(prism(7.8, 5.6, 2.4, 0xc49a52, [0, 2.4, 0]));
    p.push(box(8.0, 0.22, 0.3, 0x5a3220, [0, 4.78, 0]));
    for (const sz of [-1, 1]) p.push(box(8.0, 0.14, 0.3, 0x8a6a36, [0, 2.5, sz * 2.7]));
    for (const x of [-2.6, 0, 2.6]) for (const sz of [-1, 1]) p.push(box(0.12, 0.08, 2.9, 0x9a7a40, [x, 3.6, sz * 1.35], [sz * 0.71, 0, 0]));
    // Crossed horns at both ends of the ridge.
    for (const sx of [-1, 1]) {
      p.push(cone(0.12, 1.0, 5, BONE, [sx * 3.95, 5.0, 0.25], [0.5, 0, sx * 0.4]), cone(0.12, 1.0, 5, BONE, [sx * 3.95, 5.0, -0.25], [-0.5, 0, sx * 0.4]));
    }
    // The door, shields either side, a fire bowl glowing in front.
    p.push(box(1.5, 1.9, 0.14, 0x3a2414, [0, 0.95, 2.42]), glow(box(1.1, 1.5, 0.05, 0xffb04a, [0, 0.8, 2.36]), 0.6));
    for (const sx of [-1, 1]) p.push(cyl(0.45, 0.45, 0.1, 10, mine ? BLUE : RED, [sx * 2.2, 1.5, 2.46], [PI / 2, 0, 0]), cyl(0.13, 0.13, 0.14, 8, IRON, [sx * 2.2, 1.5, 2.52], [PI / 2, 0, 0]));
    // The banner pole on the roof.
    p.push(cyl(0.06, 0.06, 2.6, 6, 0x3a2616, [2.6, 5.3, 0]));
    p.push(sbox(1.5, 0.95, 0.05, mine ? BLUE : RED, [3.38, 6.05, 0]));
    if (mine) p.push(sbox(0.5, 0.5, 0.06, 0xf2c230, [3.38, 6.05, 0], [0, 0, PI / 4]));
    else p.push(ball(0.16, BONE, [3.38, 6.05, 0.05]));
    return p;
  });
}

/** A banner on a pole (`mine`: blue and gold; else the Warlord's red). */
export function bannerGeo(mine: boolean, tint: Tint = WARLORD): ReturnType<typeof cachedGeo> {
  const RED = tint.cloth;
  return cachedGeo((mine ? 'mbannermine' : 'mbanner') + (mine ? '' : woods(tint).key), () => [
    cyl(0.07, 0.09, 3.6, 6, 0x3a2616, [0, 1.8, 0]),
    ball(0.13, 0xf2c230, [0, 3.66, 0]),
    sbox(1.3, 1.7, 0.05, mine ? BLUE : RED, [0.72, 2.75, 0]),
    sbox(1.3, 0.16, 0.06, 0xf2c230, [0.72, 3.55, 0]),
    ...(mine ? [sbox(0.5, 0.5, 0.07, 0xf2c230, [0.72, 2.8, 0], [0, 0, PI / 4])] : [ball(0.22, BONE, [0.72, 2.8, 0.05])]),
    dod(0.5, 0x8a847a, [0, 0.15, 0], [0, 0, 0], [1, 0.35, 1]),
  ]);
}

/** Your colours on the ram. */
export const pennantGeo = () =>
  cachedGeo('mpennant', () => [cyl(0.04, 0.04, 1.3, 5, 0x3a2616, [0, 0.65, 0]), sbox(0.7, 0.42, 0.04, BLUE, [0.36, 1.08, 0]), sbox(0.7, 0.08, 0.05, 0xf2c230, [0.36, 1.27, 0])], false);

/** Stakes and planks scattered where a wall stood. */
export function wreckGeo(len: number, tint: Tint = WARLORD): ReturnType<typeof cachedGeo> {
  const L = Math.round(len);
  const { W: WOOD, key } = woods(tint);
  return cachedGeo(`mwreck${L}${key}`, () => {
    const p: Part[] = [];
    const n = Math.max(2, Math.round(L / 1.5));
    for (let i = 0; i < n; i++) {
      const x = -L / 2 + (L / n) * (i + 0.5);
      p.push(cyl(0.26, 0.3, 0.8 + (i % 3) * 0.35, 6, WOOD[i % 2], [x, 0.35, (i % 2) * 0.5 - 0.25], [0.35 * (i % 2 ? 1 : -1), 0, 0.6 * ((i % 3) - 1)]));
    }
    return p;
  });
}
