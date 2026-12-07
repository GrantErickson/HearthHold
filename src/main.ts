import '@fontsource/lilita-one';
import './style.css';
import * as THREE from 'three';
import { scene, camera, engine } from './engine';
import { G, actOf } from './state';
import { CFG } from './config';
import { World } from './world';
import { Env } from './env';
import * as St from './structures';
import { initSlots, reservedRects, makeStaticPad, updatePads, refreshPads, redrawPadText, slots } from './pads';
import { heroInit, heroUpdate, hero, maxHp } from './hero';
import { Units, enemies, soldiers, Sally } from './units';
import { Proj } from './projectiles';
import { Waves } from './waves';
import { updateFX, updateTexts, burst, clearTexts, renderFX, warmFX, fxSampleMaterials, boom, erupt, shatter, warnCircle } from './fx';
import { Mat, ensureEmit } from './models';
import { UI } from './ui';
import { Save } from './save';
import { updateTutorial, type Objective } from './tutorial';
import { Input } from './input';
import { Sfx } from './audio';
import { Music, renderScore } from './music';
import { on, emit } from './events';
import { updateAbilities, resetAbilities, type AbilityId } from './abilities';
import { initHappenings, updateHappenings } from './happenings';
import { Post } from './post';
import { updateAllies, alliesInfo } from './allies';
import { updateThreats, renderThreats, Danger, tunnels } from './threats';
import { updateCamps, camps, Camp } from './camps';
import { cast } from './abilities';
import { pendingChoices } from './progress';
import { initNative, setAwake } from './native';
import { Power } from './power';
import { initDebugKeys, runAutotest, runPreset, jumpTo, refreshDevBar, JUMP_BASES, type JumpBase } from './debug';
import { isInsider } from './insider';
import { Stats } from './stats';
import { SKIP_TO } from './unlocks';
import { Diff, watchWave, noteLoss, offerHarder } from './difficulty';
import { Hooks } from './hooks';
import { Feedback } from './feedback';
import { L } from './layout';
import { MODE, setNextMode, type Mode } from './mode';
import { petSlots, initPet, updatePet, sceneWaiting, takeScene, sceneStart, sceneTick, sceneEnd, feedFromPurse, renamePet, setSupporterTest, Pet } from './companion';
import { Support } from './support';
// The March North plugs itself in through hooks.ts when it's the mode being played.
import { March } from './march/march';

const BOOT_KEY = 'hearthold-boot';
/** Set for the rest of the tab session once "skip ahead" is used, so retries and Continue keep the test keys. */
const TEST_KEY = 'hearthold-test';
const SPEED_KEY = 'hearthold-speed';
const MAX_STEP = 1 / 30;
let objective: Objective | null = null;
const focus = new THREE.Vector3(0, 0, 2.5);
let last = performance.now();
let zoomWant = 1;
let zoom = 1;
/** Phones and tablets sit a little closer, so the hero isn't tiny on a small screen. */
let closeUp = 1;
let autoPickT = -1;
/** Seconds (of unpaused play) until the "too easy?" offer opens; -1 = none pending. */
let suggestT = -1;
/** Seconds (of unpaused play) until the dragon's hatching or growth is shown, after a boss; and which it is. */
let petT = -1;
let petKind: 'hatch' | 'grow' = 'grow';
let shakeTime = 0;
/** Seconds the game has been paused (the picture is still). */
let stillT = 0;
/** Draw the next frame even if the picture is still (the canvas was resized). */
let redraw = true;
/** A phone or tablet (coarse pointer). */
let touch = false;
const reducedMotion = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Advance the simulation by one tick. */
function step(dt: number): void {
  G.time += dt;
  heroUpdate(dt);
  World.update(dt, G.time);
  St.updateStructures(dt);
  Units.update(dt);
  updateCamps(dt);
  updateAllies(dt);
  updatePet(dt);
  Proj.update(dt);
  updatePads(dt);
  Waves.update(dt);
  watchWave();
  updateThreats(dt);
  updateAbilities(dt);
  updateHappenings(dt);
  Hooks.update?.(dt);
  updateFX(dt);
  objective = updateTutorial();
}

