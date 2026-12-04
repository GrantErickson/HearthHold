# HearthHold: Ember Siege

Gather, sell, build and hold the keep. A low-poly 3D wave-defense game for the
browser, in the carry-and-build style of mobile base-builder ads. No ads.

**[▶ Play it in your browser](https://granterickson.github.io/HearthHold/)**

- **100 waves in five acts**: raider clans, beast tribes, the restless dead, the
  frozen north and the Dark Legion, with a boss every ten waves.
- **25+ enemy types**: flyers, wall-phasing wraiths, sappers, healers, summoners,
  siege engines, armored knights, elites with special affixes and wave modifiers.
- **Deep defenses**: walls with six tiers, archer towers, ballista, frost, mage,
  fire and holy towers, spike and tar traps, catapult, soldiers and rangers —
  plus **cannon batteries** that out-range siege engines, a **griffin aerie**
  whose riders hunt enemies anywhere on the field, and a **dragon roost**.
- **Danger that needs a hero**: tunnelers burst up inside the walls, goblin
  thieves raid your coins, scalers climb over, warded elites and bosses shrug
  off towers until you strike them, and boss slams and boulders are telegraphed
  so you can dodge. Off-screen arrows point at what needs you.
- **Take the fight to them**: from Act II the enemy pitches war camps on the
  field (war drums, siege workshops, goblin warrens, shaman totems) that make
  every wave harder until they're razed. Walk out to fight and your soldiers
  come with you; when it's quiet, or you come back, they return to their posts.
  Archers man the wall walk.
- **Cartoon look and feel**: rounded models, cel shading, ink outlines, bloom,
  squash and stretch, knock-back, hit-stop, big layered explosions with screen
  shockwaves, scorch marks and enemies sent flying.
- **Synthesized sound and music**: layered, positional effects with reverb, and
  an adaptive score built on the HearthHold theme. While you build, a medley of
  five village pieces (the theme, a fiddle reel, a pastorale, a festival dance
  and a minor ballad) with improvised solos that are new every time, and drums
  rising as the countdown runs out; battle music that adds
  strings, brass and choir as the danger grows; a boss theme; a march when the
  hero leads a sally; a fanfare for every cleared wave. Each act has its own key.
- **Many ways to level up**: hero XP with perk choices, four abilities, boss
  relics, equipment, Academy research, keep levels and repeatable Glory.
- **Hold all 100 waves** and the main menu lets you start new sieges further
  on, at the head of Act II, III, IV or V.
- **Five difficulties**, picked on the main menu or the pause menu: 🧸
  Storybook (a gentle stroll for budding heroes), 🛡️ Squire, ⚔️ Knight (the
  standard siege), 🔥 Veteran and 💀 Nightmare (almost impossible). Cruise
  through several waves and the game offers a harder siege (once, if you say
  no); lose the same wave twice and it offers an easier retry.
- **Game speed** 1× to 3×, day/night, act seasons and weather.
- **New, in development: the March North.** A second game on the main menu, open
  to everyone and open-ended: hold the valley for ten waves, then push north land
  by land. Each land's people raise a fortress: walk a battering ram (or a
  catapult) to its gate with your soldiers behind you, beat its lord and claim
  his banner. The front moves up to a new wall line, the captured fortress
  becomes a forward base (field camp, barracks, road home, hiring hall,
  workshop, supply wagon), and out on the next field there's an outpost to
  build and a village to free. Research and the castle stay at home, so the
  game is about holding the front while going back to earn and upgrade. Lose
  the front's hall and you fall back a line. Five peoples, forks in the road,
  and a new shuffle every game. No orders: everything is done by walking. It has
  its own save.

The full design is in [SPEC.md](SPEC.md).

## Run it

Requires Node 22+.

```sh
npm install
npm run dev        # play at the URL Vite prints (usually http://localhost:5173)
```

## Build for hosting

```sh
npm run build      # type-checks, then writes a static site to dist/
npm run preview    # serve dist/ locally to check it
```

