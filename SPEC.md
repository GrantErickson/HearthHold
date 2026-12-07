# HearthHold: Ember Siege — Game Spec

A browser game in the "carry, sell, build" style seen in mobile base-builder ads.
You run around a medieval village, chop and mine resources, drop them at the
market for coins, and spend coins by standing on build pads. What you build
defends the keep through **100 waves in five acts**, each with new enemies, a
new look and a boss every ten waves.

All names, characters, models and sounds are original. **No ads, no accounts,
no tracking across apps or sites.** Progress is stored only in the player's
browser. Anonymous play stats (§12) can be turned off.

---

## 1. Decisions

| Topic | Decision |
|---|---|
| Setting | Medieval village |
| Pressure | Enemy waves on a timer, each bigger than the last |
| Visuals | Low-poly 3D (Three.js), tilted camera following the hero (a little closer on touch screens); day for building, dusk/night for fighting. The hero stands out from the garrison: a little bigger, a gold-crowned helm with a red crest, gold shoulders, a long red cape and a gold ring on the ground |
| Devices | Desktop (keyboard) and phone (touch joystick + on-screen ability buttons) |
| Length | 100 waves in 5 acts (≈5× the original 20). Boss every 10 waves, champions every 5. Endless mode afterwards |
| Games | Classic (all of the above) and, in development, **the March North**: one open-ended map that grows north, land by land, as you take the enemy's fortresses (§14) |
| Losing | Keep destroyed = game over; retry from the start of that wave (auto-save) |
| Difficulty | Five levels, Storybook to Nightmare (Knight is the standard game); a device setting, changeable any time; the game offers harder or easier when it sees fit (§12) |
| Progression | Hero XP + perk picks, abilities, boss relics, equipment, research, keep levels, repeatable Glory |
| Speed | 1×, 1.5×, 2×, 3× (remembered); the simulation sub-steps so 3× plays like 1× |
| Tech | Vite + TypeScript, Three.js from npm, static build output (`dist/`) |

## 2. Tech

- Vite 6 + TypeScript 5 (strict), Three.js r170. No backend.
- All 3D models are built in code from primitives (no asset files), merged into
  one geometry per model with vertex colours **and a per-vertex glow value**.
  Boxes are rounded, curved parts keep smooth normals and get enough segments to
  read as round; only crystals, spikes and other deliberately sharp shapes are
  faceted. Static models get baked ambient occlusion (darker near the ground).
- **Cartoon rendering**: the shared shader cel-shades sunlight into three soft
  bands and adds a rim highlight to characters and buildings. Post-processing
  (`src/post.ts`) draws ink outlines from depth discontinuities and blooms
  anything brighter than white (magic, fire, sparks, lit windows). Touch devices
  skip the bloom. `?nopost` turns post-processing off.
