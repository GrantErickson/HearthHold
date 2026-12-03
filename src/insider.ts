/**
 * Insider tools: the "Skip ahead" test panel on the main menu, which starts a run at any wave with any base.
 *
 * Only on the dev server and on a page opened with ?debug (the website too: that's how to try a later wave on a
 * phone, in its browser). The store apps never show it, TestFlight included: App Review installs builds the way
 * TestFlight does, and a test panel there reads as a hidden feature (guideline 2.3.1). The TestFlight flag the iOS
 * shell sets (window.hearthholdChannel, ios/App/App/SceneDelegate.swift) now only tags testers' play stats
 * (stats.ts). Players earn their own, smaller skip by holding all 100 waves (unlocks.ts).
 */

export type InsiderSource = 'dev';

const source: InsiderSource | null = import.meta.env.DEV || new URLSearchParams(location.search).has('debug') ? 'dev' : null;

/** Why this device has the insider tools, or null if it doesn't. */
export const insiderSource = (): InsiderSource | null => source;
export const isInsider = (): boolean => source !== null;
