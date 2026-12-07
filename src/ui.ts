import * as THREE from 'three';
import { scene } from './engine';
import { G, actOf } from './state';
import { CFG, ACTS, MODS, PERKS, RELICS, DIFFS, isBossWave, bossName } from './config';
import { hero, capacity, maxHp, respawnIn, heroHurt } from './hero';
import { Danger } from './threats';
import { seat } from './structures';
import { Units } from './units';
import { camps } from './camps';
import { Waves, type WaveClearInfo } from './waves';
import { makeMarker, makePointer } from './models';
import { clamp, fmtTime } from './util';
import { Sfx } from './audio';
import { on } from './events';
import { nameOf, type Slot } from './pads';
import { Save } from './save';
import { Env } from './env';
import { currentOffer, takeChoice, pendingChoices, xpRatio, type Choice } from './progress';
import { ABILITIES, ABILITY_INFO, blocked, cast, cooldown, maxCd, unlocked, type AbilityId } from './abilities';
import type { HappeningInfo } from './happenings';
import type { Objective } from './tutorial';
import type { JumpBase } from './debug';
import { insiderSource, type InsiderSource } from './insider';
import { isChampion, SKIP_TO } from './unlocks';
import { Diff, EASY_STREAK, answerHarder, offerEasier } from './difficulty';
import { Input } from './input';
import { Power } from './power';
import type { Mode } from './mode';
import { Hooks } from './hooks';
import { Feedback, FEEDBACK_KINDS, type FeedbackKind } from './feedback';
import { Stats } from './stats';
import type { PetScene } from './companion';

/** What the dragon's screen can do (main.ts wires it to companion.ts). */
export interface PetActions {
  /** Buy the meal from the purse; false if it couldn't. */
  feed(): boolean;
  /** Test mode: switch the supporter flag. */
  gold(): void;
  /** Closed, with the name typed (a hatching) or the old one. */
  done(name: string): void;
}
/** Seconds the dragon's screen holds before it can be closed: long enough to see it hatch or grow. */
const PET_HOLD = 2.5;

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
};

export interface UIHandlers {
  /** Start a new game of Classic or the March North (erasing that game's save). */
  play(game: Mode): void;
  cont(game: Mode): void;
  newGame(): void;
  resume(): void;
  pause(): void;
  retry(): void;
  endless(): void;
  toMenu(): void;
  toggleMute(): void;
  cycleSpeed(dir: number): void;
  /** Insiders only (see insider.ts): start at a later wave. */
  jump(wave: number, base: JumpBase, god: boolean): void;
  /** Champions (unlocks.ts): a new Classic game at the head of a later act. */
  skip(wave: number): void;
}

type ScreenId = 'menu' | 'pause' | 'over' | 'win' | 'fatal' | 'choose' | 'suggest' | 'feedback' | 'pet';

const lastText = new WeakMap<HTMLElement, string>();
function setText(el: HTMLElement, s: string): void {
  if (lastText.get(el) !== s) {
    lastText.set(el, s);
    el.textContent = s;
  }
}
function setWidth(el: HTMLElement, ratio: number): void {
  const v = `${(clamp(ratio, 0, 1) * 100).toFixed(1)}%`;
  if (el.style.width !== v) el.style.width = v;
}

let els: Record<string, HTMLElement> = {};
let handlers: UIHandlers | null = null;
let marker: THREE.Group | null = null;
let pointer: THREE.Group | null = null;
let lastCoins = 0;
const bannerQueue: { title: string; sub: string; cls: string; dur: number }[] = [];
let bannerT = 0;
let toastT = 0;
/** Which game's "new" button has been tapped once (tap again to erase its save). */
let confirmNew: Mode | null = null;
let petAct: PetActions | null = null;
let petScene: PetScene | null = null;
let petReady = 0;
let choosing = false;
let screen: ScreenId | null = null;
const abilityEls = new Map<AbilityId, { btn: HTMLButtonElement; cd: HTMLElement; lock: HTMLElement }>();

function showBanner(): void {
  const b = bannerQueue.shift();
  if (!b) return;
  const el = els.banner;
  setText(els.bannerTitle, b.title);
  setText(els.bannerSub, b.sub);
  el.className = 'show ' + b.cls;
  bannerT = b.dur;
}

function fmtStats(): string {
  const s = G.stats;
  return `Enemies defeated: ${s.kills.toLocaleString()} · Bosses slain: ${s.bosses} · Coins earned: ${s.earned.toLocaleString()} · Things built: ${s.built} · Hero level ${G.level} · ${Diff.def.icon} ${Diff.def.name}`;
}

function buildAbilities(): void {
  const box = els.abilities;
  box.textContent = '';
  for (const a of ABILITIES) {
    const info = ABILITY_INFO[a];
    const btn = document.createElement('button');
    btn.className = 'ability';
    btn.title = `${info.name} (${info.key}) — ${info.desc}`;
    btn.setAttribute('aria-label', `${info.name}, key ${info.key}`);
    const ico = document.createElement('span');
    ico.className = 'emoji ico';
    ico.textContent = info.icon;
    const key = document.createElement('span');
    key.className = 'key';
    key.textContent = info.key;
    const cd = document.createElement('span');
    cd.className = 'cd';
    const lock = document.createElement('span');
    lock.className = 'lock';
    btn.append(ico, cd, key, lock);
    btn.addEventListener('pointerdown', (e) => e.stopPropagation());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      Sfx.unlock();
      UI.useAbility(a);
    });
    box.appendChild(btn);
    abilityEls.set(a, { btn, cd, lock });
  }
}