- **Walls and the way enemies find** (`src/layout.ts`, `src/nav.ts`): walls
  stand in slots anywhere on the map, running along x or along z, each knowing
  which side is home; the garrison's posts belong to walls. Classic is one line
  of six at z −20. An enemy with a standing wall on the straight way to its
  target walks at the nearest stretch of it and batters it where they meet
  (archers shoot it from bow range); right in front of an opening it walks
  straight through, and it takes a gap beside the stretch in front only if it's
  within 3.5 (brutes, rams and bosses never do). Wall scalers and thieves climb
  over, across walls running either way. Rams and sappers go for the wall
  straight in front, trebuchets for the stretch on the way to the keep. Anyone
  heading past the end of a standing wall steers round it (round the nearer one
  where two walls meet in a corner). A wall standing on its own out on the field
  can be an *outwork* (the March's outpost, §14): enemies on their way walk round
  it instead of battering it, though rams and sappers still go for it. With no wall in
  between, Classic enemies walk straight at their target and slide round what
  they bump into: its village was balanced that way. A layout can have them
  follow flow fields instead (`?paths=field` tries it in Classic): second-order
  fast marching on a 1-unit grid toward the keep, the market or the north edge,
  so the way is straight on open ground, bends smoothly round buildings and
  never boxes anyone into a corner. The fields are rebuilt only when a building
  goes up or comes down (about 120 times in a 100-wave game, a millisecond
  each). Finding the clean way round every building makes enemies far deadlier:
  wave 95 with the hero standing by was lost eight times in ten with field
  paths, against two in eleven without.
- One shared shader extension (injected into `MeshLambertMaterial`) adds:
  wind sway for trees and grass, act seasons (autumn/grey/winter tints on leafy
  colours), snow on upward faces, self-lit glow (torches, crystals, runes, eyes)
  and windows that light up at night.
- Village buildings are built to read from the high camera: gable roofs of
  overlapping tile rows in varied shades (the far slope a little darker) with a
  dark ridge, eave and barge boards; half-timbered or stone walls with shuttered
  windows, flower boxes and arched doors; chimneys and lean-to sheds. The
  barracks has a stone watchtower, the academy a domed tower with a balcony, and
  the keep's towers have banded roofs with gold finials, arrow slits and a crest
  over the door.
- Particles and health bars are instanced (a handful of draw calls in total):
  rounded debris chunks (big blasts make them trail smoke), cartoon smoke puffs
  (shaded balls that pop in and shrink away), white-hot fire puffs, additive
  glows, star-shaped impact sparks, velocity-stretched spark streaks, fresnel
  blast shells and ground scorch marks.
- Explosions also flash a real point light (a fixed pool of three, so the shader
  never recompiles) and the big ones send a screen-space shockwave ripple through
  the post pass. Big blows freeze the action for a few frames (hit-stop), shake
  the camera (smooth trauma shake with a little roll) and punch it inward.
  Every material variant is compiled at boot to avoid mid-battle hitches.
- Each character has its own material instance (same shader), so hits and
  status effects tint smoothly instead of swapping whole-model colours.
- Sound is synthesized with the Web Audio API (no audio files): layered
  effects (transient, body, sub thump, tail) with pitch variation, stereo pan
  and distance muffling, a shared reverb and a voice cap. Effects and music have
  separate compressors, so a busy fight can't squash the music; a limiter on the
  sum catches the loudest peaks. The keep's
  heartbeat sounds when it is low. No sound is scheduled until a user gesture
  has started the audio context. Music and Effects volume sliders (0–100%,
  starting at 80%, the designed mix, and saved on the device) turn their sound
  down whole, reverb included, after its compressor, so the mix keeps its shape;
  they follow loudness as heard (halfway is about half as loud as full). They
  are in the pause menu and in the sound
  menu that the speaker button opens, beside a Mute toggle. The game keeps
  running while that menu is open; a tap elsewhere, Esc or pausing closes it.
  M mutes everything, and moving a slider while muted turns the sound back on.
- **Music** (`src/music.ts`) is synthesized too: pads, Karplus–Strong lute,
  harp and hammered dulcimer, flute, tin whistle, clarinet, fiddle, cello, horns,
  a hurdy-gurdy drone, brass with an opening filter, string ostinato and
  tremolo, a formant choir, FM bells, birdsong, taiko, timpani, snare, bodhrán
  and tambourine. It is scheduled 0.5 s ahead
  on the audio clock and built on one theme (A, B, C phrases in the major, a
  minor version for battle, a Phrygian figure for bosses).
  - Menu: the theme on flute and harp, with a cello.
  - Build phase: a medley of five pieces on the theme. Each build phase starts
    on the next piece, and a long one moves on to the piece after (a harp
    glissando turns the page):
    - *Hearth* (96 bpm): the theme in three arrangements that take turns (flute
      over harp and cello; clarinet over picked lute; flute and clarinet in
      tenths with horns, tambourine and a walking bass), ornamented more each
      time round, with an improvised whistle solo in the interlude.
    - *Reel* (116 bpm): the theme's opening as a running fiddle tune over
      dulcimer and bodhrán, the lift on whistle, then an improvised fiddle solo.
    - *Pastorale* (72 bpm, a fourth lower): drone, rolling harp, the cello sings
      Theme A at half speed, a clarinet improvises, birdsong.
    - *Festival* (108 bpm, a fifth lower): strummed dulcimer and lute, horns and
      flute, fiddle and whistle in call and response, then up a step for the
      last four bars.
    - *Ballad* (84 bpm, relative minor): fingerpicked lute, whistle and flute on
      the theme in the minor, the horn on the lift, an improvised clarinet.
  - The improviser plays chord tones on the beat and scale steps between, turns
    the line now and then, often answers its first bar a step away, and lands on
    the chord's root or third. Theme phrases get turns, runs into leaps and
    long-short lilts. Both are seeded per performance, so no two are the same.
  - In the last ten seconds of the countdown timpani, a snare roll and a cymbal
    swell lead into the horn.
  - Waves switch to battle music on the next beat, in the parallel minor. It
    opens with the battle theme on brass; drums and bass are always there, and
    the danger level adds the string ostinato (0.3), brass stabs (0.5), choir
    (0.7, or 0.4 in Acts III and V), galloping bass and tremolo strings, and
    raises the tempo from 108 to 128. A sally brings back the theme over a snare
    march. A boss or champion on the field switches to the boss theme.
  - A fanfare when a wave is cleared; a hit when a boss or a camp falls; a
    lament on defeat; a march for the final victory.
  - Keys by act: D, E, F, B, C. Pausing or losing the hero muffles the music.
- Save data: `localStorage` key `hearthold-save-v2` (v1 saves from the 20-wave
  version are ignored). Every read/write is wrapped.

## 3. Controls

| Action | Desktop | Phone |
|---|---|---|
| Move | WASD / arrows (mouse drag works too) | Touch and drag (floating joystick) |
| Chop / mine / attack | Automatic | same |
| Sell / collect | Walk onto the pad | same |
| Buy | Stop on the pad (walking across it spends nothing) | same |
| Abilities | Q Whirlwind · E War Cry · R Meteor · F Bastion | Ability buttons |
| Choose perk / relic | L (1/2/3 to pick) or click the level badge | Tap the level badge |
| Game speed | `[` / `]` (also `-` / `=`) or the speed button | Speed button |
| Call the wave early | Space / Enter or the button | Button |
| Zoom | Mouse wheel | — |
| Pause / mute | Esc or P / M | Buttons |

## 4. Core loop

1. **Gather** wood, stone, gold ore and crystal (auto-harvest when close).
2. **Sell** at the market's SELL pad; the market turns items into coins.
3. **Collect** coins from the COINS pad.
4. **Build** by stopping on pads: coins start to flow once the hero has stood still
   for 0.3 s, so walking across one on the way somewhere spends nothing. Partial
   payments are kept.
5. **Defend** at dusk. Clearing a wave pays a bonus, repairs everything,
   grants XP and starts the next day.
6. **Grow the hero**: pick perks on level-up, claim relics after boss waves,
   use abilities in battle.

## 5. World layout

Top of the screen is north. Enemies enter from the north edge.

```
 z=-62  ~~~~~~~~~~~~~~~~ enemy camp / spawn line ~~~~~~~~~~~~~~~~
 z=-27   [spikes]  [tar]   [spikes]   [tar]  [spikes]          traps in the field
 z=-20  |==W0==|==W1==|==W2==|==W3==|==W4==|==W5==|           wall (6 × 10 wide)
 z=-15  Fire  T1  Frost  T2  Ballista  T3  Mage  T4  Spire     tower row, 5 behind the wall
 z=-8   Roost       Cannon  Catapult  Cannon      Aerie
        forest |  MktUp [MARKET]   [SMITH] Boots | quarry
               |  Pack  SELL COINS  Sword Armor Tools
               | Merchant  KeepUp  Merchant      | GoldPad
               | [BARRACKS] [KEEP] [ARCHERY]     | gold mine
               | LumberPad  Academy  MinerPad    |
 z=22          | [LUMBER]  research pads [MINERS]|
 z=25          |          [ACADEMY]              |
 z=30          |            Glory      CrystalPad| crystal cavern
        x=-30                    x=0                          x=30
```

- Map bounds: x −29.5…29.5, z −64…39.5.
- Forest (west), quarry (east), gold field (south-east), crystal field (far south-east).
- Torches line the back of the wall; lamps and windows light up the village at night.

## 6. Resources

| Resource | Unlock | Sell value | Units per node | Regrow | Harvest time |
|---|---|---|---|---|---|
| Wood 🪵 | Start | 4 | 5 | 18 s | 1.0× |
| Stone 🪨 | Open Quarry (Keep 2) | 9 | 4 | 28 s | 1.5× |
| Gold ore 🔶 | Open Gold Mine (Keep 3) | 22 | 3 | 40 s | 2.2× |
| Crystal 💎 | Open Crystal Cavern (Keep 5) | 38 | 3 | 55 s | 3.0× |

Market levels multiply value ×1 / 1.2 / 1.4 / 1.6 / 1.8. Commerce research and
the Haggler perk add more; a **Gold Rush** makes everything sell for +50%.

## 7. Buildings, defenses and upgrades

All costs and unlocks live in `src/pads.ts`; stats live in `src/config.ts`.

| Pad | Stages | Unlock |
|---|---|---|
| Walls ×6 | Palisade 25 · Stone 80 · Fortified 220 · Iron 480 · **Runic** 1200 (reflects 20%) · **Adamant** 2600 (reflects 35%) | waves 0/1/3, then Keep 2–6 |
| Archer Towers ×4 | Build 50/90 · Lv2 160 · Lv3 420 · Lv4 1500 · Lv5 3500 (3 arrows) | first wall / wave 2, then wave 3 / Keep 3 / 5 / 6 |
| **Ballista** | 1100 · 2200 · 4500 · 9000 — piercing bolts, picks the toughest target | wave 16 |
| **Frost Tower** | 1400 · 2800 · 6000 — slowing aura + frost bolts | wave 22 |
| **Mage Tower** | 2000 · 3500 · 7000 · 13000 — chain lightning (ignores armor) | wave 26 |
| **Fire Tower** | 2600 · 4500 · 9000 · 16000 — fireballs that set groups alight | wave 32 |
| **Holy Spire** | 5000 · 9000 · 16000 — heals troops, mends walls, smites (×2 vs undead) | wave 44 |
| **Cannon Battery** ×2 | 3500 · 7500 · 16000 · 34000 — range 30–36, explosive shot; targets siege engines and boulder-throwers first, then archers and casters, then bosses | waves 26 / 33 + Keep 4 |
| **Griffin Aerie** | 9000 · 19000 · 38000 · 72000 — 2–5 griffin riders that fly anywhere and dive on siege engines, ranged enemies, flyers and stragglers | wave 36 + Keep 5 |
| **Dragon Roost** | 45000 · 110000 · 240000 — the village dragon circles the field and strafes the densest enemies with fire (burns) | waves 56 / 70 / 84 + Keep 7–8 |
| **Spike Pits** ×3 | 150 · 400 · 1100 · 3000 — damage everything walking over | waves 5 / 7 / 9 |
| **Tar Pits** ×2 | 500 · 1400 · 3500 — slow, Lv3 burns | wave 18 |
| Catapult | 900 · 2000 · **Great Trebuchet** 6000 | Keep 3 / 4 / 6 |
| Keep | Lv2 200 … Lv8 26000 (HP 600 → 12000, arrows from Lv3) | waves 3, 8, 13, 24, 38, 55, 72 |
| Barracks | 6 levels: 2 → 12 soldiers. They hold the wall and come out to fight beside the hero | Keep 2–6 |
| **Archery Range** | 4 levels: 2 → 6 rangers on the wall walk of stone walls (+3 range, out of melee reach), behind it on a palisade or a gap | Keep 3–6 |
| Lumber Camp / Miners' Lodge | Build, then hire up to 6 workers each (hires 5–6 need Keep 5) | wave 1 / quarry |
| Market Upgrade | 4 levels | wave 2, Keep 3/4/6 |
| Backpack | 6 levels: 8 → 66 | first sale … Keep 5 |
| Blacksmith → Sword (10 tiers), Armor (8), Tools (5), Boots (5) | | wave 2, tiers gated by Keep level |
| **Academy** | Research: Fletching, Masonry, Drill, Commerce, Alchemy, Logistics (5 levels each, +10% per level) | Keep 3 |
| **Glory of HearthHold** | Repeatable: +2% damage and HP for everything, cost ×1.22 each level | Keep 5 |
| **Merchant** (temporary) | Two random offers: Perk Scroll, Fury Elixir, Treasure Map, Tome of Wisdom, Ancient Relic | random visits |

Destroyed walls, towers, catapult and special towers leave rubble and a
**Rebuild** pad at half price.

## 8. Hero

- Stats come from equipment × perks × relics × Glory (see `Stat` in `src/progress.ts`).
- Auto-attacks with cleave; crits, lifesteal, dodge and thorns come from perks/relics.
- **XP** from every kill (hero kills ×1.5), wave clears, chests and tomes.
  Level curve `12·L^1.6 + 8`. Each level gives a **perk pick** (1 of 3, 20 perks with stack limits).
- **Abilities** (unlock by level; cooldowns reset each wave):
  Whirlwind (Lv 2), War Cry (Lv 5: +40% attack speed for towers, troops and hero),
  Meteor (Lv 10: huge splash on the densest group), Bastion (Lv 16: repair 30%, heal troops).
- **Relics**: after every boss wave (10, 20, …) choose 1 of 3 from 14 permanent relics.
- Can be slowed (frost) and stunned (boss slams). Respawns at the keep after 4 s.

## 9. Enemies

Five acts, each with its own roster (weights in `ACTS` in `src/config.ts`):

| Act | Waves | New enemies | Boss (wave 10s) |
|---|---|---|---|
| I · The Raider Clans | 1–20 | Raider, Runner, Brute, Archer, Shieldbearer | Chieftain (10), Warlord (20) |
| II · The Beast Tribes | 21–40 | Wolf, Berserker (enrages), Sapper (blows up walls), Shaman (heals), Battering Ram | Troll King (regen + slam), Great Mammoth (charges walls) |
| III · The Restless Dead | 41–60 | Skeleton, Necromancer (summons), Giant Bat (flies), Wraith (passes through walls), Bone Golem | The Lich (summons, shields), Wraith Queen (phases, lifesteal) |
| IV · The Frozen North | 61–80 | Ice Wolf, Frost Mage (slows, freezes towers), Frost Giant (throws boulders) | Frost Jarl (frost nova), Winter Witch |
| V · The Dark Legion | 81–100 | Dark Knight (armor), Fire Drake (flying tower-hunter), Trebuchet (siege from range) | The Red Dragon (90), The Dread King (100) |

- **Champions** (waves ending in 5): an act's toughest unit with 8× HP and a boss bar.
- **Elites** (from wave 25): Armored, Swift, Regenerating, Shielded, Vampiric or
  Explosive, shown with a coloured ring. More HP, more coins and XP. From wave 45
  also **Warded**: a rune bubble that towers and troops can't hurt until the hero
  strikes it. Left alone, an elite's ward fades after 45 s (a boss's never does),
  so ignoring one costs time but can't stall a wave forever.
