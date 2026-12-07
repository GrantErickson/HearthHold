/**
 * Anonymous play stats: how many people play, which game and difficulty, how far they get and how
 * each wave goes. Sent to a PostHog project (posthog.com) over its plain HTTP API: no SDK, no
 * cookies, no advertising id, nothing typed by the player. Each install gets a random id (made
 * here, not read from the device), so one player's waves can be counted together; it isn't linked
 * to an account, a name or a device identifier.
 *
 * Players can turn it off in the pause menu ("Share play stats"); off, nothing is sent and the
 * id is forgotten. It is also off in test mode, in the autotest bot and on the dev server.
 *
 * Set up in STATS below (README, "Play stats"): the project's API key (a public key, made to
 * ship in apps) and its host. With STATS set to null nothing is sent.
 */
import { Capacitor } from '@capacitor/core';
import { version } from '../package.json';
import { G } from './state';
import { MODE } from './mode';
import { Diff, waveLog } from './difficulty';
import { Hooks } from './hooks';
import { petStats } from './companion';
import { on } from './events';
import { S } from './structures';

export interface StatsProject {
  /** Ingestion host: https://us.i.posthog.com (US cloud) or https://eu.i.posthog.com (EU cloud). */
  host: string;
  /** The project API key (phc_…): Project settings → Project API key. */
  key: string;
}

/** The PostHog project the stats go to. null: no stats are sent. */
export const STATS: StatsProject | null = {
  host: 'https://us.i.posthog.com',
  key: 'phc_oCJdYVjgCJy58mBeCJSLn8f9qpViyvrAsVXMYLaYUEn5',
};

let project: StatsProject | null = STATS;

const ID_KEY = 'hearthold-stats-id';
const OFF_KEY = 'hearthold-stats-off';
const OUTBOX = 'hearthold-stats-outbox';
/** Kept while offline; older events are dropped past this. */
const OUTBOX_MAX = 200;
const FLUSH_EVERY = 20_000;

interface StatsEvent {
  event: string;
  timestamp: string;
  properties: Record<string, string | number | boolean>;
}

const params = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');

function channel(): string {
  if ((window as { hearthholdChannel?: unknown }).hearthholdChannel === 'testflight') return 'testflight';
  const p = Capacitor.getPlatform();
  return p === 'web' ? 'web' : 'store';
}

let off = false;
try {
  off = localStorage.getItem(OFF_KEY) === '1';
} catch {
  /* ignore */
}

/** Sending at all: a project is set, the player hasn't turned it off, and this isn't a test. `?stats` sends from a test too. */
function active(): boolean {
  if (!project || off || G.autotest) return false;
  if (params.has('stats')) return true;
  return !import.meta.env.DEV && !G.debug;
}

function installId(): string {
  try {
    let id = localStorage.getItem(ID_KEY);
    if (!id) {
      id = crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(ID_KEY, id);
    }
    return id;
  } catch {
    return 'no-storage';
  }
}

let queue: StatsEvent[] = [];
try {
  const v = JSON.parse(localStorage.getItem(OUTBOX) ?? '[]');
  if (Array.isArray(v)) queue = v;
} catch {
  /* ignore */
}

function keep(): void {
  try {
    if (queue.length) localStorage.setItem(OUTBOX, JSON.stringify(queue.slice(-OUTBOX_MAX)));
    else localStorage.removeItem(OUTBOX);
  } catch {
    /* storage off: they go with this page or not at all */
  }
}

/** The same for every event: which build, which game, what kind of screen. */
function common(): Record<string, string | number | boolean> {
  const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  return {
    distinct_id: installId(),
    $process_person_profile: false,
    $geoip_disable: true,
    app_version: version,
    platform: Capacitor.getPlatform(),
    channel: channel(),
    game: MODE,
    difficulty: Diff.def.name,
    touch,
    screen: `${Math.round(innerWidth / 50) * 50}x${Math.round(innerHeight / 50) * 50}`,
    locale: navigator.language || '',
  };
}

let sending = false;