function heroSheet(): void {
  const el = els.heroSheet;
  el.textContent = '';
  const add = (title: string, items: string[]) => {
    if (!items.length) return;
    const h = document.createElement('h3');
    h.textContent = title;
    const p = document.createElement('p');
    p.textContent = items.join(' · ');
    el.append(h, p);
  };
  add(`Hero level ${G.level}`, Object.entries(G.perks).map(([id, n]) => `${PERKS[id]?.icon ?? ''} ${PERKS[id]?.name ?? id}${n > 1 ? ` ×${n}` : ''}`));
  add('Relics', G.relics.map((id) => `${RELICS[id]?.icon ?? ''} ${RELICS[id]?.name ?? id}`));
  const r = G.research;
  add('Research', (Object.keys(r) as (keyof typeof r)[]).filter((k) => r[k] > 0).map((k) => (k === 'glory' ? `🌟 Glory ${r[k]}` : `${k[0].toUpperCase()}${k.slice(1)} ${r[k]}/5`)));
}

/** The dragon screen's main button: a welcome, a plain Continue, or "Not now" next to the meal. */
function petOkLabel(): void {
  const sc = petScene;
  if (!sc) return;
  const ok = $('btnPetOk');
  const hungry = !!sc.feed;
  ok.classList.toggle('primary', !hungry);
  const name = $<HTMLInputElement>('petName').value.trim() || sc.name;
  setText($('petOkText'), sc.kind === 'hatch' ? `Welcome, ${name}!` : hungry ? 'Not now' : 'Continue');
}

function renderChoices(): void {
  const offer = currentOffer();
  if (!offer) {
    UI.closeChoices();
    return;
  }
  const relic = offer[0].kind === 'relic';
  setText(els.chooseCrest, relic ? '🏺' : '⭐');
  setText(els.chooseTitle, relic ? 'A relic of power!' : `Level ${G.level}!`);
  const left = pendingChoices();
  setText(els.chooseSub, relic ? 'Choose one relic to keep forever' : `Choose a perk${left > 1 ? ` · ${left} to pick` : ''}`);
  const box = els.chooseCards;
  box.textContent = '';
  offer.forEach((c: Choice, i) => {
    const b = document.createElement('button');
    b.className = 'pick' + (relic ? ' relic' : '');
    const ico = document.createElement('div');
    ico.className = 'emoji pick-ico';
    ico.textContent = c.def.icon;
    const name = document.createElement('div');
    name.className = 'pick-name';
    name.textContent = c.def.name;
    const desc = document.createElement('div');
    desc.className = 'pick-desc';
    desc.textContent = c.def.desc;
    const meta = document.createElement('div');
    meta.className = 'pick-meta';
    meta.textContent = relic ? 'Relic' : `${c.stacks}/${c.def.max}  ·  key ${i + 1}`;
    b.append(ico, name, desc, meta);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      UI.pick(i);
    });
    box.appendChild(b);
  });
}

const JUMP_KEY = 'hearthold-jump';
const ROMAN = ['I', 'II', 'III', 'IV', 'V'];

const INSIDER_LABEL: Record<InsiderSource, string> = { dev: ' · test build', testflight: ' · TestFlight' };

/** Show or hide the insider tools to match insiderSource(). */
function refreshInsider(): void {
  const src = insiderSource();
  $('devPanel').hidden = !src;
  if (src) setText($('jumpWho'), `insiders only${INSIDER_LABEL[src]}`);
}

// ───────────────────────────── Feedback ─────────────────────────────

/** The screen the feedback box was opened from, to go back to. */
let fbFrom: ScreenId | null = null;
let fbKind: FeedbackKind | null = null;
let fbRating: number | null = null;
let fbBusy = false;
const FB_HINT: Record<FeedbackKind | 'none', string> = {
  none: 'How could it be more fun? Concrete ideas are best, but "this part is boring" helps too.',
  idea: 'What would you add or change?',
  bug: 'What happened, and what were you doing just before?',
  balance: 'What felt too hard or too easy, and around which wave?',
  other: 'Anything at all.',
};

function fbStatus(msg: string, cls = ''): void {
  const el = $('fbStatus');
  el.textContent = msg;
  el.className = `fb-status ${cls}`;
}

function refreshFeedbackForm(): void {
  const text = $<HTMLTextAreaElement>('fbText');
  for (const b of $('fbKinds').querySelectorAll<HTMLButtonElement>('button')) {
    const on = b.dataset.kind === fbKind;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  }
  $('fbStars')
    .querySelectorAll<HTMLButtonElement>('button')
    .forEach((b, i) => {
      b.classList.toggle('on', !!fbRating && i < fbRating);
      b.setAttribute('aria-checked', String(fbRating === i + 1));
    });
  text.placeholder = FB_HINT[fbKind ?? 'none'];
  const send = $<HTMLButtonElement>('fbSend');
  send.disabled = fbBusy || (!text.value.trim() && !fbRating);
  setText(send, fbBusy ? 'Sending…' : 'Send');
}

function initFeedback(): void {
  const form = $<HTMLFormElement>('fbForm');
  const text = $<HTMLTextAreaElement>('fbText');
  const kinds = $('fbKinds');
  for (const [k, label] of Object.entries(FEEDBACK_KINDS) as [FeedbackKind, string][]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.kind = k;
    b.textContent = label;
    b.setAttribute('role', 'radio');
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      Sfx.unlock();
      Sfx.play('click');
      fbKind = fbKind === k ? null : k;
      refreshFeedbackForm();
    });
    kinds.append(b);
  }
  const words = ['Hated it', 'Not much', "It's OK", 'Liked it', 'Loved it!'];
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = '★';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', `${i} of 5: ${words[i - 1]}`);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      Sfx.unlock();
      Sfx.play('click');
      fbRating = fbRating === i ? null : i;
      refreshFeedbackForm();
    });
    $('fbStars').append(b);
  }
  text.addEventListener('input', refreshFeedbackForm);
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      UI.closeFeedback();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const msg = text.value.trim();
    if ((!msg && !fbRating) || fbBusy) return;
    Sfx.unlock();
    fbBusy = true;
    fbStatus('');
    refreshFeedbackForm();
    void Feedback.send(fbKind, fbRating, msg).then((r) => {
      fbBusy = false;
      if (r === 'off') {
        fbStatus("Feedback isn't set up in this version yet.", 'bad');
        Sfx.play('deny');
      } else {
        text.value = '';
        fbKind = null;
        fbRating = null;
        setText($('fbBack'), 'Done');
        if (r === 'sent') fbStatus('Thank you! Your message is on its way.', 'good');
        else fbStatus("No connection right now. It's saved and goes the next time the game is online.", 'warn');
        Sfx.play('unlock');
      }
      refreshFeedbackForm();
    });
  });
  $('fbBack').addEventListener('click', (e) => {
    e.stopPropagation();
    Sfx.play('click');
    UI.closeFeedback();
  });
  for (const b of document.querySelectorAll<HTMLElement>('[data-feedback]')) {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      Sfx.unlock();
      Sfx.play('click');
      UI.openFeedback();
    });
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
  }
}

