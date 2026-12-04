/**
 * What a feedback post contains, and which Google Form question each part belongs to.
 * Sending and the offline outbox live in feedback.ts. This file stays free of the game
 * so the mapping can be checked on its own.
 *
 * HearthHold Feedback, checked against the live form on 2026-12-04. It has three questions:
 * the 1–5 scale, the paragraph, and "Email for followup". It has no question for the kind
 * the player picks. Until `kind` is set (README, "Player feedback"), the kind is kept on
 * the context line after the note. It is never written in place of the note.
 */

export type FeedbackKind = 'idea' | 'bug' | 'balance' | 'other';

export const FEEDBACK_KINDS: Record<FeedbackKind, string> = {
  idea: '💡 Idea',
  bug: "🐞 Something's wrong",
  balance: '⚖️ Too hard or easy',
  other: '💬 Other',
};

export interface FeedbackForm {
  /** The form's address, ending in /formResponse. */
  action: string;
  /** The paragraph question for the note ('entry.123…'). */
  message: string;
  /** A 1–5 scale for how much they enjoy it. */
  rating?: string;
  /** Short answer for the kind. Left out, it follows the note on the context line. */
  kind?: string;
  /** Short answer for the context line. Left out, it follows the note. */
  details?: string;
  /** Short answer for an email, if they want a reply. */
  email?: string;
}

export const FEEDBACK_FORM: FeedbackForm | null = {
  action: 'https://docs.google.com/forms/d/e/1FAIpQLSfXVqzyOadkN4gLvV4dMxA6u3v8STVmQJoRNpCvFk_bzLyBEQ/formResponse',
  message: 'entry.474376449',
  rating: 'entry.1610907339',
  email: 'entry.415725281',
  // kind: 'entry.…' once the form has an optional short answer named Kind (README).
};

export interface FeedbackDraft {
  kind: FeedbackKind | null;
  /** 1–5, or null when they left the stars clear. */
  rating: number | null;
  /** The words they typed. Required: a rating or a kind is not a note. */
  message: string;
  /** Blank when they don't want a reply. */
  email: string;
  /** Version, game, wave and device. Not the player's words. */
  context: string;
}

/** The kind as the sheet should store it, without the button's emoji. */
export function kindLabel(kind: FeedbackKind | null): string {
  return kind ? FEEDBACK_KINDS[kind].replace(/^\S+\s/, '') : '';
}

/** Blank is fine. Anything else has to be a single address, short enough for the question. */
export function feedbackEmailOk(email: string): boolean {
  const s = email.trim();
  if (!s) return true;
  if (s.length > 200) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

/**
 * The form body. Rating, kind, the note and email each go to their own question.
 * An empty note does not become the kind or the context line. An email that doesn't
 * look like one is left out (the sender refuses the whole post before this matters).
 */
export function feedbackAnswers(form: FeedbackForm, draft: FeedbackDraft): Record<string, string> {
  const message = draft.message.trim();
  const email = draft.email.trim();
  const a: Record<string, string> = {};
  const rating = draft.rating;
  if (form.rating && rating != null && rating >= 1 && rating <= 5) a[form.rating] = String(Math.round(rating));

  const label = kindLabel(draft.kind);
  let details = draft.context;
  if (form.kind) {
    if (label) a[form.kind] = label;
  } else if (label) details = `${label} | ${details}`;

  if (!message) a[form.message] = '';
  else if (form.details) {
    a[form.message] = message;
    a[form.details] = details;
  } else a[form.message] = `${message}\n\n— ${details}`;

  if (form.email && email && feedbackEmailOk(email)) a[form.email] = email;
  return a;
}
