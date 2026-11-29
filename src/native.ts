import { Capacitor } from '@capacitor/core';
import type { KeepAwakePlugin } from '@capacitor-community/keep-awake';

/**
 * Glue for the iPhone, iPad and Android app (Capacitor). In a browser it does nothing.
 *  - full screen (no status bar), and the screen stays on while you play (only while you play:
 *    on the menus or a pause it may dim and lock as usual),
 *  - going to the background pauses the game,
 *  - Android's back button: pause, resume, or leave from the main menu.
 */

export interface NativeHooks {
  /** Pause if a game is running. */
  pause(): void;
  /** Back button: true if the game handled it (paused or resumed). */
  back(): boolean;
}

export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

let keepAwake: KeepAwakePlugin | null = null;
/** What the game wants, and what the plugin was last told (null: not told yet). */
let awakeWant = false;
let awakeSet: boolean | null = null;

function applyAwake(): void {
  if (!keepAwake || awakeSet === awakeWant) return;
  awakeSet = awakeWant;
  // A dimmed screen is harmless, so a failure here is ignored.
  void (awakeWant ? keepAwake.keepAwake() : keepAwake.allowSleep()).catch(() => undefined);
}

/** Keep the screen on (a game is running) or let it sleep (menus, pause). Cheap to call every frame. */
export function setAwake(on: boolean): void {
  awakeWant = on;
  applyAwake();
}

export async function initNative(h: NativeHooks): Promise<void> {
  if (!isNativeApp()) return;
  document.documentElement.dataset.nativeApp = Capacitor.getPlatform();
  const [{ StatusBar }, { App }, { KeepAwake }] = await Promise.all([
    import('@capacitor/status-bar'),
    import('@capacitor/app'),
    import('@capacitor-community/keep-awake'),
  ]);
  try {
    await StatusBar.hide();
  } catch {
    /* not on this device */
  }
  keepAwake = KeepAwake;
  applyAwake();
  await App.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) h.pause();
  });
  await App.addListener('backButton', () => {
    if (!h.back()) void App.exitApp();
  });
}