/** Which act button has been tapped once (tap again to replace the Classic save). */
let confirmSkip: number | null = null;
const skipBtns: { b: HTMLButtonElement; w: number; label: string }[] = [];

/** "Start further on": a champion's new game at the head of Act II to V (unlocks.ts). */
function initSkip(skip: UIHandlers['skip']): void {
  const box = $('skipActs');
  for (const w of SKIP_TO) {
    // Classic's acts (the menu may be on the March North's page, whose acts follow its lands).
    const act = Math.min(ACTS.length, Math.ceil(w / 20));
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn skip-act';
    const label = `Act ${ROMAN[act - 1]} · wave ${w}`;
    b.innerHTML = `<b></b><small></small>`;
    b.querySelector('b')!.textContent = label;
    b.querySelector('small')!.textContent = ACTS[act - 1].name;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      Sfx.unlock();
      Sfx.play('click');
      if (Save.read('classic') && confirmSkip !== w) {
        UI.refreshMenu();
        confirmSkip = w;
        b.querySelector('b')!.textContent = 'Tap again to replace your save';
        b.classList.add('warn');
        return;
      }
      skip(w);
    });
    box.appendChild(b);
    skipBtns.push({ b, w, label });
  }
}

/** The "skip ahead" panel on the main menu (insiders only: see insider.ts). */
function initJumpPanel(jump: UIHandlers['jump']): void {
  const input = $<HTMLInputElement>('jumpWave');
  const base = $<HTMLSelectElement>('jumpBase');
  const god = $<HTMLInputElement>('jumpGod');
  const btn = $('btnJump');
  const info = $('jumpInfo');
  const chips = $('jumpChips');
  /** A tester's real save is one tap away from being replaced, so ask first, like Play does. */
  let confirmErase = false;
  try {
    const d = JSON.parse(localStorage.getItem(JUMP_KEY) ?? '{}') as { wave?: number; base?: JumpBase; god?: boolean };
    if (d.wave) input.value = String(d.wave);
    if (d.base) base.value = d.base;
    god.checked = !!d.god;
  } catch {
    /* ignore */
  }
  const wave = (): number => clamp(Math.round(Number(input.value) || 2), 2, 150);
  const marks: [string, number][] = [['Act II', 21], ['Act III', 41], ['Act IV', 61], ['Act V', 81]];
  for (let w = 10; w <= 100; w += 10) marks.push([`👑 ${w}`, w]);
  const chipEls: { b: HTMLButtonElement; w: number }[] = [];
  const refresh = (): void => {
    const w = wave();
    confirmErase = false;
    btn.classList.remove('warn');
    setText(btn, `Start at wave ${w}`);
    const act = actOf(w);
    const extra = w % 10 === 0 ? ` · boss: ${bossName(w)}` : isBossWave(w) ? ' · champions' : '';
    setText(info, `${w > CFG.totalWaves ? 'Endless' : `Act ${ROMAN[act - 1]} · ${ACTS[act - 1].name}`}${extra}`);
    for (const c of chipEls) c.b.classList.toggle('on', c.w === w);
  };
  for (const [label, w] of marks) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = w % 10 === 0 ? `Wave ${w}: ${bossName(w)}` : `Wave ${w}: start of Act ${ROMAN[actOf(w) - 1]}`;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      input.value = String(w);
      refresh();
    });
    chips.appendChild(b);
    chipEls.push({ b, w });
  }
  const go = (): void => {
    const w = wave();
    Sfx.unlock();
    if (Save.read() && !confirmErase) {
      confirmErase = true;
      Sfx.play('click');
      setText(btn, 'Tap again to replace your save');
      btn.classList.add('warn');
      return;
    }
    try {
      localStorage.setItem(JUMP_KEY, JSON.stringify({ wave: w, base: base.value, god: god.checked }));
    } catch {
      /* ignore */
    }
    Sfx.play('click');
    jump(w, base.value as JumpBase, god.checked);
  };
  input.addEventListener('input', refresh);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') go();
  });
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    go();
  });
  base.addEventListener('change', refresh);
  god.addEventListener('change', refresh);
  refresh();
  refreshInsider();
}

/** The sound menu's own wiring: the mute toggle, and closing it on a tap elsewhere or a resize. */
function initSoundMenu(h: UIHandlers): void {
  const pop = $('soundPop');
  const btn = $('muteBtn');
  $('sndMute').addEventListener('click', (e) => {
    e.stopPropagation();
    Sfx.unlock();
    h.toggleMute();
    if (!Sfx.isMuted()) Sfx.play('click');
  });
  pop.addEventListener('pointerdown', (e) => e.stopPropagation());
  // A tap outside closes the menu. On the game itself the tap stops there, so closing the menu doesn't walk the hero.
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (pop.hidden) return;
      const t = e.target as Node | null;
      if (t && (pop.contains(t) || btn.contains(t))) return;
      UI.closeSoundMenu();
      if (t instanceof HTMLCanvasElement) e.stopPropagation();
    },
    true,
  );
  window.addEventListener('resize', () => UI.closeSoundMenu());
}