function updateCamera(dt: number): void {
  const aspect = engine.w / engine.h;
  const base = aspect < 0.7 ? 1.55 : aspect < 1.1 ? 1.25 : 1;
  zoom += (zoomWant - zoom) * Math.min(1, dt * 8);
  const z = base * zoom * closeUp;
  if (G.phase === 'menu') {
    const a = G.time * 0.06;
    camera.position.set(Math.sin(a) * 30 * base, 24 * base, 4 + Math.cos(a) * 30 * base);
    camera.lookAt(0, 0, 0);
    Env.focus(0, 0);
    return;
  }
  const k = 1 - Math.exp(-dt * 6);
  focus.x += (hero.x - focus.x) * k;
  focus.z += (hero.z - focus.z) * k;
  // Smooth trauma shake (layered sines, not white noise) with a touch of roll.
  shakeTime += dt;
  let sx = 0;
  let sz = 0;
  let roll = 0;
  if (G.shake > 0) {
    const a = G.shake * (reducedMotion ? 0.3 : 1);
    const amp = a * a * 0.8 + a * 0.3;
    const t = shakeTime * 26;
    sx = (Math.sin(t + 0.3) * 0.5 + Math.sin(t * 2.31 + 1.7) * 0.3 + Math.sin(t * 3.97) * 0.2) * amp;
    sz = (Math.sin(t * 1.13 + 2.1) * 0.5 + Math.sin(t * 2.07 + 0.4) * 0.3 + Math.sin(t * 4.41 + 3) * 0.2) * amp;
    roll = Math.sin(t * 0.9 + 5) * a * a * 0.03;
    G.shake = Math.max(0, G.shake - dt * 1.5);
  }
  // Camera punch: dart toward the action and spring back.
  const kk = reducedMotion ? 0 : G.kick * G.kick * 0.12;
  G.kick = Math.max(0, G.kick - dt * 5);
  const lz = focus.z - 1.5;
  camera.position.set(focus.x + sx, 24 * z * (1 - kk), lz + 12 * z * (1 - kk) + sz);
  camera.lookAt(focus.x + sx * 0.5, 0, lz + sz * 0.5);
  if (roll) camera.rotateZ(roll);
  Env.focus(focus.x, lz - 3);
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  // Battery: about 60 frames a second at most while playing, 30 behind the menus or with the saver on.
  if (!Power.due(now, G.phase === 'menu' || G.paused || Power.saver ? 30 : 60)) return;
  const realDt = Math.max(0, (now - last) / 1000);
  const rdt = Math.min(0.05, realDt);
  last = now;
  // The screen stays on only while a game is running.
  setAwake(inGame() && !G.paused);
  let simDt = rdt;
  if (G.phase === 'menu') {
    G.time += rdt;
    World.update(rdt, G.time);
  } else if (!G.paused) {
    // Sub-step so that 3× speed stays as stable as 1×.
    simDt = rdt * G.timeScale * (G.phase === 'gameover' ? 1 : G.speed);
    // Hit-stop: a near-freeze for a few frames so big blows land.
    if (G.hitStop > 0) {
      simDt *= 0.05;
      G.hitStop = Math.max(0, G.hitStop - rdt);
    }
    const n = Math.max(1, Math.ceil(simDt / MAX_STEP));
    for (let i = 0; i < n; i++) step(simDt / n);
  } else simDt = 0;
  if (autoPickT > 0 && !G.paused) {
    autoPickT -= rdt;
    if (autoPickT <= 0 && G.phase === 'build' && pendingChoices() > 0) UI.openChoices();
  }
  // The dragon hatches (or grows) a moment after a boss falls, before the relic is chosen.
  if (petT > 0 && !G.paused) {
    petT -= rdt;
    if (petT <= 0) openPetScene();
  }
  if (UI.screen === 'pet') {
    sceneTick(rdt, petKind);
    updateFX(rdt);
    redraw = true;
  }
  // After the wave-clear banner (and any perk pick, which pauses), offer a harder siege if it's been a cakewalk.
  if (suggestT > 0 && !G.paused) {
    suggestT -= rdt;
    if (suggestT <= 0) {
      suggestT = -1;
      if (G.phase === 'build' && offerHarder()) UI.openSuggest();
    }
  }
  Env.update(simDt, G.time);
  updateCamera(rdt);
  renderFX();
  Sfx.listener.x = hero.x;
  Sfx.listener.z = hero.z;
  Music.update(rdt, {
    scene: G.phase === 'menu' ? 'title' : G.phase === 'gameover' ? 'defeat' : G.phase === 'victory' ? 'victory' : G.phase === 'wave' ? 'battle' : 'build',
    danger: Danger.level,
    boss: Danger.boss,
    sally: Sally.active,
    heroDown: !hero.alive,
    paused: G.paused && inGame(),
    countdown: G.phase === 'build' && Waves.timerRunning() ? G.buildTimer / Math.max(1, G.speed) : Infinity,
    act: actOf(G.phase === 'wave' ? G.wave : G.wavesCleared + 1),
  });
  Post.update(rdt);
  updateTexts(rdt);
  renderThreats();
  UI.update(rdt, objective);
  // Paused, the field stands still: once the camera and effects have settled, the last picture stays on
  // screen by itself, so stop redrawing it (until a resize).
  stillT = G.paused ? stillT + realDt : 0;
  if (engine.renderer && (stillT < 1 || redraw)) {
    redraw = false;
    Post.render(engine.renderer);
  }
}

