/**
 * Player feedback, sent from the game to a Google Form (its answers land in a Google Sheet):
 * no server of our own and no account for the player. Nothing is sent unless the player presses
 * Send, and then only a note they typed, plus an optional rating, the kind they picked, an
 * optional email, and a line of context: the version, which game and wave, and the kind of device.
 *
 * The form is set up in FEEDBACK_FORM (README, "Player feedback"): its address and the ids
 * of its questions. The kind and the context each have their own question when the form has
 * one; otherwise they follow the note. They are never sent in place of it.
 */
import { Capacitor } from '@capacitor/core';
import { version } from '../package.json';
import { G } from './state';
import { MODE } from './mode';
import { Diff } from './difficulty';
import { Hooks } from './hooks';
import {
  FEEDBACK_FORM,
  feedbackAnswers,
  feedbackEmailOk,
  type FeedbackForm,
  type FeedbackKind,
} from './feedback-form';

export { FEEDBACK_FORM, FEEDBACK_KINDS, feedbackEmailOk } from './feedback-form';
export type { FeedbackForm, FeedbackKind } from './feedback-form';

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

  /** Whether the form has a place for an email. */
  get asksEmail(): boolean {
    return !!form?.email;
  },

  /**
   * Send a rating (1–5, or null), a kind, a note and an optional email: 'sent', 'queued'
   * (no connection: it goes next time), 'invalid' (no note, or an email that doesn't look
   * like one), or 'off' (no form set up). The note is required.
   */
  async send(kind: FeedbackKind | null, rating: number | null, message: string, email = ''): Promise<'sent' | 'queued' | 'off' | 'invalid'> {
    if (!form) return 'off';
    if (!message.trim() || !feedbackEmailOk(email)) return 'invalid';
    const a = feedbackAnswers(form, { kind, rating, message, email, context: feedbackContext() });
    if (!a[form.message]) return 'invalid';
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