- **Goblin Thief** (in tunnel parties from wave 30, climbs walls from wave 66):
  ignores fights, runs for the market, grabs coins (the uncollected pile first,
  then up to 15% of your purse) and flees north. Kill it to get the coins back.
- **Wall Scaler** (waves 63+): throws a grappling hook and climbs over standing
  walls, then hunts towers from behind.
- **Boss wards** (from wave 40): bosses raise a ward at half HP (at two thirds and
  one third from wave 70); champions from wave 45 at half HP. While it holds,
  only the hero's blows count (3 to 6 hits). Breaking it stuns a boss for 2.5 s
  and it takes +50% damage for 6 s. Flying bosses out of reach never ward.
- **Wave modifiers** (announced one wave ahead): Blood Moon, Swarm, Forced
  March, Golden Horde, Wide Front, Siege Train, Iron Horde, Champions' Muster.
- **Armor** reduces each physical hit (melee, arrows, splash, ballista).
  Magic, fire and holy damage ignore it. Ethereal enemies take half physical damage.
- **Scaling**: HP `1 + 0.12(w−1) + 0.0045(w−20)²` after wave 20; damage, coins and
  XP scale more gently. Act I keeps the original 20-wave numbers.

### Danger and the hero's job

From Act II the walls alone aren't enough:

- **Tunnel ambushes** (wave 25+: sometimes; 45+: one or two a wave; 70+: two or
  three): the ground rumbles inside the walls, a pulsing circle marks the spot
  for 3.4 s, then a party bursts out (wolves and a berserker; skeletons and a
  necromancer in Act III; ice wolves and a frost mage; then berserker, knight,
  sappers and scalers), plus thieves from wave 30.
- **Telegraphs**: boss slams wind up for about a second over a filling red
  circle (step out!), and enemy boulders mark where they'll land.
- **Alarms**: a bell when a wall falls or enemies get inside; off-screen arrows
  at the screen edge point at tunnels, thieves, warded enemies, bosses and
  intruders; the screen edges glow red while enemies are inside, the keep is
  low, or the hero just took a heavy hit.
- **Feel**: big enemies' footsteps thud and shake the ground; hits knock enemies
  back and heavy blows (crits, whirlwind, explosions) send the fallen flying.

### War camps and sallying out

- **The garrison comes out to fight.** No orders: when the hero is out past the
  wall with foes about him (any within 14, or a camp within 16), the soldiers
  climb over and join him (a horn call, "With me!"). They fight whatever is
  near him, form a ring round him between foes, and run to catch up if he gets
  ahead. Once it has been quiet round him for 4 seconds, or he comes back inside
  (or falls), they return to their posts: walking out to gather or look round
  leaves them on the wall. Otherwise they stay behind a standing wall and spear
  whatever is hammering at it. Rangers stay on the wall either way.
- **War camps** (from wave 21, not on boss waves): pitched at the start of a
  wave out on the far field (z −50 to −36), raised in 6 s, and they stay until
  razed. One every other wave in Act II (at most 2 standing), one a wave in Act
  III (at most 3), then one or two a wave (at most 4). Never two of a kind.
  - 🥁 **War Drums** (wave 21+): every enemy moves 25% faster and hits 20% harder.
  - 🪓 **Siege Workshop** (24+): rolls out 3 rams a wave (trebuchets mixed in from wave 50).
  - 💰 **Goblin Warren** (30+): sends 3 goblin thieves a wave (5 from wave 70).
  - 🗿 **Shaman Totem** (35+): every enemy regenerates 1.5% of its HP a second.
- Only the hero (blows, whirlwind, meteor) and his foot soldiers can damage a
  camp (HP 420 × the wave's HP scale). Each keeps 3–6 guards (by act) who hold
  their posts, fight anyone who comes within 10, and are topped up every wave.
  They don't count toward clearing the wave. Razing a camp pays half a wave
  clear bonus and XP, and its guards flee.
- The HUD lists standing camps and what they do; arrows at the screen edge
  point at them, between waves too. Standing camps are saved in the checkpoint.

## 10. Between waves

- Countdown 90 s before wave 1, 45 s normally (50 s from wave 40), 60–65 s
  before boss waves (+15 s with the Hourglass relic). **Call early** for bonus coins.
- **Treasure chests** appear around the map (walk over them).
- The **travelling merchant** visits every few waves.
- **Gold Rush**: +50% sell value for that build phase.

### The pet dragon (Classic)

The game's one purchase rides on it (*Support the keep*, `src/support.ts`); it
must never be pay to win. `src/companion.ts`, numbers in `CFG.pet`.

- The wave 10 boss leaves an egg. A moment after that wave, before the relic is
  chosen, the game pauses on a sheet at the bottom of the screen with the egg
  hatching above it: the player names the dragon (Ember by default; the name is
  never sent anywhere) and the first meal is free. Each later boss (every 10
  waves) shows it growing a stage, ten in all, from Hatchling to Elder Dragon,
  with how it was fed since the last one (a row of meals and missed meals).
  *Continue* waits 2.5 s, so the moment is seen.
- It eats once a wave. Between waves a pad by the keep (**Feed Ember**, 🍖)
  sells the next meal: 6% of the village's average income over the last three
  waves, at least 20 + 4 × the wave, so it pinches about the same all game
  (about 70 coins at wave 11, 2,000–3,000 in the last waves). The growth sheet has a *Feed*
  button too when it's hungry. Fed, it flies beside the hero through the next
  wave and throws fireballs (splash and burn) at the enemy nearest the hero, or
  else the one nearest the keep; its damage follows the enemies' HP curve
  (`dmg` × `hpScale` × its stage), so it keeps pace without carrying the fight.
- Hungry, it sulks curled up by its empty bowl, sleeps through the fighting and
  grumbles when the hero walks past. After two hungry waves in a row it raids
  the purse at the start of the build phase: 10% of the coins (2.5 points more
  each hungry wave after, at most 25%), dropped in a heap by the trees inside
  the walls for the hero to fetch (the end of the next wave sweeps them up).
  It's never hurt and never leaves.
- How well it was fed shapes what it grows into: **noble** (fed 80% of the
  time; full strength), **hearty** (50%; 88%) or **scrappy** (less; 72%, and
  smaller). A supporter's is **golden**: its bowl never empties (no meals to
  buy, no sulking, no raids), it wears a crown from stage 5, sparkles, and does
  a loop when the hero stands beside it. It fights exactly as hard as a noble
  one: paying saves the meals' coins and the walks to the bowl, nothing else.