/**
 * Compile every material variant up front. Otherwise the first hit flash, burn,
 * frost or ghost effect compiles its shader mid-battle and the game hitches.
 */
function warmUp(renderer: THREE.WebGLRenderer): void {
  warmFX();
  const g = new THREE.Group();
  const geo = ensureEmit(new THREE.BoxGeometry(0.01, 0.01, 0.01));
  const mats: THREE.Material[] = [Mat.vc, Mat.foliage, Mat.grass, Mat.unit, Mat.spirit, Mat.frozen, ...fxSampleMaterials()];
  for (const m of mats) {
    const mesh = new THREE.Mesh(geo, m);
    mesh.castShadow = true;
    g.add(mesh);
    const im = new THREE.InstancedMesh(geo, m, 1);
    g.add(im);
  }
  g.position.set(0, -50, 0);
  scene.add(g);
  const done = () => scene.remove(g);
  // Only the warm-up group (lit as the scene is): three waits on every material it compiles, and one of the world's
  // being replaced before its shader is ready (a game started straight away) threw inside that wait and left the
  // group in the scene for good.
  renderer.compileAsync(g, camera, scene).then(done, () => {
    try {
      renderer.compile(g, camera, scene);
    } catch {
      /* ignore */
    }
    done();
  });
}

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  engine.w = w;
  engine.h = h;
  redraw = true;
  // Also picks up a window moved to a screen with another pixel density, and the battery saver.
  engine.renderer?.setPixelRatio(Power.pixelRatio(touch));
  engine.renderer?.setSize(w, h);
  if (engine.renderer) Post.resize(w, h, engine.renderer.getPixelRatio());
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

const inGame = () => G.phase === 'build' || G.phase === 'wave';

/** Show the dragon's hatching or growth, once nothing else is on screen. */
function openPetScene(): void {
  if (!sceneWaiting() || G.phase !== 'build') return;
  if (UI.choosing || UI.screen !== null || G.paused) {
    petT = 0.5;
    return;
  }
  const sc = takeScene();
  if (!sc) return;
  petKind = sc.kind;
  sceneStart(sc.kind);
  UI.openPet(sc, {
    feed: () => feedFromPurse(),
    gold: () => setSupporterTest(!Support.owned),
    done: (name) => {
      if (sc.kind === 'hatch') renamePet(name);
      sceneEnd();
    },
  });
}

function pause(): void {
  if (!inGame() || G.paused) return;
  G.paused = true;
  Input.reset();
  UI.showScreen('pause');
}

function resume(): void {
  G.paused = false;
  UI.showScreen(null);
  last = performance.now();
}

/** Reload into a game: a new one, the checkpoint, or a champion's new one at a later wave (`skip41`). */
function reloadWith(mode: 'new' | 'continue' | `skip${number}`, game: Mode = MODE): void {
  try {
    sessionStorage.setItem(BOOT_KEY, mode);
  } catch {
    /* ignore */
  }
  if (game === MODE) {
    location.reload();
    return;
  }
  // The other game: the world is laid out for one at boot (mode.ts).
  setNextMode(game);
  const u = new URL(location.href);
  u.searchParams.delete('march');
  u.searchParams.delete('classic');
  if (u.href === location.href) location.reload();
  else location.replace(u.href);
}

