/**
 * Insider tools: the "Skip ahead" test panel on the main menu, which starts a run at any wave with any base.
 *
 * Who gets them:
 *  - the dev server, and any page opened with ?debug (the website too: that's how to try a later wave in a phone's
 *    browser);
 *  - TestFlight installs of the iPhone and iPad app. When the install has a sandbox receipt (TestFlight or Xcode),
 *    the native shell sets window.hearthholdChannel = 'testflight' before the game loads
 *    (ios/App/App/SceneDelegate.swift). App Store installs never have one, so they never show the panel.
 *
 * App Review installs builds the way TestFlight does, so reviewers see the panel too. The review notes
 * (store/ios/metadata/review_information/notes.txt) say so, which keeps it from being a hidden feature
 * (guideline 2.3.1). Players earn their own, smaller skip by holding all 100 waves (unlocks.ts).
 */

export type InsiderSource = 'dev' | 'testflight';

function detect(): InsiderSource | null {
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) return 'dev';
  if ((window as { hearthholdChannel?: unknown }).hearthholdChannel === 'testflight') return 'testflight';
  return null;
}

const source = detect();

/** Why this device has the insider tools, or null if it doesn't. */
export const insiderSource = (): InsiderSource | null => source;
export const isInsider = (): boolean => source !== null;
