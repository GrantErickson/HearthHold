# Store listings

Everything the App Store and Google Play listings need, for **HearthHold: Ember Siege**
(`net.micapeak.HearthHold`): the text and images for each console's listing, and the answers
each console asks for, written out below so they match the app and the
[privacy policy](https://granterickson.github.io/HearthHold/privacy.html).

| Path | What |
| --- | --- |
| `ios/metadata/en-US/` | Name, subtitle, promotional text, description, keywords, support and privacy URLs |
| `ios/metadata/` | Copyright, category (Games: Strategy, Action), review contact and notes |
| `ios/screenshots/en-US/` | 6 iPhone 6.9" (1290×2796) and 6 iPad 13" (2048×2732) |
| `android/metadata/en-US/` | Title, short and full description, release notes |
| `android/metadata/en-US/images/` | Icon 512², feature graphic 1024×500, 6 phone (1080×1920), 6 7" tablet (1200×1920), 6 10" tablet (1600×2560) |

App Store Connect rejects ★ in the description, so the Apple description has plain section headings; Google Play's keeps the stars.

Each file is one console field (the layout is fastlane's: `deliver` for Apple, `supply` for
Google, if a tool ever uploads them). The screenshots are real play, captured from the game in
Chrome at each device's size, with a caption above.

## Who uploads what

- **Builds**: Capawesome builds, signs and publishes them to TestFlight / App Store Connect and
  Play Console ([docs/native-app-capawesome.md](../docs/native-app-capawesome.md)). Google
  Play's API can't take an app's very first bundle: upload the first `.aab` by hand in Play
  Console, and Capawesome can publish after that.
- **Listings**: entered and kept up in each console from the files here. When the listing
  changes, change the files too, so they stay the record of what's live.

There is no `release_notes.txt` (*What's New*) for Apple yet: App Store Connect doesn't take
one on an app's first version. For each update, add
`ios/metadata/en-US/release_notes.txt` and update `android/metadata/en-US/changelogs/default.txt`.

There's no marketing URL either, and nothing in the listings or the support page links to
the web version of the game, so the store apps don't point players at it.

## Things only the consoles take

### App Store Connect

**App Privacy** (Data collection: *Yes*). Not used for tracking. Play stats, the random
install ID and the feedback's context line are not linked to the user's identity. An
email the player types into Send feedback is contact info for that note.

| Data type | Purpose | What it is |
| --- | --- | --- |
| Usage Data → Product Interaction | Analytics | Play stats: waves won and lost, game mode, difficulty |
| Identifiers → Device ID | Analytics | The random install ID the game makes (not the device's or an advertising ID) |
| Diagnostics → Other Diagnostic Data | Analytics, App Functionality | App version, platform, screen size; the feedback's context line |
| User Content → Customer Support | App Functionality | The feedback note the player writes and sends |
| Contact Info → Email Address | App Functionality | Optional email on a feedback note, so we can reply |

Tracking: **No** (no IDFA, so no App Tracking Transparency prompt).

**Age rating**: Cartoon or Fantasy Violence *Infrequent/Mild*; Horror/Fear Themes
*Infrequent/Mild* (skeletons and wraiths in Act III); everything else *None* or *No* (no
web access, no user-generated content others can see, no messaging, no ads, no gambling,
no contests, no in-app purchases, no parental controls). That makes it 9+. If you read the
non-stop combat as *Frequent/Intense*, it becomes 13+; either answer is defensible, but it
has to stay the same on later versions.

**Pricing**: Free, all countries. **Category**: Games, Strategy and Action (in the files).

**App Review contact**: the files have the name, email and notes; add a **phone number** in
the console (Apple requires one and it isn't written here).

**Export compliance**: answered in the build (`ITSAppUsesNonExemptEncryption` = false: HTTPS only).

### Google Play Console

**Store settings**: category *Games → Strategy*; tags *Tower defense*, *Strategy*, *Casual*;
contact email `grant@micapeak.net`, website `https://granterickson.github.io/HearthHold/support.html`
(the support page, not the game).

**App content**:

- **Privacy policy**: `https://granterickson.github.io/HearthHold/privacy.html`
- **Ads**: No.
- **App access**: all functionality is available without special access.
- **Content rating** (IARC questionnaire, category *Game*): violence *yes*: fantasy combat
  against humanoid and monster characters, cartoon style, no blood or gore; fear: mild
  (undead); no sexual content, bad language, drugs, alcohol or gambling; users can't
  interact with or message each other; no location sharing; no digital purchases. Expect
  about ESRB Everyone 10+, PEGI 7.
- **Target audience**: 13–15, 16–17 and 18+. Choosing an under-13 group puts the app under
  the Families policy (stricter rules for any analytics). Google may still ask whether the
  cartoon look appeals to children; the honest answer is that it's a strategy game made for
  teens and adults.
- **Data safety**:
  - Collects or shares data: *Yes*. Shared with third parties: *No* (PostHog and Google Forms
    process it for us, which doesn't count as sharing). Encrypted in transit: *Yes*.
    Deletion requests: *Yes*, by email (the privacy policy says how).
  - **App activity → App interactions**: collected, optional (the player can turn it off),
    for *Analytics*.
  - **App activity → Other user-generated content** (feedback): collected, optional, for
    *Analytics* (improving the app).
  - **Personal info → Email address**: collected only if they type one with feedback,
    optional, for *App functionality* (replying).
  - **Device or other IDs** (the random install ID): collected, optional, for *Analytics*.
- **Advertising ID**: the app doesn't use it.
- Government, financial, health and news apps: not applicable.

**Testing before production**: a *personal* developer account made after November 2023
must run a closed test with at least 12 testers opted in for 14 days in a row before it can
apply for production. An organization account doesn't.

## Making new screenshots

The scenes are set up through the game's test mode (`?debug`): skip ahead to a wave with a
built base, start the wave, put the hero where the action is, wait, and capture at each
device's size and pixel density with a real GPU (headless Chrome with
`--enable-gpu --use-angle=d3d11`), with touch on so the phone layout shows. Then a caption
goes on top (Lilita One, gold on the dusk purple of the icon). The six scenes: wave 36
battle outside the wall, wave 14 at the market carrying a load, the March North's ram at a
fortress gate, the wave 50 boss, wave 66 in the Frozen North with the dragon, and wave 86.