function startNew(): void {
  Save.clear();
  G.phase = 'build';
  Waves.startBuild();
  UI.enterGame();
  if (!G.debug) emit('actStart', 1);
  Stats.gameStart('new');
}

/** Leave test mode for a real game from the menu (unless the address asked for ?debug). */
function leaveTestMode(): void {
  if (new URLSearchParams(location.search).has('debug')) return;
  G.debug = false;
  refreshDevBar();
  try {
    sessionStorage.removeItem(TEST_KEY);
  } catch {
    /* ignore */
  }
}

let debugOn = false;

/** Cheat keys, the key reminder, error toasts and window.HH. */
function enableDebug(): void {
  G.debug = true;
  refreshDevBar();
  if (debugOn) return;
  debugOn = true;
  initDebugKeys();
  window.addEventListener('error', (e) => UI.toast(`Error: ${e.message}`));
  (window as unknown as { HH: unknown }).HH = { Pet, Support, petScene: (k: 'hatch' | 'grow') => { Pet.testScene(k); petT = 0.1; }, G, hero, St, Units, enemies, soldiers, Sally, Waves, engine, alliesInfo, Proj, Sfx, Music, renderScore, Danger, tunnels, camps, Camp, cast, fx: { boom, erupt, shatter, warnCircle }, Diff, UI, Save, March, Hooks, reservedRects, scene, slots, L, CFG, Feedback, Stats };
}

/**
 * Start at a later wave with a base built from a typical run's income. Insiders (test mode, any wave and base), or a
 * champion's "Start further on" (unlocks.ts: a real game, the head of a later act, a typical base).
 */
function startAt(wave: number, base: JumpBase, god: boolean, test = true): void {
  Save.clear();
  if (test) {
    enableDebug();
    try {
      sessionStorage.setItem(TEST_KEY, '1');
    } catch {
      /* ignore */
    }
  }
  G.god = test && god;
  G.phase = 'build';
  jumpTo(wave, base);
  Waves.startBuild();
  UI.enterGame();
  clearTexts();
  UI.clearBanners();
  emit('actStart', actOf(G.wavesCleared + 1));
  refreshDevBar();
  if (!test) Stats.gameStart('skip');
}

/** A champion's new Classic game at the head of a later act. */
function startSkip(wave: number): void {
  if (!SKIP_TO.includes(wave)) return;
  leaveTestMode();
  startAt(wave, 'fair', false, false);
}

function startContinue(): void {
  const d = Save.read();
  if (!d) {
    startNew();
    return;
  }
  Save.restore(d);
  hero.hp = maxHp();
  Waves.startBuild();
  UI.enterGame();
  Stats.gameStart('continue');
  if (pendingChoices() > 0) autoPickT = 1.2;
  if (offerHarder()) suggestT = 3;
}

function toggleMute(): void {
  Sfx.setMuted(!Sfx.isMuted());
  UI.refreshSound();
}

function setSpeed(s: number): void {
  G.speed = s;
  try {
    localStorage.setItem(SPEED_KEY, String(s));
  } catch {
    /* ignore */
  }
  UI.refreshSpeed();
}

function cycleSpeed(dir: number): void {
  const list = CFG.speeds;
  const i = list.indexOf(G.speed);
  let j = i + dir;
  if (dir > 0 && j >= list.length) j = 0;
  j = Math.max(0, Math.min(list.length - 1, j));
  setSpeed(list[j]);
  Sfx.play('click');
}

const ABILITY_KEYS: Record<string, AbilityId> = { KeyQ: 'whirlwind', KeyE: 'warcry', KeyR: 'meteor', KeyF: 'bastion' };