/** One colour per difficulty, green to red: the picker's icon frame, name, meter and slider thumb. */
const DIFF_COLORS = ['#6fd35a', '#b8d94a', '#ffcf3f', '#ff8a3d', '#ef4a5e'];

/** Fill every `[data-diff]` box (main menu, pause menu) with the difficulty picker: icon, name, meter, slider, blurb. */
function initDiffPickers(): void {
  for (const box of document.querySelectorAll<HTMLElement>('[data-diff]')) {
    const head = document.createElement('div');
    head.className = 'diff-head';
    const ico = document.createElement('span');
    ico.className = 'diff-ico';
    ico.setAttribute('aria-hidden', 'true');
    const txt = document.createElement('span');
    txt.className = 'diff-text';
    const label = document.createElement('span');
    label.className = 'diff-label';
    label.textContent = 'Difficulty';
    const name = document.createElement('b');
    name.className = 'diff-name';
    txt.append(label, name);
    const meter = document.createElement('span');
    meter.className = 'diff-meter';
    meter.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < DIFFS.length; i++) meter.appendChild(document.createElement('i'));
    head.append(ico, txt, meter);

    const range = document.createElement('input');
    range.type = 'range';
    range.className = 'diff-range';
    range.min = '1';
    range.max = String(DIFFS.length);
    range.step = '1';
    range.setAttribute('aria-label', 'Difficulty');
    range.addEventListener('input', () => pickDiff(Number(range.value)));

    // The icons under the slider are buttons too: easier to hit than a slider stop on a phone.
    const ticks = document.createElement('div');
    ticks.className = 'diff-ticks';
    DIFFS.forEach((d, i) => {
      const t = document.createElement('button');
      t.type = 'button';
      t.className = 'diff-tick';
      t.textContent = d.icon;
      t.title = d.name;
      t.setAttribute('aria-label', d.name);
      t.addEventListener('click', (e) => {
        e.stopPropagation();
        pickDiff(i + 1);
      });
      ticks.appendChild(t);
    });
    const blurb = document.createElement('p');
    blurb.className = 'diff-blurb';
    box.replaceChildren(head, range, ticks, blurb);
    if (box.classList.contains('in-game')) {
      const note = document.createElement('p');
      note.className = 'diff-note';
      note.textContent = 'Changes count right away, for new enemies and every coin from here on.';
      box.appendChild(note);
    }
  }
  UI.refreshDiff();
}

function pickDiff(n: number): void {
  Sfx.unlock();
  if (n === Diff.level) return;
  Diff.set(n);
  Sfx.play('click');
}