- The purchase isn't offered yet (`Support.offered` is false until the store
  purchase is set up). In test mode the sheet has a switch that pretends it was
  bought, kept on the device.

## 11. Look and feel

- Daytime build phases; waves are fought at dusk with torches, lamps and lit
  windows. Blood Moon turns the night red.
- Each act changes the palette and weather: fireflies (I), autumn leaves and
  amber trees (II), grey ash and fog (III), snow on every roof and field (IV),
  embers under a crimson sky (V).
- Cartoon look: rounded models, cel shading, ink outlines, bloom on magic and fire.
- Hits squash the target, knock it back, pop a star and spray spark streaks away
  from the blow; crits freeze the frame for a beat. Deaths squash, spring and
  vanish in a puff of smoke, or tumble through the air when an explosion or a
  heavy blow kills them. Explosions: a white-hot flash and blast shell, rolling
  fireballs that rise into a smoke column, spark streaks, falling embers,
  smoking debris, a dust skirt, a shockwave ring, a light flash, a scorch mark
  and (for the big ones) a screen ripple. Buildings shudder when struck and
  collapse in a dust cloud; the hero's sword leaves swooshes. Chill, burn and
  holy show as gentle tints.
- HUD: coins, backpack, HP, level and XP, objective, buffs; wave card with act,
  countdown/enemies left and the next wave's boss or modifier; keep HP; boss bar
  (with shield and ward); speed, pause and mute; ability bar; threat arrows.

## 12. Win, lose, save

