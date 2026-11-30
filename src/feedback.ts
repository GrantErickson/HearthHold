/**
 * Player feedback, sent from the game to a Google Form (its answers land in a Google Sheet):
 * no server of our own and no account for the player. Nothing is sent unless the player presses
 * Send, and then only their rating, their message and a line of context: the version, which game
 * and wave, and the kind of device.
 *
 * The form is set up in FEEDBACK_FORM below (README, "Player feedback"): its address and the ids
 * of its questions. A question the form doesn't have folds into the message.
 */
import { Capacitor } from '@capacitor/core';
import { version } from '../package.json';
import { G } from './state';
import { MODE } from './mode';
import { Diff } from './difficulty';
import { Hooks } from './hooks';

export interface FeedbackForm {
  /** The form's address, ending in /formResponse. */
  action: string;
  /** The paragraph question for the message ('entry.123…'). */
  message: string;
  /** A 1–5 scale for how much they enjoy it. */
  rating?: string;
  /** Short answers for the kind and the context line; left out, they go after the message. */
  kind?: string;
  details?: string;
}

/** HearthHold Feedback: "How much did you enjoy playing so far" (1 Hated it … 5 Loved it!) and "How could we make it better?". */
export const FEEDBACK_FORM: FeedbackForm | null = {
  action: 'https://docs.google.com/forms/d/e/1FAIpQLSfXVqzyOadkN4gLvV4dMxA6u3v8STVmQJoRNpCvFk_bzLyBEQ/formResponse',
  message: 'entry.474376449',
  rating: 'entry.1610907339',
};

export type FeedbackKind = 'idea' | 'bug' | 'balance' | 'other';
export const FEEDBACK_KINDS: Record<FeedbackKind, string> = {
  idea: '💡 Idea',
  bug: "🐞 Something's wrong",
  balance: '⚖️ Too hard or easy',
  other: '💬 Other',
};

let form: FeedbackForm | null = FEEDBACK_FORM;

/** One message on its way: the form's answers. */
type Answers = Record<string, string>;

const OUTBOX = 'hearthold-feedback-outbox';

function readOutbox(): Answers[] {
  try {
    const v = JSON.parse(localStorage.getItem(OUTBOX) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function writeOutbox(list: Answers[]): void {
  try {
    if (list.length) localStorage.setItem(OUTBOX, JSON.stringify(list.slice(-10)));
    else localStorage.removeItem(OUTBOX);
  } catch {
    /* storage off: it's lost */
  }
}

/**
 * Post the answers. The form doesn't let a page read its reply, so a request that gets there
 * counts as sent; only a failed connection is caught.
 */
async function post(a: Answers): Promise<boolean> {
  if (!form) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    await fetch(form.action, { method: 'POST', mode: 'no-cors', body: new URLSearchParams(a) });
    return true;
  } catch {
    return false;
  }
}

const platform = (): string => {
  const p = Capacitor.getPlatform();
  return p === 'web' ? 'web' : `${p} app`;
};

/** The line of context sent with a message. */
export function feedbackContext(): string {
  const parts: string[] = [`v${version} ${platform()}`];
  const game = MODE === 'march' ? 'March North' : 'Classic';
  if (G.phase === 'menu') parts.push(`${game}, at the menu`);
  else {
    parts.push(`${game} wave ${G.wavesCleared + 1}${G.phase === 'wave' ? ' (fighting)' : G.phase === 'build' ? ' (building)' : ` (${G.phase})`}`);
    parts.push(`${Diff.def.name}, hero lv ${G.level}, keep lv ${G.keepLevel}`);
    const more = Hooks.describe?.();
    if (more) parts.push(more);
  }
  if (G.debug) parts.push('test mode');
  const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  parts.push(`${innerWidth}x${innerHeight}${touch ? ' touch' : ''}`);
  parts.push(navigator.userAgent);
  return parts.join(' | ');
}

export const Feedback = {
  /** Whether there's a form to send to. */
  get ready(): boolean {
    return !!form;
  },

  /** Whether to offer it: a form is set up, or this is test mode (to see the box). */
  get offered(): boolean {
    return !!form || G.debug;
  },

  /** Whether the form asks how much they enjoy it. */
  get asksRating(): boolean {
    return !!form?.rating;
  },

  /**
   * Send a rating (1–5, or null) and a message (either may be empty, not both): 'sent', 'queued'
   * (no connection: it goes next time), or 'off' (no form set up).
   */
  async send(kind: FeedbackKind | null, rating: number | null, message: string): Promise<'sent' | 'queued' | 'off'> {
    if (!form) return 'off';
    const label = kind ? FEEDBACK_KINDS[kind].replace(/^\S+\s/, '') : '';
    const a: Answers = {};
    if (form.rating && rating) a[form.rating] = String(rating);
    // A question the form doesn't have folds into the one before it.
    let details = feedbackContext();
    if (form.kind) a[form.kind] = label;
    else if (label) details = `${label} | ${details}`;
    if (form.details) {
      a[form.message] = message;
      a[form.details] = details;
    } else a[form.message] = message ? `${message}\n\n— ${details}` : `— ${details}`;
    // Anything still waiting goes first.
    await Feedback.flush();
    if (await post(a)) return 'sent';
    writeOutbox([...readOutbox(), a]);
    return 'queued';
  },

  /** Send what's waiting from when there was no connection. */
  async flush(): Promise<void> {
    const list = readOutbox();
    if (!list.length || !form) return;
    const left: Answers[] = [];
    for (const a of list) if (!(await post(a))) left.push(a);
    writeOutbox(left);
  },

  /** Test mode: point it at another form (or none) for this session. */
  useForm(f: FeedbackForm | null): void {
    form = f;
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void Feedback.flush());
  // Once the game has loaded, anything left from last time.
  setTimeout(() => void Feedback.flush(), 4000);
}