Upload the contents of `dist/` to any static host (GitHub Pages, Netlify,
Cloudflare Pages, an S3 bucket…). Paths are relative, so it also works from a
sub-folder. The built page has to be served over http(s); opening
`dist/index.html` straight from disk won't load the module script.

## GitHub Pages

The site is published at <https://granterickson.github.io/HearthHold/>. Every
push to `main` builds and deploys the site through GitHub Actions.

## iPhone, iPad and Android

The same game ships as a native app through Capacitor 8, built and signed by
Capawesome Cloud (no Mac or Android Studio needed). App id
`net.micapeak.HearthHold`; the home screen shows "HearthHold". The native projects are `ios/` and `android/`;
`npm run app:sync` builds the game and copies it in. In the app the status bar
is hidden, the screen stays on while you play (on the menus and the pause
screen it dims and locks as usual), the game pauses when you switch away, and
Android's back button pauses. Setup, signing, version numbers and publishing:
[docs/native-app-capawesome.md](docs/native-app-capawesome.md).

## Player feedback

Players can send a note from the pause screen, the main menu and the end
screens (*Send feedback*). The note is required. With it they can leave a star
rating (1–5), pick a kind (idea, something's wrong, too hard or easy, other)
and, if they want a reply, an email. It goes to the *HearthHold Feedback*
Google Form, so the answers collect in its responses (or a linked Sheet) with
no server to run. Nothing is sent unless they press Send. A blank note is not
sent, and an email that doesn't look like one blocks the send. Without a
connection the note waits on the device and goes later.

Each answer has its own question on that form:

- the stars, "How much did you enjoy playing so far" (`entry.1610907339`, a 1–5 scale; the game sends the digit `1`–`5`)
- the note, "How could we make it better?" (`entry.474376449`, a paragraph). A line of context follows the note when the form has no question for it: the version, web or app, which game and wave, the difficulty, the hero's and keep's levels, the screen size and the browser's user agent
- an optional email, "Email for followup" (`entry.415725281`, a short answer), left out when they leave it blank

The kind is not a question on the form yet, so the game writes it on that
context line, after the words they typed. To give it a column of its own:

- Add a **Short answer** titled `Kind`, and leave it optional. A required question would reject posts from copies of the game that don't send it (the 1.2.2 apps already shipped), and the game can't see that rejection.
- Keep it a short answer. Multiple choice rejects the whole response when the value isn't one of the options, with the same silent failure.
- From the form's menu, *Get pre-filled link*, answer Kind with `Idea`, and copy the `entry.<id>` from the link.
- Set `kind: 'entry.<id>'` on `FEEDBACK_FORM`. The game then sends `Idea`, `Something's wrong`, `Too hard or easy` or `Other` to that question and leaves the kind out of the note.

The form is set in `FEEDBACK_FORM` in [src/feedback-form.ts](src/feedback-form.ts)
(re-exported from [src/feedback.ts](src/feedback.ts)): its address (ending in
`/formResponse`) and the id of each question. To point it at another form:

- It needs a **Paragraph** question for the note. A 1–5 **Linear scale** for the rating is optional (the stars show only if it's set), and so are **Short answer** questions for the kind, the context line and the email. Left out, the kind and the context follow the note, and the email box is hidden.
- Leave sign-in off, and leave the form's own "Collect email addresses" setting off. That setting requires a Google sign-in, and a form that needs sign-in drops the post. The email question above is an ordinary short answer, which an anonymous post can fill.
- The ids: from the form's menu, *Get pre-filled link*, answer each question and get the link; each answer shows in it as `entry.<id>=…`.
- Then send a test from the pause screen and check it arrives: the form doesn't let the game see its reply, so a wrong id fails silently. With `FEEDBACK_FORM` set to `null` the buttons show only in test mode (`?debug`).

## Play stats

The game sends anonymous play stats to a [PostHog](https://posthog.com) project:
how many people play, on what, which game and difficulty, and how far they get
(every wave won or lost, with how it went). What each event carries is listed
in SPEC §12; there's no SDK, just PostHog's HTTP batch API from
[src/stats.ts](src/stats.ts). Players can turn it off in the pause menu
(*Share play stats*), and test mode, the autotest bot and the dev server never
send.

The project is on PostHog's US cloud; `STATS` in `src/stats.ts` holds its host
and **Project API key** (`phc_…`, a public key made to ship in apps; it can send
events but not read them). In the project's settings, **Discard client IP data**
must stay on: the privacy policy says we don't keep IP addresses or the location
they imply. To send to another project, change `STATS`; set it to `null` to send
nothing.

To check it: open the game with `?debug&stats`, play a wave, and watch the
events arrive in PostHog's *Activity*.

Useful insights to set up: unique users per day (`app_open`), a funnel of
`first_wave` → `wave_end` with wave ≥ 10, 20, … 100 (how far people get),
`wave_end` where `result` = lost broken down by `wave` (where they get stuck),
and retention on `app_open`.

## Controls

- **Move:** WASD / arrow keys, or touch and drag anywhere (mouse drag works too).
- Chopping, mining and fighting happen automatically when you're close enough.
- **Step out of red circles**: they mark boss slams and incoming boulders.
- **Abilities:** Q Whirlwind · E War Cry · R Meteor · F Bastion (or the buttons).
- **Perks and relics:** L or click the level badge, then 1/2/3.
- **Game speed:** `[` and `]` or the speed button. **Call wave early:** Space.
- **Zoom:** mouse wheel. **Pause:** Esc / P · **Mute:** M. The 🔊 button opens
  a sound menu (mute, Music and Effects volume); the pause menu has the same
  sliders.
- **Battery saver** (pause menu): 30 fps, fewer pixels and no bloom, for longer
  play on a phone or laptop. Without it the game still draws no more than about
  60 frames a second (a 120 Hz screen would otherwise draw twice as many), 30
  behind the menus, and nothing at all once a paused game has settled.

## Project layout

| File                                             | What it does                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------- |
| `src/config.ts`                                  | Balance: hero, resources, defenses, enemies, acts, modifiers, perks, relics, wave formulas |
| `src/pads.ts`                                    | Every build pad: costs, unlock rules, what each purchase does             |
| `src/progress.ts`                                | Derived stats (`Stat`), XP and levels, perk and relic choices             |
| `src/difficulty.ts`                              | The difficulty setting (numbers in `DIFFS` in config.ts), the "too easy?" and "easier retry" offers |
| `src/abilities.ts`                               | Hero abilities                                                            |
| `src/allies.ts`                                  | Griffin riders and the village dragon                                     |
| `src/threats.ts`                                 | Tunnel ambushes, the danger level, alarms and off-screen threat arrows    |
| `src/camps.ts`                                   | Enemy war camps on the far field: pitching, guards, effects, razing       |
| `src/post.ts`                                    | Post-processing: ink outlines and bloom                                   |
| `src/power.ts`                                   | Battery: frame pacing and the battery saver                               |
| `src/main.ts`                                    | Boot, game loop (sub-stepped for game speed), camera, keys                |
| `src/hero.ts` / `src/units.ts`                   | Hero; enemies, soldiers, rangers and workers                              |
| `src/structures.ts`                              | Keep, walls, towers, special towers, traps, market economy, collisions    |
| `src/layout.ts`                                  | Where walls stand (slots anywhere, either way round) and the garrison's posts |
| `src/nav.ts`                                     | Flow fields: how enemies can find their way round buildings               |
| `src/mode.ts`, `src/hooks.ts`                    | Which game is being played, and where a game mode plugs into the shared one |
| `src/march/`                                     | The March North: the ground (`layout.ts`), the peoples (`factions.ts`), each game's shuffle (`plan.ts`), laying a land out (`region.ts`), fortresses, siege engines (`ram.ts`), forward bases and the hall (`base.ts`), villages, the warband (`army.ts`), the story, saving and the bot (`march.ts`) |
| `src/projectiles.ts`                             | Arrows, magic bolts, boulders, ballista bolts, fireballs, meteors         |
| `src/world.ts`                                   | Ground, grass, scenery, trees / rocks / gold / crystals                   |
| `src/env.ts`                                     | Lighting, day/night, act palettes, seasons and weather                    |
| `src/models.ts`                                  | Every 3D model, built from primitives in code, and the shared shaders     |
| `src/fx.ts`                                      | Instanced particles, explosions, telegraph circles, hit-stop, shake, light flashes, health bars, coin drops |
| `src/audio.ts`                                   | Synthesized sound effects and the mixing desk                             |
| `src/music.ts`                                   | The adaptive score: themes, sections, synthesized instruments             |
| `src/happenings.ts`                              | Treasure chests, the travelling merchant, gold rushes                     |
| `src/waves.ts`, `src/tutorial.ts`, `src/save.ts` | Wave flow, objectives, checkpoint save                                    |
| `src/ui.ts`, `src/style.css`, `index.html`       | HUD, ability bar, perk picker and menus                                   |
| `src/debug.ts`                                   | Debug cheats and the autotest bot (see SPEC §13)                          |
| `src/native.ts`                                  | App-only glue: status bar, keep awake, pause in background, back button   |
| `src/feedback-form.ts`, `src/feedback.ts`        | Player feedback to a Google Form: which answer goes to which question, then the send and the offline outbox |
| `src/stats.ts`                                   | Anonymous play stats to PostHog: what's tracked, the off switch, the offline outbox |
| `src/unlocks.ts`                                 | What a device has earned: holding all 100 waves unlocks *Start further on* |
| `src/insider.ts`                                 | Who sees the test panel (the dev server, `?debug` and TestFlight)         |
| `store/`                                         | App Store and Google Play listings (text, screenshots) and the console answers (store/README.md) |
| `public/privacy.html`, `public/support.html`     | The privacy policy and support pages the store listings link to           |
| `ios/`, `android/`, `capacitor.config.json`       | The native app projects (Capacitor 8)                                     |
| `capawesome.config.json`, `scripts/app-version.mjs` | Capawesome Cloud build commands; writes version and build numbers      |
| `resources/`                                     | App icon and splash (drawn in `keep.svg`)                                 |

## Testing

- `npm run typecheck` checks the types.
- Open `/?autotest` (smoke test of all 100 waves with free coins) or
  `/?autotest&honest` (balance check). Either one writes a JSON report into the
  page, including each wave's lowest keep HP, defenses lost, tunnels, coins
  stolen, wards raised and hero deaths. Add `&passive` to keep the bot's hero
  parked behind the wall instead of answering threats, `&diff=1`…`5` to play a
  difficulty, `&rich=2` to double the bot's income, or `&tune=hp:1.2,coins:0.8`
  to try other numbers for that difficulty. Add `&walls=outer` (or open
  `/?walls=outer`) for a second line of walls out on the field, `&walls=ring`
  for a pen of walls running both ways, or `&paths=field` to have enemies find
  their way by flow fields. Add `&march` to play the March North instead
  (`/?march` opens it outside the bot too; `&seed=N` lays out the same lands
  every time); the report then follows the march in a `march` column.
- **Skip ahead to a later wave:** on the dev server, the main menu has a
  *Skip ahead* panel (players get a smaller one, *Start further on*, only after
  holding all 100 waves: `src/unlocks.ts`). Pick a wave (or an act / boss shortcut), a starting base
  and optional god mode. You can also link straight to it, e.g.
  `http://localhost:5173/?wave=61&base=strong&god`. In game, `J` skips another
  10 waves, `N` starts the wave, `K` kills everything; the keys are listed
  bottom-left. On the published site, add `?debug` to get the same tools.
- **Testers** get the same panel in TestFlight installs of the iPhone and iPad
  app, and on the website with `?debug`
  (<https://granterickson.github.io/HearthHold/?debug>, which works in a phone's
  browser too). App Store and Google Play installs never show it. App Review
  sees it, because it installs builds the way TestFlight does; the review notes
  say so (`src/insider.ts`).
- `/?debug` enables cheat keys; `/?debug&preset=60&fight=20` plays the first 60
  waves with the bot instead (slower, but the base shows battle damage). See
  SPEC §13.