function boot(): void {
  const params = new URLSearchParams(location.search);
  G.debug = params.has('debug');
  G.autotest = params.has('autotest');
  try {
    const sp = Number(localStorage.getItem(SPEED_KEY));
    if (CFG.speeds.includes(sp)) G.speed = sp;
  } catch {
    /* ignore */
  }
  if (G.autotest) G.speed = 1;

  let renderer: THREE.WebGLRenderer;
  const post = !params.has('nopost');
  try {
    // With post-processing the scene is antialiased in the composer's own target; an antialiased canvas
    // as well would only add a full-screen multisampled buffer to fill and resolve every frame.
    renderer = new THREE.WebGLRenderer({ antialias: !post, powerPreference: 'high-performance' });
  } catch {
    UI.fatal('Your browser could not start 3D graphics (WebGL). Try another browser or enable hardware acceleration.');
    return;
  }
  touch = matchMedia('(pointer: coarse)').matches;
  if (touch) closeUp = 0.88;
  renderer.setPixelRatio(Power.pixelRatio(touch));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = touch ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  document.getElementById('game')!.appendChild(renderer.domElement);
  engine.renderer = renderer;
  if (post) Post.init(renderer, touch);
  Post.setSaver(Power.saver);
  resize();
  window.addEventListener('resize', resize);
  Power.onChange(() => {
    Post.setSaver(Power.saver);
    resize();
  });

  initSlots();
  Env.init(touch);
  World.init(reservedRects(), touch);
  // After the world is laid out: the map is generated from a fixed seed, and ground kept clear for the bowl would
  // shift every tree, rock and ore vein after it (a different map from the one the waves are balanced on).
  petSlots();
  St.initBase();
  makeStaticPad(St.market.drop.x, St.market.drop.z, 'sell', 'Market', 'Drop wood, stone, gold & crystal here');
  makeStaticPad(St.market.coin.x, St.market.coin.z, 'coins', 'Coins', 'Stand here to collect');
  Hooks.init?.();
  heroInit();
  initHappenings();
  initPet();
  refreshPads(true);
  if (!G.autotest) warmUp(renderer);

  UI.init({
    play: (game) => {
      // The other game is laid out differently: load it, and start there.
      if (game !== MODE) {
        Save.clear(game);
        reloadWith('new', game);
        return;
      }
      // A normal game from the menu leaves test mode (unless the URL asked for ?debug).
      leaveTestMode();
      startNew();
    },
    cont: (game) => {
      if (game !== MODE) reloadWith('continue', game);
      else startContinue();
    },
    newGame: () => {
      Save.clear();
      reloadWith('new');
    },
    resume,
    pause,
    retry: () => reloadWith('continue'),
    endless: () => {
      G.paused = false;
      UI.showScreen(null);
      Waves.startBuild();
    },
    toMenu: () => {
      // Drop one-shot start parameters so the menu doesn't jump straight back in.
      const u = new URL(location.href);
      for (const k of ['wave', 'base', 'god', 'preset', 'fight', 'at', 'start', 'continue']) u.searchParams.delete(k);
      if (u.href === location.href) location.reload();
      else location.replace(u.href);
    },
    toggleMute,
    cycleSpeed,
    jump: startAt,
    skip: (wave) => {
      // Classic only: from the March North's page, load the Classic world first.
      if (MODE !== 'classic') reloadWith(`skip${wave}`, 'classic');
      else startSkip(wave);
    },
  });
  void initNative({
    pause,
    back: () => {
      if (UI.screen === 'feedback') {
        UI.closeFeedback();
        return true;
      }
      if (!inGame()) return false;
      if (UI.choosing) UI.closeChoices();
      else if (UI.screen === 'pet') UI.closePet();
      else if (UI.screen === 'suggest') UI.answerSuggest(false);
      else if (!G.paused) pause();
      else if (UI.screen === 'pause') resume();
      return true;
    },
  });
  Input.init(renderer.domElement);
  Input.onKey((e) => {
    if (e.repeat) return;
    if (UI.choosing) {
      if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') UI.pick(Number(e.code.slice(5)) - 1);
      else if (e.code === 'Escape' || e.code === 'KeyL') UI.closeChoices();
      return;
    }
    if (UI.screen === 'suggest') {
      if (e.code === 'Escape') UI.answerSuggest(false);
      return;
    }
    if (UI.screen === 'pet') {
      if (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space') UI.closePet();
      return;
    }
    if (UI.screen === 'feedback') {
      if (e.code === 'Escape') UI.closeFeedback();
      return;
    }
    if (e.code === 'Escape' && UI.soundOpen) UI.closeSoundMenu();
    else if (e.code === 'Escape' || e.code === 'KeyP') {
      if (G.paused && inGame()) resume();
      else pause();
    } else if (e.code === 'KeyM') toggleMute();
    else if (G.paused) return;
    else if (e.code === 'KeyL') UI.openChoices();
    else if (e.code === 'BracketRight' || e.code === 'Equal' || e.code === 'NumpadAdd') cycleSpeed(1);
    else if (e.code === 'BracketLeft' || e.code === 'Minus' || e.code === 'NumpadSubtract') cycleSpeed(-1);
    else if (e.code === 'Space' || e.code === 'Enter') Waves.callEarly();
    else if (ABILITY_KEYS[e.code] && inGame()) UI.useAbility(ABILITY_KEYS[e.code]);
  });
  renderer.domElement.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoomWant = Math.max(0.7, Math.min(1.6, zoomWant * (e.deltaY > 0 ? 1.08 : 0.93)));
    },
    { passive: false },
  );
  const unlockAudio = () => Sfx.unlock();
  window.addEventListener('pointerdown', unlockAudio, { once: true });
  window.addEventListener('keydown', unlockAudio, { once: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    // No drums from a phone in your pocket.
    Sfx.setActive(!document.hidden);
  });
  document.fonts?.load('46px "Lilita One"').then(redrawPadText).catch(() => undefined);

  on('keepDestroyed', () => {
    if (G.phase === 'gameover') return;
    G.phase = 'gameover';
    G.timeScale = 0.35;
    G.shake = 0.9;
    Sfx.play('lose');
    burst(0, 3, 13, 0x9a948a, 40, { speed: 7, up: 7, size: 0.35, life: 1.2 });
    if (G.autotest) return;
    noteLoss();
    window.setTimeout(() => {
      G.paused = true;
      G.timeScale = 1;
      UI.showOver();
    }, 1800);
  });
  on('victory', () => {
    Sfx.play('win');
    if (G.autotest) return;
    window.setTimeout(() => {
      G.paused = true;
      UI.showWin();
    }, 1500);
  });
  on('waveClear', () => {
    if (sceneWaiting()) petT = 1.8;
    resetAbilities();
    if (pendingChoices() > 0) autoPickT = 3;
    if (offerHarder()) suggestT = 4;
  });

  if (G.autotest) {
    UI.showScreen(null);
    runAutotest(step);
    return;
  }
  let testSession = false;
  try {
    testSession = isInsider() && sessionStorage.getItem(TEST_KEY) === '1';
  } catch {
    /* ignore */
  }
  if (G.debug || testSession) enableDebug();
  // Anonymous play stats (off in test mode, and if the player turned them off).
  Stats.boot();

  let mode: string | null = null;
  try {
    mode = sessionStorage.getItem(BOOT_KEY);
    sessionStorage.removeItem(BOOT_KEY);
  } catch {
    /* ignore */
  }
  const preset = Number(params.get('preset') ?? 0);
  const jumpWave = Number(params.get('wave') ?? 0);
  const jumpBase = JUMP_BASES.find((b) => b === params.get('base')) ?? 'fair';
  if (G.debug && preset > 0) {
    startNew();
    runPreset(step, preset, Number(params.get('fight') ?? 0));
    const at = (params.get('at') ?? '').split(',').map(Number);
    if (at.length === 2 && at.every(Number.isFinite)) {
      hero.x = at[0];
      hero.z = at[1];
      focus.set(hero.x, 0, hero.z);
    }
    clearTexts();
    UI.clearBanners();
  } else if (mode === 'continue' || (G.debug && params.has('continue'))) startContinue();
  else if (mode === 'new') startNew();
  else if (mode?.startsWith('skip') && MODE === 'classic') startSkip(Number(mode.slice(4)));
  else if (isInsider() && jumpWave > 1) startAt(jumpWave, jumpBase, params.has('god'));
  else if (G.debug && params.has('start')) startNew();
  else UI.showScreen('menu');

  requestAnimationFrame((t) => {
    last = t;
    frame(t);
  });
}

boot();