- **Victory**: clear wave 100 (the Dread King). Then endless mode or a new game.
- **Start further on**: once a device has held all 100 waves of the Classic
  siege (`src/unlocks.ts`: a flag of its own, `hearthold-champion`, or a Classic
  checkpoint already past wave 100), the main menu shows a panel under Play: a
  new Classic game at the head of Act II, III, IV or V (waves 21, 41, 61, 81),
  with the village, hero level, perks and relics a typical run has by then (the
  same fast-forward as the insiders' skip, §13, with a typical base). It's a real
  game: no test keys, no god mode. With a Classic save, the first tap asks
  before replacing it. From the March North's page it reloads into Classic
  first. Nobody can skip ahead before winning.
- **Defeat**: keep HP reaches 0 → retry from the checkpoint.
- **Checkpoint** at the start of every build phase: coins, waves, every pad's
  stage, hero level/XP/perks/relics, research and stats.

### Feedback

- *Send feedback* on the pause screen, the main menu and the end screens opens a
  box: how much they're enjoying it (one to five stars, tap again to clear), a
  kind to pick (idea, something's wrong, too hard or easy, other; the hint in
  the box changes with it) and a message of up to 2000 characters. Either the
  stars or a message is enough to send. *Back*, Esc or Android's back button
  returns to the screen it came from, keeping the draft.
- It posts to the HearthHold Feedback Google Form (`src/feedback.ts`, see the
  README): the stars to its 1–5 scale, the message to its paragraph question,
  followed by the kind and a line of context: version, web or app, game and
  wave and phase, difficulty, hero and keep levels, the March's seed and state,
  test mode, screen size, touch, user agent. Offline, it waits in the device's
  outbox (the last ten) and goes when the connection is back or the game is
  next opened.
- With no form set, the buttons show only in test mode, and sending says so.

### Play stats

- Anonymous stats go to a PostHog project (`src/stats.ts`, set up in `STATS`;
  see the README) over its plain HTTP batch API, no SDK: `app_open` and
  `app_hide` (minutes played, waves this session), `game_start` (new, continue,
  skip), `first_wave`, `wave_end` (cleared or lost: wave, seconds, hero and keep
  level, lowest keep health, defenses lost, hero falls, game speed, the
  March's front and people, and the pet dragon: `pet_stage`, `pet_form`,
  `pet_fed` (fed for that wave), `pet_hungry_streak`, `supporter`; never its
  name), `victory`, `difficulty_change`, `march_capture`,
  `march_fall_back`. Every event carries the version, platform, channel (web,
  store or TestFlight), game, difficulty, touch, the screen rounded to 50 px,
  the language and a random install ID made by the game. No person profiles,
  no GeoIP.
- Batched every 20 seconds and when the game goes to the background; kept in
  the device's outbox while offline (the last 200).
- The pause menu's *Share play stats* switch turns them off: nothing more is
  sent and the install ID is deleted. Off in test mode, the autotest bot and
  on the dev server (`?stats` sends from test mode, for checking). With no
  project set, nothing is sent and the switch shows only in test mode.

### Difficulty

Picked with a slider on the main menu and in the pause menu (the icons under it
are buttons too). It's a setting of the device, like the volume
(`localStorage` key `hearthold-difficulty`), so it applies to Continue as well
as a new game, and a change mid-game counts at once for new enemies and every
coin. The game-over and victory stats name it. Numbers live in `DIFFS` in
`src/config.ts`:

| | 🧸 Storybook | 🛡️ Squire | ⚔️ Knight | 🔥 Veteran | 💀 Nightmare |
|---|---|---|---|---|---|
| Enemy HP (camps too) | ×0.5 | ×0.75 | ×1 | ×1.1 | ×1.3 |
| Enemy damage | ×0.5 | ×0.75 | ×1 | ×1.08 | ×1.25 |
| …to the hero, on top | ×0.6 | ×0.85 | ×1 | ×1.1 | ×1.25 |
| Enemy speed | ×0.85 | ×0.95 | ×1 | ×1.05 | ×1.1 |
| Enemies per wave | ×0.8 | ×0.9 | ×1 | ×1.04 | ×1.12 |
| Coins (kills, sales, wave bonus, camps) | ×1.35 | ×1.15 | ×1 | ×0.92 | ×0.75 |
| Countdown between waves | ×1.35 | ×1.15 | ×1 | ×0.95 | ×0.85 |
| Elite chance | ×0.3 | ×0.7 | ×1 | ×1.5 | ×2 |
| Tunnel ambushes | none | ×0.5 | ×1 | ×1.3 | ×1.6 |
| War camps standing at once | 1 | −1 | as listed | as listed | +1 |
| Hero hits to break a ward | ×0.5 | ×0.75 | ×1 | ×1.25 | ×1.5 |
| Share of the purse a thief grabs | ×0.4 | ×0.7 | ×1 | ×1.2 | ×1.4 |

- The harder settings **ease in over Act I**: a third of the extra at wave 1,
  all of it from wave 25, so the first boss isn't a wall while the village is a
  few huts. The easier settings help in full from the start.
- Nightmare leans on the economy (a quarter fewer coins, shorter build phases)
  and on threats only the hero can answer (elites, ambushes, an extra camp)
  rather than on raw enemy stats, so planning matters more than grinding.
- **Too easy?** A wave counts as cruising when nothing was lost, the keep stayed
  above 95%, no wall dropped below half and the hero never fell (waves 1–2 don't
  count). After five in a row, a few seconds into the build phase (after any
  perk pick), a screen offers the next harder level. "No thanks" (or Esc / back)
  is kept in the checkpoint and never asked again that game; "yes" starts the
  count over.
- **Too hard?** Losses are written into the checkpoint as they happen (the
  checkpoint itself is from before the wave). After losing the same wave twice,
  or three times since the difficulty last changed, the game-over screen offers
  "Retry on" the next easier level, which retries the wave at once. Any change
  of difficulty starts both counts over.

## 13. Debug and tuning

- **Skip ahead** (insiders: the dev server, any page opened with `?debug` and
  TestFlight installs; never App Store or Google Play installs; see `src/insider.ts`): a panel on the main
  menu starts at any wave from 2 to 150. If there is a save it asks for a second
  tap before replacing it. It grants the income, hero level, perks
  and relics the honest bot had by that wave and spends the coins wave by wave
  in the bot's order, so the base matches a typical run without battle damage.
  The options are a typical base, a strong base (2× income) or coins only, plus
  god mode. The URL form is `?wave=N&base=fair|strong|coins&god`. Using it turns
  on the debug keys for the rest of the tab session; pressing Play turns them off.
- `?debug` keys: `C` coins, `N` start wave, `K` kill all, `H` heal keep, `G` god
  mode, `U` +1 wave cleared, `X` +500 XP, `J` skip 10 waves (between waves).
  `?debug&start` skips the menu. `?debug&preset=N` plays N waves with the bot
  and free coins, so the base shows real wear (`&fight=S`, `&at=x,z`).
- `?autotest` runs a bot through all 100 waves with free coins (smoke test of
  every building, enemy, boss and save). `?autotest&honest` makes the bot earn
  its own coins (balance check). `&waves=N` stops early. The bot's hero walks at
  its real speed and answers threats the way a player would (wards first, then
  thieves, intruders and tunnels about to open, then the nearest enemy camp,
  and between waves it raids a camp if there's time); `&passive` keeps it parked
  behind the centre of the wall instead. The report lists each wave's lowest
  keep HP, defenses lost, tunnels, coins stolen and escaped, wards, hero deaths,
  camps standing (first letters) and razed so far, plus any enemy that got stuck.
- Balance at the time of writing: the generous bot clears all 100 waves. The
  honest bot that answers threats and raids camps won all three runs (13 to 53
  defenses lost, 0 to 20k coins stolen of 1.8–2M earned, late waves about 50 s).
  Parked behind the wall, five runs fell at waves 80, 84, 87 and 89 (and one in
  Act I), with three or four camps standing from Act III on, 56k to 142k coins
  stolen and the walls going down in the last waves. Its only razed camps are
  the ones its meteor reaches from the wall.
- `?walls=outer` plays with a second line of six walls out on the field
  (z −33, pads from wave 2), to test defence in depth; `?walls=ring` adds a pen
  of three walls on the north-east field whose sides run along z (walls both
  ways round: battered, climbed and rebuilt); `?paths=field` has enemies follow
  flow fields (§2). All three work with the autotest, which won with each.
  `?march` (or `&march` with the autotest) plays the March North (§14); `&seed=N` lays out the same lands every time. Out there the outer line is beyond tower range, so archers and shamans
  can besiege a strong, repaired wall forever (the generous bot stalled once at
  wave 32): a wall needs defenders within reach. The autotest report also
  counts the flow fields built (`nav`).
- `&pet=feed|skip|gold|none` sets how the bot treats the pet dragon (§10):
  feeds it every wave (the default), never feeds it, plays as a supporter, or
  plays without it. The report's `pet` column has its stage, form, meals,
  coins spent on them, raids, the next meal's price and `fire`: the damage it
  threw as a share of all the enemy health that came at the village since it
  hatched.
- Pet dragon balance at the time of writing (honest bot, Veteran, 11–23 runs
  each): without the dragon it won 8 of 23 (average wave 94.6); fed every wave
  it won 9 of 14 (97.1), its meals taking 5.7% of the income and its fire 3.6%
  of the damage (about 10% around wave 20, less as the village grows); as a
  supporter, the same as fed; never fed, it won 3 of 12 (91.8). At 70% of its
  damage, feeding it only paid for its meals (2 of 11, 94.5). The world is
  laid out from a fixed seed, so anything that reserves ground before it's
  generated (a pad, `reservedRects`) changes the whole map and with it the
  balance: the dragon's pad is added after the world is made.
- `&diff=N` plays difficulty N (also outside the bot), `&rich=X` multiplies the
  bot's income (a stand-in for a player who runs the economy better) and
  `&tune=hp:1.2,coins:0.8` overrides that level's numbers for the run. The
  report names the difficulty and adds each wave's lowest wall (`minWall`) and
  the cruising streak (`easy`).
- Difficulty at the time of writing (honest bot, six runs each, plus three
  parked behind the wall): **Storybook** won every run without losing a
  building, parked too; **Squire** won every run (1–2 buildings lost; 9–14
  parked). **Knight** won five of six (one fell at wave 93); parked it fell at
  74–95. **Veteran** won two of six, the rest fell at waves 83–94, and parked it
  fell at 9–68. **Nightmare** fell at waves 9–65 (parked: 5–9); with double
  income (`&rich=2`) it won one of four and fell at 83–86 otherwise, and five
  times the income still lost in Act V before the numbers were brought down,
  which is why Nightmare leans on the economy instead of enemy stats. The
  cruising streak first reaches five around wave 7 on Storybook, 7–12 on
  Squire and 16–45 on Knight (for a bot that goes on to win).

## 14. The March North (second game, in development)

A second game alongside Classic, on one map that keeps growing north: hold the
valley, then take the fight to the enemy, land after land, for as long as you
like. If it plays better it may replace Classic, so its code lives in
`src/march/` and plugs into the shared game through `src/hooks.ts` (Classic
leaves the hooks empty); `src/mode.ts` says which game is being played.

- **Open to everyone** from the main menu (*Begin the March* / *Continue the
  March*), with its own checkpoint (`hearthold-march-v2`; the first slice's
  `-v1` saves are no longer read); the Classic save is never touched. The world
  is laid out for one game at boot, so switching reloads the page (`?march` in
  the address does the same).
- **No orders.** Everything is done by walking: pads, the soldiers who follow the
  hero out, siege engines that roll only while the hero walks beside them,
  banners claimed by standing on them.
- **What the design follows** (the player's answers): the fun is in managing two
  places at once, holding the front while going back to earn and upgrade. So
  research and castle upgrades always stay at home, and the long walk back is
  bought off piece by piece with costly forward upgrades. Some waves come after
  a longer lull, to go back and see to things. The game is open-ended and
  shuffled for every new March.

### The lands

- **The ground** (`src/march/layout.ts`): the valley is Classic's. Then each land
  is 74 deep: a 44-deep field, the enemy's fortress (20), and the 10-deep yard
  behind the next wall line. Line k stands at z = −20 − 74k; land r's fortress
  runs from 44 past line r − 1. Waves form up just short of the fortress ahead.
  The hero is kept to the field until that fortress goes up, and to its
  courtyard until it falls.
- **Laid out as they open** (`region.ts`). At boot only the valley and the first
  land exist (the ground tile covers z 65 to −95). Taking a fortress lays out
  the next land: its own ground tile (painted in its people's colours), mountains
  and forest down the sides, trees and an ore vein out on the field, the next
  fortress (hidden until its era is over), the wall line behind it and every pad.
  Past the last land, plain country fades into forest and mountains (the
  horizon tile, replaced when the next land opens). The flow fields cover only
  the ground between the fortress ahead and the line behind the front.
- **Each land belongs to a people** (`factions.ts`): the Raider Clans (the
  valley's), the Beast Tribes, the Restless Dead, the Frozen North and the Dark
  Legion. They send the waves while you hold the line in front of their land,
  with their own roster (their heavy troops gated to later waves), man its
  fortress and are led by its lord: the Warlord, the Troll King, the Lich, the
  Frost Jarl, the Dread King. Their act number picks the sky, the season, the
  guards, the tunnel parties and the HUD's name for the act. Their other boss
  leads every tenth wave once the wave is within ten of the one it leads in
  Classic (before that, Classic's boss for the wave, or a chieftain if that
  would be the lord himself). Their own champions lead the fifth waves from 30.
- **Shuffled each game** (`plan.ts`): from a seed kept in the checkpoint (and
  the forks taken). The order the peoples come in, where the road forks, which
  side the outpost and the village are on and what the village gives all change.
  Once every people has been met, they come round again. `?seed=N` fixes it.
- **Forks.** From the second land on, the fortress is sometimes two holds side
  by side (x ±16, each 22 wide), a sign over each gate saying where its road
  leads (the next people's land and its riches). Take one and the other's
  garrison burns it and goes; the land beyond is the people of the road you
  took. A siege engine heads for the hold on the hero's side.

### Taking a fortress

- **It goes up** when the land's era is over: wave 10 in the valley, then eight
  waves after the front last moved. Palisade walls in the people's timber and
  colours, a stockade out to both edges of the map, a barred gate with a
  watchtower either side, the lord's war hall, tents and fires, and five guards
  in front of the gate (topped up every wave). The watchtowers shoot anyone in
  range (11); the hero, his foot soldiers and siege engines can burn them down
  for coins. Walk up to the gate without an engine and a hint says what to do.
- **Siege engines** (`ram.ts`), built at pads behind the middle of the line in
  front of the fortress and wheeled out past it. They roll only while the hero
  is within 7.5, keeping to the road up the field (up the middle, then to the
  gate of the hold they're making for) and going round walls, buildings, built
  traps and war camps in the way; the hero and his soldiers step aside for them.
  Enemies and the towers go for them like any of his. Wrecked, another can be
  built a few seconds later.
  - **Battering ram** (300, +50% per land): batters the gate when it gets there,
    with or without the hero. The only thing that breaks a gate quickly.
  - **Catapult** (450, +50% per land, from the second land): stops 16 out and
    lobs stones, watchtowers first, then the gate (at 45% of a stone's damage),
    crushing whoever stands where they land.
- **The lord** comes out with three bodyguards when the gate breaks, as tough as
  the Warlord would be (45% of his strength at that wave, whoever he is), and
  fights in and just outside the courtyard. He leaves a relic.
- **Claim** the hold by standing on its banner for 2.5 seconds. The lord's war
  chest pays six wave-clear bonuses. The walls come down (the hall stays, flying
  your banner), the front moves up to the line behind the fortress, the
  garrison walks to its posts, the next land opens, and the next build phase is
  60 seconds longer.

### Holding the front

- **The new line** has the valley line's whole set behind and before it: six
  walls, four archer towers, ballista, frost, mage, fire and holy towers, two
  cannons by the hall, three spike pits and two tar pits. Towers and traps of a
  line the front has left that were never built stop being offered.
- **The hall is the seat** (`base.ts`): once the front has moved, what the enemy
  marches on when nothing else is in reach is the hall of the base at the
  front, not the keep (thieves run for its trading post). It has 2.5 times the
  keep's health at its level and shoots as the keep does, so castle upgrades at
  home make every hall stronger. It's mended between waves.
- **The enemy regroups** when a fortress changes hands: the two waves after you
  take one come at 60% and 80% of their numbers (time to put the new line up),
  and the wave after you lose one at 70%.
- **Losing a fortress: fall back a line.** If the hall falls, the enemy takes
  the fortress back: its walls, gate, towers and guards go up again, everything
  you built from it north lies in ruins (rebuild at half price, or a quarter
  with a workshop, once it's retaken), villages beyond are taken back, and walls
  torn down on the line behind come back as ruins to rebuild. The rest of the
  wave goes to hold what they've taken, the front falls back to the line
  behind, and the next build phase is 30 seconds longer. The run ends only if
  the keep falls.
- **The old wall is inside now.** Each standing stretch of the line behind gets
  a *Tear down* pad on its far side: hold for 1.4 seconds to take it down for
  40% of what it cost. Kept, it's a second line if the front falls. Pads done by
  standing rather than paying (tear down, claim, free) show *HOLD* or the refund
  and fill as you stand.
- **Lulls.** Before every fifth wave from 15 on, 25 more seconds to go back and
  see to things (and the longer breaks after taking or losing a fortress).

### Forward bases

Each hold you take is a base, its pads in the courtyard. They're priced to be
bought a piece at a time: the whole base costs four or five waves of income
when the hold falls, the most for what saves the most walking (the coins and the
soldiers coming up), and prices go up 80% a land, about as fast as income does.

| Pad | Cost | What it does |
|---|---|---|
| Trading post | free | Turns what the hero carries straight into coins (full price) |
| Field Camp | 900 | The hero comes back to life here, not at home (the furthest north wins) |
| Forward Barracks | 3000 | New soldiers, archers and the warband muster here |
| Road Home | 900 | Paves the road back to the base before (out of the gate, down its branch of a fork, down the field and in behind that base's hall; from the first land, down to the plaza): the hero, and whoever runs with him, moves 1.6× along it |
| Hiring Hall | 1200, 2600 | Two workers a level gather out here and sell at the trading post |
| Workshop | 1800 | Ruins out past the valley rebuild for a quarter; walls and towers there mend 0.4%/s in battle |
| Supply Wagon | 5000 | The village's coin pile can be collected here |

Each puts up a building beside its pad (camp tent, barracks, lodge, smithy,
cart, or the paving).

### Out on the fields

- **An outpost** on each field from the second land on: two walls across its
  north side and one down its inner side round a vein of the people's ore (gold
  or crystal; only the hero and forward workers mine out there), with a
  watchtower pad. Its walls are *outworks*: enemies on their way past walk round
  them instead of battering through; rams and sappers still go for them.
- **A village** on the other side, held by a band of four of the people's
  troops (topped up every wave). Drive them off and stand on the village's
  banner for 2.2 seconds to free it. While the front holds in front of it or
  past it, a *tithe* village pays a quarter of every wave bonus again, a
  *militia* village adds three soldiers to the garrison, and a *woodsmen's*
  village sends two workers to gather and sell at the front's trading post.
- A wood beyond the village is the hero's (and forward workers') to cut.

### The warband

- **Raise a Company** at home (a pad by the barracks, from wave 8 once the
  barracks stands: 450, 1100, 2400): four soldiers each who go wherever the
  hero goes out past the wall, fight or no fight, and are never posted on a
  wall. While he's back inside they hold the front's gate, in a row behind it,
  fighting whatever comes at it, and join him again when he goes out. They
  muster at the barracks (or the forward one), get their breath back inside the
  walls, and the fallen are replaced between waves.

### Saving and testing

- **Saved** with the checkpoint: the seed, the front, the forks taken, how many
  lands are laid out, every hold's stage (gate, towers, lord), villages freed,
  siege engines out on the field, the hall's health and a pending lull. Loading
  lays the lands out again before the village's purchases are replayed.
- **The autotest bot** plays it too (`?autotest&march`, `&seed=N`): it frees
  villages, buys the ram (and catapults when there's money), walks beside it
  (clearing enemies near it and burning watchtowers), takes the hold on its
  side at a fork, fights the lord, claims the banner, builds the new line and
  the forward base, raises companies, sells at the front's trading post, and
  keeps old walls (`&tear` tears them down). Each report row adds how the March
  is going (`march`: the front, whose land, each hold's stage, engines, the
  hall, villages freed, base buildings, the warband).
- **Balance at the time of writing** (Knight). The honest bot, three seeds to
  wave 60: the Warlord's fortress fell at wave 11 or 12 and each later one about
  ten waves after the one before, so wave 60 found it in the fifth or sixth
  land, having fallen back once at most; the keep was never touched. In two of
  the three, wave 30's Troll King dragged to the 600-second limit (the bot
  fights him alone wherever he chases it, as in Classic). The generous bot won
  all four runs to wave 100, reaching the sixth or seventh land, without falling
  back. What made it fall back most before these numbers were set: a hall taken
  in the first wave after a capture (hence the regrouping waves and a capture
  routing the wave on the field), a people's late boss arriving early (hence
  bosses waiting for their wave), and war camps left beyond a retaken fortress
  sending men to beat on its walls for ever (they're cleared when the front
  falls back).