async function flush(leaving = false): Promise<void> {
  if (!project || sending || !queue.length) return;
  if (!active()) {
    queue = [];
    keep();
    return;
  }
  if (navigator.onLine === false) return;
  const batch = queue.slice(0, 50);
  sending = true;
  try {
    const res = await fetch(`${project.host.replace(/\/$/, '')}/batch/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: project.key, batch }),
      // A page being closed still gets its last events out.
      keepalive: leaving,
    });
    // A rejected batch (a bad key, a malformed event) would never go: drop it rather than retry forever.
    if (res.ok || (res.status >= 400 && res.status < 500)) queue = queue.slice(batch.length);
  } catch {
    /* offline or blocked: try again later */
  } finally {
    sending = false;
    keep();
  }
}

/** Record one event (sent within a few seconds, or later if offline). */
export function track(event: string, props: Record<string, string | number | boolean | undefined> = {}): void {
  if (!active()) return;
  const properties = common();
  for (const [k, v] of Object.entries(props)) if (v !== undefined) properties[k] = v;
  queue.push({ event, timestamp: new Date().toISOString(), properties });
  keep();
}

// ───────────────────────────── What is tracked ─────────────────────────────

/** Seconds the current wave has been running (real time, not game time), and this session's play. */
let waveStartedAt = 0;
let sessionStartedAt = 0;
let wavesThisSession = 0;

/** Where the game is: wave, hero and keep, and the mode's own progress (the March's front). */
function where(): Record<string, string | number | undefined> {
  return { wave: G.wavesCleared + 1, hero_level: G.level, keep_level: G.keepLevel, ...Hooks.progress?.() };
}

export const Stats = {
  /** Whether the player shares stats (the pause menu's switch). */
  get on(): boolean {
    return !off;
  },
  /** Whether there's a project to send to (the switch shows only then, or in test mode). */
  get ready(): boolean {
    return !!project;
  },

  /** Test mode: send to another project (or a local stand-in) for this session; with `?stats` it sends from test mode. */
  useProject(p: StatsProject | null): void {
    project = p;
  },

  /** Send what's waiting now (tests). */
  flush: (): Promise<void> => flush(),

  setOn(v: boolean): void {
    if (v === !off) return;
    if (!v) track('stats_off');
    void flush();
    off = !v;
    try {
      if (off) {
        localStorage.setItem(OFF_KEY, '1');
        localStorage.removeItem(ID_KEY);
        queue = [];
        keep();
      } else localStorage.removeItem(OFF_KEY);
    } catch {
      /* ignore */
    }
  },

  /** The game has loaded. */
  boot(): void {
    sessionStartedAt = performance.now();
    track('app_open');
    setInterval(() => void flush(), FLUSH_EVERY);
    setTimeout(() => void flush(), 3000);
    window.addEventListener('online', () => void flush());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      if (sessionStartedAt) track('app_hide', { minutes: Math.round((performance.now() - sessionStartedAt) / 6000) / 10, waves_played: wavesThisSession });
      void flush(true);
    });
  },

  /** A game starts: new, continued from the checkpoint, or skipped ahead (after winning: see unlocks.ts). */
  gameStart(kind: 'new' | 'continue' | 'skip'): void {
    track('game_start', { kind, ...where() });
  },
};

on('waveStart', (w) => {
  waveStartedAt = performance.now();
  // The tutorial is done and the first fight begins: the first step of the "how far do they get" funnel.
  if ((w as number) === 1) track('first_wave', where());
});

on('waveClear', (info) => {
  const wave = (info as { wave: number }).wave;
  wavesThisSession++;
  const keepHp = S.keep ? S.keep.hp / S.keep.maxHp : 1;
  track('wave_end', {
    result: 'cleared',
    wave,
    seconds: waveStartedAt ? Math.round((performance.now() - waveStartedAt) / 1000) : undefined,
    hero_level: G.level,
    keep_level: G.keepLevel,
    keep_low: Math.round(Math.min(waveLog.minKeep, keepHp) * 100),
    lost_defenses: waveLog.lost,
    hero_falls: waveLog.downs,
    speed: G.speed,
    ...Hooks.progress?.(),
    ...petStats(),
  });
});

on('keepDestroyed', () => {
  if (G.phase === 'gameover') return;
  track('wave_end', {
    result: 'lost',
    wave: G.wave,
    seconds: waveStartedAt ? Math.round((performance.now() - waveStartedAt) / 1000) : undefined,
    hero_level: G.level,
    keep_level: G.keepLevel,
    lost_defenses: waveLog.lost,
    hero_falls: waveLog.downs,
    speed: G.speed,
    ...Hooks.progress?.(),
    ...petStats(),
  });
  void flush();
});

on('victory', () => {
  track('victory', { wave: G.wavesCleared, hero_level: G.level, kills: G.stats.kills });
  void flush();
});

on('difficulty', () => track('difficulty_change', where()));

on('march', (what) => {
  if (what === 'captured' || what === 'fellBack') track(`march_${what === 'captured' ? 'capture' : 'fall_back'}`, where());
});