export const UI = {
  init(h: UIHandlers): void {
    handlers = h;
    const ids = [
      'hud', 'coinPill', 'coinVal', 'carryPill', 'carryVal', 'hpPill', 'hpBar', 'lvlPill', 'lvlVal', 'xpBar', 'lvlNew', 'objective', 'objText', 'buffs',
      'waveCard', 'waveAct', 'waveTitle', 'waveSub', 'waveMod', 'waveBar', 'callBtn', 'keepCard', 'keepBar', 'bossCard', 'bossName', 'bossBar', 'bossShield',
      'speedBtn', 'pauseBtn', 'muteBtn', 'abilities', 'banner', 'bannerTitle', 'bannerSub', 'toast', 'btnContinue', 'btnPlay', 'btnMarch', 'btnMarchContinue', 'btnHow', 'how', 'btnResume',
      'btnRestart', 'btnMenu', 'soundPop', 'sndMute', 'heroSheet', 'overTitle', 'overStats', 'btnRetry', 'btnNew2', 'winStats', 'btnEndless', 'btnNew3', 'fatalMsg',
      'chooseCrest', 'chooseTitle', 'chooseSub', 'chooseCards', 'btnLater', 'vignette', 'campList',
      'overEase', 'btnEasier', 'suggestSub', 'suggestIco', 'suggestName', 'suggestBlurb', 'btnHarder', 'btnStay', 'btnSaver', 'btnStats', 'statsRow', 'skipBox', 'btnPetOk', 'btnPetFeed', 'btnPetGold',
    ];
    els = {};
    for (const id of ids) els[id] = $(id);

    const click = (id: string, fn: () => void) =>
      els[id].addEventListener('click', (e) => {
        e.stopPropagation();
        Sfx.unlock();
        Sfx.play('click');
        fn();
      });
    const newGame = (game: Mode, btn: HTMLElement) => {
      if (Save.read(game) && confirmNew !== game) {
        UI.refreshMenu();
        confirmNew = game;
        setText(btn, 'Tap again to erase your save');
        btn.classList.add('warn');
        return;
      }
      h.play(game);
    };
    click('btnPlay', () => newGame('classic', els.btnPlay));
    click('btnMarch', () => newGame('march', els.btnMarch));
    click('btnContinue', () => h.cont('classic'));
    click('btnMarchContinue', () => h.cont('march'));
    click('btnHow', () => els.how.toggleAttribute('hidden'));
    click('btnResume', h.resume);
    click('btnRestart', h.retry);
    click('btnMenu', h.toMenu);
    click('btnSaver', () => {
      Power.setSaver(!Power.saver);
      UI.refreshSaver();
    });
    click('btnStats', () => {
      Stats.setOn(!Stats.on);
      UI.refreshSaver();
    });
    // Volume sliders (sound menu and pause screen). Moving one while muted turns the sound back on; effects play a
    // sample of the new level.
    for (const input of document.querySelectorAll<HTMLInputElement>('input[data-vol]')) {
      const kind = input.dataset.vol as 'music' | 'sfx';
      input.addEventListener('input', () => {
        // Read the level first: unmuting refreshes every slider, and Safari doesn't focus a slider you drag, so the
        // refresh would put this one back where it was.
        const v = Number(input.value) / 100;
        Sfx.unlock();
        if (Sfx.isMuted()) h.toggleMute();
        Sfx.setVolume(kind, v);
        UI.refreshSound();
      });
      input.addEventListener('change', () => {
        if (kind === 'sfx') Sfx.play('coin');
      });
    }
    initSoundMenu(h);
    click('btnRetry', h.retry);
    click('btnEasier', () => {
      Diff.set(Diff.level - 1);
      h.retry();
    });
    click('btnHarder', () => UI.answerSuggest(true));
    click('btnStay', () => UI.answerSuggest(false));
    click('btnNew2', h.newGame);
    click('btnEndless', h.endless);
    click('btnNew3', h.newGame);
    click('pauseBtn', h.pause);
    click('muteBtn', () => UI.toggleSoundMenu());
    click('speedBtn', () => h.cycleSpeed(1));
    click('callBtn', () => Waves.callEarly());
    click('lvlPill', () => UI.openChoices());
    click('btnLater', () => UI.closeChoices());
    click('btnPetOk', () => UI.closePet());
    click('btnPetFeed', () => {
      if (!petAct?.feed()) return;
      $('btnPetFeed').hidden = true;
      if (petScene) petScene.feed = null;
      petOkLabel();
    });
    click('btnPetGold', () => {
      petAct?.gold();
      UI.closePet();
    });
    $('petName').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') UI.closePet();
    });
    $('petName').addEventListener('input', petOkLabel);
    for (const id of ['lvlPill', 'speedBtn', 'pauseBtn', 'muteBtn', 'callBtn']) els[id].addEventListener('pointerdown', (e) => e.stopPropagation());

    buildAbilities();
    marker = makeMarker();
    marker.visible = false;
    pointer = makePointer();
    pointer.visible = false;
    scene.add(marker, pointer);

    on('unlock', (s) => {
      UI.toast(`New: ${nameOf(s as Slot)}`);
      Sfx.play('unlock');
    });
    on('waveStart', (w) => {
      const n = w as number;
      const m = MODS[G.mod];
      let sub = n % 10 === 0 ? `${bossName(n)} leads the attack!` : isBossWave(n) ? 'Champions lead the attack!' : 'Enemies incoming from the north!';
      if (m) sub = `${m.icon} ${m.name} — ${m.desc}`;
      UI.banner(`Wave ${n}`, sub, m?.name === 'Blood Moon' ? 'red blood' : 'red');
    });
    on('waveClear', (info) => {
      const i = info as WaveClearInfo;
      UI.banner(`Wave ${i.wave} cleared!`, `+${i.bonus} coins · repairs done`, 'gold');
    });
    on('actStart', (a) => {
      const act = ACTS[(a as number) - 1];
      UI.banner(`Act ${['I', 'II', 'III', 'IV', 'V'][(a as number) - 1]}: ${act.name}`, act.sub, 'act', 4.2);
      Sfx.play('act');
    });
    on('happening', (arg) => {
      if (arg && typeof arg === 'object') {
        const hp = arg as HappeningInfo;
        UI.banner(hp.title, hp.sub, 'gold', 2.6);
      }
    });
    on('levelUp', () => {
      if (G.autotest) return;
      Sfx.play('levelup');
      UI.toast(`Level ${G.level}! Press L or tap ⭐ to pick a perk`);
      els.lvlPill.classList.remove('bump');
      void els.lvlPill.offsetWidth;
      els.lvlPill.classList.add('bump');
    });
    on('bossKilled', () => {
      if (!G.autotest) UI.toast('A relic fell from the boss — claim it after the wave!');
    });
    on('structureLost', () => UI.toast('A defense fell — rebuild it at half price'));
    on('difficulty', () => {
      UI.refreshDiff();
      if (screen === null && (G.phase === 'build' || G.phase === 'wave')) UI.toast(`${Diff.def.icon} ${Diff.def.name} difficulty from now on`);
    });
    UI.refreshSound();
    UI.refreshSaver();
    UI.refreshMenu();
    initDiffPickers();
    initJumpPanel(h.jump);
    initSkip(h.skip);
    initFeedback();
  },

  refreshMenu(): void {
    confirmNew = null;
    const d = Save.read('classic');
    els.btnContinue.hidden = !d;
    if (d) setText(els.btnContinue, `Continue — Wave ${d.wavesCleared + 1} · Lv ${d.level}`);
    setText(els.btnPlay, d ? 'New game' : 'Play');
    els.btnPlay.classList.remove('warn');
    const m = Save.read('march');
    els.btnMarchContinue.hidden = !m;
    if (m) setText(els.btnMarchContinue, `Continue the March — Wave ${m.wavesCleared + 1} · Lv ${m.level}`);
    setText(els.btnMarch, m ? 'New March' : 'Begin the March');
    els.btnMarch.classList.remove('warn');
    // Champions only: start a new siege further on.
    confirmSkip = null;
    els.skipBox.hidden = !isChampion();
    for (const s of skipBtns) {
      s.b.querySelector('b')!.textContent = s.label;
      s.b.classList.remove('warn');
    }
  },

  /** The pause menu's switches: battery saver and play stats. */
  refreshSaver(): void {
    const on = Power.saver;
    setText(els.btnSaver, on ? 'On' : 'Off');
    els.btnSaver.setAttribute('aria-pressed', String(on));
    els.btnSaver.classList.toggle('on', on);
    // The stats switch shows once there's a project to send to (or in test mode, to see it).
    els.statsRow.hidden = !Stats.ready && !G.debug;
    const st = Stats.on;
    setText(els.btnStats, st ? 'On' : 'Off');
    els.btnStats.setAttribute('aria-pressed', String(st));
    els.btnStats.classList.toggle('on', st);
  },

  refreshSound(): void {
    const m = Sfx.isMuted();
    setText(els.muteBtn, m ? '🔇' : '🔊');
    setText(els.sndMute, m ? '🔊 Unmute' : '🔇 Mute');
    els.sndMute.setAttribute('aria-pressed', String(m));
    els.sndMute.classList.toggle('on', m);
    for (const input of document.querySelectorAll<HTMLInputElement>('input[data-vol]')) {
      const pct = Math.round(Sfx.volume(input.dataset.vol as 'music' | 'sfx') * 100);
      if (document.activeElement !== input) input.value = String(pct);
      input.style.setProperty('--fill', `${pct}%`);
    }
    for (const b of document.querySelectorAll<HTMLElement>('[data-vol-val]')) {
      setText(b, `${Math.round(Sfx.volume(b.dataset.volVal as 'music' | 'sfx') * 100)}%`);
    }
    for (const n of document.querySelectorAll<HTMLElement>('.vol-note')) n.hidden = !m;
  },

  /** True while the sound menu under the speaker button is open. */
  get soundOpen(): boolean {
    return !els.soundPop.hidden;
  },

  /** The speaker button: open or close the sound menu (mute, music and effects volume). The game keeps running. */
  toggleSoundMenu(): void {
    if (UI.soundOpen) {
      UI.closeSoundMenu();
      return;
    }
    const r = els.muteBtn.getBoundingClientRect();
    const pop = els.soundPop;
    pop.style.top = `${Math.round(r.bottom + 10)}px`;
    pop.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
    pop.style.setProperty('--caret', `${Math.round(r.width / 2)}px`);
    pop.hidden = false;
    els.muteBtn.setAttribute('aria-expanded', 'true');
    UI.refreshSound();
  },

  closeSoundMenu(): void {
    if (els.soundPop.hidden) return;
    els.soundPop.hidden = true;
    els.muteBtn.setAttribute('aria-expanded', 'false');
  },

  /** Bring every difficulty picker in line with the setting. */
  refreshDiff(): void {
    const lv = Diff.level;
    const d = Diff.def;
    for (const box of document.querySelectorAll<HTMLElement>('[data-diff]')) {
      box.style.setProperty('--diff', DIFF_COLORS[lv - 1]);
      const ico = box.querySelector<HTMLElement>('.diff-ico');
      if (ico && ico.textContent !== d.icon) {
        ico.textContent = d.icon;
        ico.classList.remove('bump');
        void ico.offsetWidth;
        ico.classList.add('bump');
      }
      const name = box.querySelector<HTMLElement>('.diff-name');
      if (name) setText(name, d.name);
      box.querySelectorAll('.diff-meter i').forEach((el, i) => el.classList.toggle('on', i < lv));
      const range = box.querySelector<HTMLInputElement>('.diff-range');
      if (range) {
        range.value = String(lv);
        range.setAttribute('aria-valuetext', `${d.name}, ${lv} of ${Diff.max}`);
      }
      box.querySelectorAll<HTMLElement>('.diff-tick').forEach((t, i) => {
        t.classList.toggle('on', i + 1 === lv);
        t.setAttribute('aria-pressed', String(i + 1 === lv));
      });
      const blurb = box.querySelector<HTMLElement>('.diff-blurb');
      if (blurb) setText(blurb, d.blurb);
    }
  },

  /** The dragon hatched or grew (after a boss): a sheet at the bottom with what happened, the meal, and Continue after a beat. Pauses the game. */
  openPet(sc: PetScene, act: PetActions): void {
    if (choosing || screen !== null) return;
    petAct = act;
    petScene = sc;
    setText($('petCrest'), sc.crest);
    setText($('petTitle'), sc.title);
    setText($('petSub'), sc.sub);
    const nameRow = $('petNameRow');
    nameRow.hidden = sc.kind !== 'hatch';
    $<HTMLInputElement>('petName').value = sc.name;
    const meter = $('petMeter');
    meter.hidden = !sc.meter;
    if (sc.meter) {
      setText($('petMeterText'), `Fed ${sc.meter.fed} of the last ${sc.meter.of} waves`);
      setText($('petBowls'), '🍖'.repeat(sc.meter.fed) + '🦴'.repeat(Math.max(0, sc.meter.of - sc.meter.fed)));
    }
    const ul = $('petLines');
    ul.textContent = '';
    for (const line of sc.lines) {
      const li = document.createElement('li');
      li.textContent = line;
      ul.appendChild(li);
    }
    const feed = $<HTMLButtonElement>('btnPetFeed');
    feed.hidden = !sc.feed;
    feed.disabled = !sc.canFeed;
    if (sc.feed) setText(feed, sc.canFeed ? sc.feed : `${sc.feed} (not enough coins)`);
    const gold = $('btnPetGold');
    gold.hidden = !G.debug;
    setText(gold, sc.supporter ? '🌟 Supporter: on (test) · tap to undo' : '🌟 Support the keep (test)');
    petOkLabel();
    // Continue waits a moment: the dragon hatches (or grows) first.
    const ok = $<HTMLButtonElement>('btnPetOk');
    ok.disabled = true;
    petReady = performance.now() + PET_HOLD * 1000;
    const wait = $('petWait');
    wait.style.transition = 'none';
    wait.style.width = '0';
    void wait.offsetWidth;
    wait.style.transition = `width ${PET_HOLD}s linear`;
    wait.style.width = '100%';
    window.setTimeout(() => {
      if (screen !== 'pet') return;
      ok.disabled = false;
      wait.style.transition = 'none';
      wait.style.width = '0';
    }, PET_HOLD * 1000);
    G.paused = true;
    Input.reset();
    UI.showScreen('pet');
  },

  /** Close the dragon's screen (Continue, Enter, Escape or Back), once it may close. */
  closePet(): void {
    if (screen !== 'pet' || performance.now() < petReady) return;
    const name = $<HTMLInputElement>('petName').value;
    const act = petAct;
    petAct = null;
    petScene = null;
    act?.done(name);
    handlers?.resume();
  },

  /** The player has been cruising: offer the next harder difficulty. Pauses the game while open. */
  openSuggest(): void {
    if (choosing || screen !== null || G.paused || G.phase !== 'build' || Diff.level >= Diff.max) return;
    const next = Diff.of(Diff.level + 1);
    setText(els.suggestSub, `${EASY_STREAK} waves in a row without a scratch! Ready for a tougher siege?`);
    setText(els.suggestIco, next.icon);
    setText(els.suggestName, next.name);
    setText(els.suggestBlurb, next.blurb);
    els.suggestIco.parentElement?.style.setProperty('--diff', DIFF_COLORS[Diff.level]);
    setText(els.btnHarder, `${next.icon} Make it harder: ${next.name}`);
    setText(els.btnStay, `No thanks, stay on ${Diff.def.name}`);
    G.paused = true;
    Input.reset();
    UI.showScreen('suggest');
    Sfx.play('unlock');
  },

  /** Yes (harder) or no to the offer. A no is kept for the rest of this game. */
  answerSuggest(harder: boolean): void {
    if (screen !== 'suggest') return;
    handlers?.resume();
    answerHarder(harder);
  },

  refreshSpeed(): void {
    setText(els.speedBtn, `${G.speed}×`);
    els.speedBtn.classList.toggle('fast', G.speed > 1);
  },

  showScreen(id: ScreenId | null): void {
    screen = id;
    if (id) UI.closeSoundMenu();
    if (id === 'pause') {
      heroSheet();
      UI.refreshSaver();
    }
    for (const s of document.querySelectorAll<HTMLElement>('.screen')) s.hidden = s.id !== id;
    for (const b of document.querySelectorAll<HTMLElement>('[data-feedback]')) b.hidden = !Feedback.offered;
  },

  /** The feedback box, over whatever screen is up (it goes back there when closed). A draft is kept. */
  openFeedback(): void {
    if (screen === 'feedback') return;
    fbFrom = screen;
    fbStatus('');
    $('fbRateBox').hidden = !Feedback.asksRating;
    setText($('fbBack'), 'Back');
    refreshFeedbackForm();
    UI.showScreen('feedback');
    // Not on a phone: the keyboard would cover the choices.
    if (!matchMedia('(pointer: coarse)').matches) $('fbText').focus();
  },

  closeFeedback(): void {
    if (screen !== 'feedback') return;
    $('fbText').blur();
    UI.showScreen(fbFrom ?? 'menu');
  },

  get screen(): ScreenId | null {
    return screen;
  },

  enterGame(): void {
    UI.showScreen(null);
    els.hud.hidden = false;
    lastCoins = G.coins;
    UI.refreshSpeed();
  },

  showOver(): void {
    setText(els.overTitle, `The keep fell on wave ${G.wave}`);
    setText(els.overStats, fmtStats());
    setText(els.btnRetry, `Retry wave ${G.wavesCleared + 1}`);
    // Lost a few times: offer the next easier difficulty (it retries the wave right away).
    const easier = offerEasier();
    els.overEase.hidden = !easier;
    if (easier) {
      const d = Diff.of(Diff.level - 1);
      setText(els.btnEasier, `${d.icon} Retry on ${d.name}`);
    }
    UI.showScreen('over');
  },

  showWin(): void {
    setText(els.winStats, fmtStats());
    UI.showScreen('win');
  },

  fatal(msg: string): void {
    const el = document.getElementById('fatalMsg');
    if (el) el.textContent = msg;
    for (const s of document.querySelectorAll<HTMLElement>('.screen')) s.hidden = s.id !== 'fatal';
  },

  clearBanners(): void {
    bannerQueue.length = 0;
    bannerT = 0;
    els.banner.className = '';
  },

  banner(title: string, sub: string, cls = '', dur = 2.6): void {
    if (G.autotest) return;
    bannerQueue.push({ title, sub, cls, dur });
    if (bannerT <= 0) showBanner();
  },

  toast(msg: string): void {
    if (G.autotest) return;
    setText(els.toast, msg);
    els.toast.classList.add('show');
    toastT = 2.6;
  },

  /** Perk / relic picker. Pauses the game while open. */
  openChoices(): void {
    if (choosing || !pendingChoices() || (G.phase !== 'build' && G.phase !== 'wave')) return;
    if (G.paused && screen !== null) return;
    choosing = true;
    G.paused = true;
    renderChoices();
    UI.showScreen('choose');
  },

  closeChoices(): void {
    if (!choosing) return;
    choosing = false;
    handlers?.resume();
  },

  get choosing(): boolean {
    return choosing;
  },

  pick(i: number): void {
    if (!choosing) return;
    const offer = currentOffer();
    const c = offer?.[i];
    if (!c) return;
    takeChoice(c);
    Sfx.play(c.kind === 'relic' ? 'relic' : 'levelup');
    if (pendingChoices() > 0) renderChoices();
    else UI.closeChoices();
  },

  useAbility(a: AbilityId): void {
    if (G.paused) return;
    const why = blocked(a);
    if (why) {
      if (unlocked(a) && why !== '…') UI.toast(`${ABILITY_INFO[a].name}: ${why}`);
      else if (!unlocked(a)) UI.toast(`${ABILITY_INFO[a].name} unlocks at hero level ${CFG.ability[a].level}`);
      Sfx.play('deny');
      return;
    }
    cast(a);
  },

  update(dt: number, obj: Objective | null): void {
    if (bannerT > 0) {
      bannerT -= dt;
      if (bannerT <= 0) {
        els.banner.className = '';
        if (bannerQueue.length) window.setTimeout(showBanner, 250);
      }
    }
    if (toastT > 0) {
      toastT -= dt;
      if (toastT <= 0) els.toast.classList.remove('show');
    }
    if (G.phase === 'menu') return;

    const coins = Math.floor(G.coins);
    if (coins > lastCoins) {
      els.coinPill.classList.remove('bump');
      void els.coinPill.offsetWidth;
      els.coinPill.classList.add('bump');
    }
    lastCoins = coins;
    setText(els.coinVal, coins.toLocaleString());

    const cap = capacity();
    setText(els.carryVal, `${hero.stack.length}/${cap}`);
    els.carryPill.classList.toggle('full', hero.stack.length >= cap);
    setWidth(els.hpBar, hero.alive ? hero.hp / maxHp() : 0);
    setText(els.lvlVal, String(G.level));
    setWidth(els.xpBar, xpRatio());
    const pend = pendingChoices();
    els.lvlNew.hidden = pend === 0;
    els.lvlPill.classList.toggle('ready', pend > 0);

    const next = G.wavesCleared + 1;
    const w = G.phase === 'wave' ? G.wave : next;
    // The March North's acts are whose land you're in, not a number in a row.
    setText(els.waveAct, Hooks.act ? ACTS[actOf(w) - 1].name : `Act ${['I', 'II', 'III', 'IV', 'V'][actOf(w) - 1]} · ${ACTS[actOf(w) - 1].name}`);
    if (G.phase === 'build') {
      setText(els.waveTitle, G.endless ? `Wave ${next}` : `Wave ${next} of ${CFG.totalWaves}`);
      const running = Waves.timerRunning();
      setText(els.waveSub, running ? `Enemies arrive in ${fmtTime(G.buildTimer)}` : 'Raiders are gathering…');
      setWidth(els.waveBar, running ? 1 - G.buildTimer / G.buildTotal : 0);
      els.callBtn.hidden = !running;
      if (running) setText(els.callBtn, `Call now +${Waves.earlyBonus()}`);
      const pv = Waves.preview(next);
      els.waveMod.hidden = !pv;
      if (pv) setText(els.waveMod, `Next: ${pv}`);
    } else if (G.phase === 'wave') {
      setText(els.waveTitle, G.endless ? `Wave ${G.wave}` : `Wave ${G.wave} of ${CFG.totalWaves}`);
      const rem = Waves.remaining();
      setText(els.waveSub, `${rem} enem${rem === 1 ? 'y' : 'ies'} left`);
      setWidth(els.waveBar, 1 - rem / Math.max(1, G.waveTotal));
      els.callBtn.hidden = true;
      const m = MODS[G.mod];
      els.waveMod.hidden = !m;
      if (m) setText(els.waveMod, `${m.icon} ${m.name}`);
    }
    els.waveCard.classList.toggle('fighting', G.phase === 'wave');

    // The keep's health, or the forward hall's in the March North (what the enemy is marching on).
    const st = seat();
    const kr = st.hp / st.maxHp;
    setWidth(els.keepBar, kr);
    els.keepCard.classList.toggle('danger', kr < 0.35);

    const b = Units.boss();
    els.bossCard.hidden = !b;
    if (b) {
      setText(els.bossName, b.wardHits > 0 ? `🔮${b.wardHits} ${b.title}` : b.vulnT > 0 ? `💥 ${b.title}` : b.title);
      els.bossCard.classList.toggle('warded', b.wardHits > 0);
      setWidth(els.bossBar, b.hp / b.maxHp);
      setWidth(els.bossShield, b.shieldHp / b.shieldMax);
    }

    // Buff chips
    const buffs: string[] = [];
    if (G.buffs.warcry > 0) buffs.push(`📣 War Cry ${Math.ceil(G.buffs.warcry)}s`);
    if (G.buffs.fury > 0) buffs.push('🧪 Fury');
    if (G.happening === 'rush') buffs.push('✨ Gold Rush');
    if (G.speed > 1) buffs.push(`⏩ ${G.speed}× speed`);
    setText(els.buffs, buffs.join('   '));
    els.buffs.hidden = !buffs.length;
    // Enemy camps out on the field and what they're doing to you.
    let cl = '';
    for (const c of camps) if (c.alive) cl += `${cl ? '\n' : ''}${c.def.icon} ${c.def.name}: ${c.up ? c.def.desc : 'going up…'}`;
    setText(els.campList, cl);
    els.campList.hidden = !cl;

    for (const a of ABILITIES) {
      const e = abilityEls.get(a);
      if (!e) continue;
      const un = unlocked(a);
      e.btn.classList.toggle('locked', !un);
      const cd = cooldown(a);
      const ratio = un && cd > 0 ? cd / maxCd(a) : 0;
      e.cd.style.setProperty('--p', `${(ratio * 360).toFixed(0)}deg`);
      setText(e.lock, !un ? `Lv ${CFG.ability[a].level}` : cd > 0 ? String(Math.ceil(cd)) : '');
      e.btn.classList.toggle('ready', un && cd <= 0 && G.phase === 'wave' && !blocked(a));
    }

    // Red edges: the keep is failing, enemies are inside the walls, or the hero just took a beating.
    const keepLow = G.phase === 'wave' && kr < 0.35 ? 0.5 + Math.sin(G.time * 6) * 0.15 : 0;
    const inside = G.phase === 'wave' && Danger.inside > 0 ? Math.min(0.42, 0.14 + Danger.inside * 0.05) * (0.8 + 0.2 * Math.sin(G.time * 5)) : 0;
    const danger = Math.max(keepLow, inside, heroHurt * 0.75);
    els.vignette.style.opacity = String(Math.max(Env.night * 0.55, danger).toFixed(2));
    els.vignette.classList.toggle('danger', danger > 0);

    const objText = hero.alive ? obj?.text ?? '' : `You fell! Back in ${Math.ceil(respawnIn())}…`;
    setText(els.objText, objText);
    els.objective.hidden = !objText;

    if (marker && pointer) {
      const t = hero.alive ? obj?.target : null;
      if (t) {
        marker.visible = true;
        marker.position.set(t.x, 3.4 + Math.sin(G.time * 4) * 0.3, t.z);
        marker.rotation.y += dt * 2;
        const dx = t.x - hero.x;
        const dz = t.z - hero.z;
        const d = Math.hypot(dx, dz);
        pointer.visible = d > 5;
        if (pointer.visible) {
          pointer.position.set(hero.x + (dx / d) * 1.6, 0, hero.z + (dz / d) * 1.6);
          pointer.rotation.y = Math.atan2(-dz, dx);
        }
      } else {
        marker.visible = false;
        pointer.visible = false;
      }
    }
  },
};
