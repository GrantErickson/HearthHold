/**
 * The feedback form body: which answer lands in which question.
 * Run: npm test
 */
import {
  FEEDBACK_FORM,
  feedbackAnswers,
  feedbackEmailOk,
  type FeedbackForm,
  type FeedbackKind,
} from '../src/feedback-form.ts';

function eq(actual: unknown, expected: unknown, msg: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${msg}\n  actual: ${a}\n  expected: ${b}`);
}

const form = FEEDBACK_FORM;
if (!form?.rating || !form.email) throw new Error('FEEDBACK_FORM is missing the rating or email question');

eq(form.rating, 'entry.1610907339', 'rating question');
eq(form.message, 'entry.474376449', 'note question');
eq(form.email, 'entry.415725281', 'email question');
eq(form.kind, undefined, 'the live form has no Kind question yet');

// The Dec 3 rows: a rating and a kind, and no typed note. The old body stored
// "— Idea | <context>" in the paragraph. That must not happen.
const empty = feedbackAnswers(form, {
  kind: 'idea',
  rating: 1,
  message: '   ',
  email: '',
  context: 'v1.2.2 android app | March North wave 1 (building)',
});
eq(empty[form.message], '', 'an empty note is not the kind');
eq(empty[form.rating], '1', 'rating 1 stays on the scale');
eq(empty[form.email], undefined, 'a blank email is omitted');
if (Object.values(empty).some((v) => v === 'Idea' || v.startsWith('— Idea'))) {
  throw new Error('the kind was written into an answer with no note');
}

// A real note, with the form as it is today: the kind follows the note, the
// rating is the digit the scale expects, and the email has its own question.
const today = feedbackAnswers(form, {
  kind: 'bug',
  rating: 5,
  message: 'The ram stuck on the gate',
  email: '  ada@example.com  ',
  context: 'v1.2.2 android app',
});
eq(today[form.rating], '5', 'rating 5');
eq(today[form.email], 'ada@example.com', 'trimmed email');
eq(today[form.message], "The ram stuck on the gate\n\n— Something's wrong | v1.2.2 android app", 'note, then kind and context');
if (today[form.message] === "Something's wrong") throw new Error('the kind replaced the note');

// Once the form has its own questions, the four parts do not share a field.
const split: FeedbackForm = { ...form, kind: 'entry.111', details: 'entry.222' };
const labels: [FeedbackKind, string, number][] = [
  ['idea', 'Idea', 1],
  ['bug', "Something's wrong", 5],
  ['balance', 'Too hard or easy', 3],
  ['other', 'Other', 4],
];
for (const [kind, label, rating] of labels) {
  const a = feedbackAnswers(split, {
    kind,
    rating,
    message: 'A note',
    email: 'a@b.co',
    context: 'ctx',
  });
  eq(a[split.kind!], label, `${kind} label`);
  eq(a[split.rating!], String(rating), `${kind} rating`);
  eq(a[split.message], 'A note', `${kind} note is only the note`);
  eq(a[split.details!], 'ctx', `${kind} context`);
  eq(a[split.email!], 'a@b.co', `${kind} email`);
}

const noStars = feedbackAnswers(split, {
  kind: null,
  rating: null,
  message: 'Just a note',
  email: '',
  context: 'ctx',
});
eq(noStars[split.rating!], undefined, 'no rating is omitted');
eq(noStars[split.kind!], undefined, 'no kind is omitted');
eq(noStars[split.message], 'Just a note', 'note alone');
eq(noStars[split.email!], undefined, 'no email is omitted');

// A rating outside 1–5 is not the scale's answer, and a bad email is not stored.
const junk = feedbackAnswers(form, {
  kind: 'other',
  rating: 0,
  message: 'Hi',
  email: 'not-an-email',
  context: 'ctx',
});
eq(junk[form.rating], undefined, 'rating 0 is dropped');
eq(junk[form.email], undefined, 'a bad email is dropped');
eq(junk[form.message], 'Hi\n\n— Other | ctx', 'the note is still the note');

eq(feedbackEmailOk(''), true, 'blank email');
eq(feedbackEmailOk('  ada@example.com '), true, 'padded email');
eq(feedbackEmailOk('ada@example.com'), true, 'normal email');
eq(feedbackEmailOk('not-an-email'), false, 'missing @');
eq(feedbackEmailOk('a@b'), false, 'missing dot');
eq(feedbackEmailOk('a b@c.com'), false, 'space');
eq(feedbackEmailOk(`${'a'.repeat(200)}@b.co`), false, 'too long');

console.log('feedback form mapping ok');
