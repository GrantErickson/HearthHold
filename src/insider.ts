/**
 * Insider tools: the "Skip ahead" panel on the main menu, which starts a run at any wave.
 *
 * Who gets them:
 *  - the dev server, and any page opened with ?debug;
 *  - TestFlight builds of the iPhone and iPad app. When the install has a sandbox receipt (TestFlight or Xcode),
 *    the native shell sets window.hearthholdChannel = 'testflight' before the game loads
 *    (ios/App/App/SceneDelegate.swift). App Store installs never have one, so the store build hides the panel;
 *  - anyone else (App Store, Google Play, the website) who knows the secret: tap the 🏰 on the main menu 7 times
 *    quickly, then enter the insider code. The device remembers it until "Turn off" in the panel.
 *
 * Only a hash of the code ships. That keeps it out of a casual look through the bundle and nothing more: it unlocks a
 * test feature, not anything worth guarding. To change the code, open the game with ?debug, run
 * HH.insiderHash('NEWCODE') in the console and paste the number into CODE_HASH.
 */

export type InsiderSource = 'dev' | 'testflight' | 'code';

const KEY = 'hearthold-insider';
const CODE_HASH = 6635642325292596;

/** cyrb53: a fast 53-bit string hash. */
function hash(s: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Codes ignore case, spaces and punctuation: "hold fast" works as well as "HOLDFAST". */
export const insiderHash = (code: string): number => hash(code.toUpperCase().replace(/[^A-Z0-9]/g, ''));

function detect(): InsiderSource | null {
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) return 'dev';
  if ((window as { hearthholdChannel?: unknown }).hearthholdChannel === 'testflight') return 'testflight';
  try {
    if (localStorage.getItem(KEY) === '1') return 'code';
  } catch {
    /* storage blocked: the code still works until the page closes */
  }
  return null;
}

let source = detect();

/** Why this device has the insider tools, or null if it doesn't. */
export const insiderSource = (): InsiderSource | null => source;
export const isInsider = (): boolean => source !== null;

/** Unlock with the secret code. True if it was right; the device remembers it. */
export function tryInsiderCode(code: string): boolean {
  if (insiderHash(code) !== CODE_HASH) return false;
  if (!source) source = 'code';
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    /* ignore */
  }
  return true;
}

/** Forget a code unlock on this device. TestFlight and dev builds keep their tools. */
export function lockInsider(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  if (source === 'code') source = null;
}
