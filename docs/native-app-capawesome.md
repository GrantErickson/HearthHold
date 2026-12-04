# Shipping HearthHold: Ember Siege to the App Store and Google Play

HearthHold runs as a native iPhone, iPad and Android app through
[Capacitor](https://capacitorjs.com/) 8. [Capawesome Cloud](https://cloud.capawesome.io/)
builds and signs it, so nothing here needs a Mac, Xcode or Android Studio.

The setup follows Sawmill Calculator Pro and Lumen: Capacitor 8, the
`net.micapeak.*` id, signing files kept in the Capawesome console. Like Sawmill,
the Capacitor project is the whole repository (no `baseDir`).

## What is in the repo

| Path | What it is |
| --- | --- |
| `capacitor.config.json` | App id `net.micapeak.HearthHold`, home-screen name `HearthHold`, web folder `dist`, full-screen splash and status bar settings |
| `capawesome.config.json` | Capawesome app id `9e724d7a-cc10-4306-bd0b-f481e95f01c9`. What Capawesome runs: `npm ci`, then `npm run app:sync && npm run version:ci` |
| `ios/`, `android/` | The native projects (committed). The bundled web game (`ios/App/App/public`, `android/app/src/main/assets/public`) is not committed; `cap sync` copies it in |
| `ios/App/App/SceneDelegate.swift` | Tells the game when it is a TestFlight install, which tags testers' play stats apart (below) |
| `src/native.ts` | In the app only: hides the status bar, keeps the screen on, pauses when the app goes to the background, Android back button (pause / resume, leave from the menu) |
| `scripts/app-version.mjs` | Writes the version numbers into both projects (below) |
| `resources/` | `keep.svg` (the icon drawing), `splash.svg` (the launch screen), `icon.png` 1024², `splash.png` and `splash-dark.png` 2732² |

The game is the same build as the website (`npm run build`). Asset paths are
relative and the Lilita One font is bundled (no Google Fonts call). The only
network requests are the anonymous play stats (README, *Play stats*) and
feedback the player sends. Saves live in the app's own storage.

## Version numbers

- **The version people see** (1.2.2) is `version` in `package.json`. Bump it,
  commit and push before a release build:

  ```sh
  npm version patch --no-git-tag-version   # 1.2.2 → 1.2.3 (or minor / major)
  ```

- **The store build number** is Capawesome's `CI_BUILD_NUMBER`, which goes up
  with every cloud build, so each upload to TestFlight and Play is higher than
  the last.

`npm run version:ci` writes both into the projects at the end of the cloud web
build, before Xcode and Gradle read them: `MARKETING_VERSION` and
`CURRENT_PROJECT_VERSION` in `ios/App/App.xcodeproj/project.pbxproj`, and
`versionName` and `versionCode` in `android/app/build.gradle`. Without a
`CI_BUILD_NUMBER` (a local run) the build number is 1. Run
`node scripts/app-version.mjs` to see what it would write.

This replaces capver here: capver needs a local Java install to edit the
Android project, and the version only lives in one place this way.

## Icons and splash

Already generated into both projects. The icon is `resources/keep.svg` (the
keep at dusk, a beacon on the tower): keep anything that matters within about
460 px of the centre, because Android's round mask cuts the corners. To change
it, render new PNGs over `resources/icon.png` (1024×1024, no transparency) and
`resources/splash.png` / `splash-dark.png` (2732×2732, keep the artwork in the
middle 1200 px), then:

```sh
npm run icons     # @capacitor/assets: every iOS and Android size, adaptive icons, splashes
```

`resources/splash.svg` is the launch screen: the same keep on a floating hill
with the title. Its edges are the plain background colour `#1a1238`, which is
also `backgroundColor` in `capacitor.config.json`, so there is no flash of
another colour between the splash and the game. The title is set in Lilita One,
so render it in a page that loads the font from `node_modules/@fontsource/lilita-one`.

## Signing files stay out of the repo

Never commit a keystore, a certificate or a provisioning profile. These are
gitignored: `*.keystore`, `*.jks`, `*.p12`, `*.mobileprovision`, `private.pem`.
Upload them in the Capawesome console; the build injects them.

## 1. The app in Capawesome Cloud

The app is already in [Capawesome Cloud](https://cloud.capawesome.io/):

- Console name: `HearthHold`
- Bundle id: `net.micapeak.HearthHold`
- Capawesome app id: `9e724d7a-cc10-4306-bd0b-f481e95f01c9` (in
  `capawesome.config.json`)

## 2. Link the repository

In the app's settings, connect GitHub and choose `GrantErickson/HearthHold`,
branch `main`. Don't set a subdirectory. In the app's environment set
`NODE_VERSION` to `22` or `24` (Capacitor 8 needs 22+).

## 3. Android keystore

Once, on any machine with a JDK. Don't commit it.

```sh
keytool -genkey -v -keystore hearthold-release.keystore -alias hearthold -keyalg RSA -keysize 2048 -validity 10000
```

In the console, Signing certificates: Android, the keystore file, its
password, the alias (`hearthold`) and the key password. Keep the file and the
passwords somewhere safe: a lost keystore can't update the Play listing.

## 4. iOS certificate and provisioning profile

1. On [developer.apple.com](https://developer.apple.com/account/resources),
   Identifiers: register the App ID `net.micapeak.HearthHold`. No capabilities
   are needed.
2. Certificate: the Apple Distribution certificate you use for Lumen and
   Sawmill works here too (export it as a `.p12`). Or make a new one with the
   [iOS Certificate Generator](https://capawesome.io/tools/ios-certificate-generator/).
3. Profiles: an **App Store** provisioning profile for `net.micapeak.HearthHold`
   with that certificate. Download the `.mobileprovision`.

In the console, Signing certificates: iOS, the `.p12` (with its password) and
the `.mobileprovision`.

## 5. Build

From the console: the app, New build, iOS, Android or both.

Or from a terminal, with a token from the console (don't commit it):

```sh
npx @capawesome/cli login --token YOUR_TOKEN
npx @capawesome/cli apps:builds:create --appId 9e724d7a-cc10-4306-bd0b-f481e95f01c9 --platform android
npx @capawesome/cli apps:builds:create --appId 9e724d7a-cc10-4306-bd0b-f481e95f01c9 --platform ios
```

Turn on auto-build for `main` in the console if every push should build.

## 6. Publish

Download the `.aab` / `.ipa` from the build, or turn on store publishing in the
console to send builds to Play Console and App Store Connect / TestFlight. Google
Play's API can't take an app's very first bundle: upload the first `.aab` by hand
in Play Console; Capawesome can publish every one after that.

The listings (text, screenshots, the Play feature graphic) are in `store/`, with
the privacy, age-rating and Data safety answers
written out: [store/README.md](../store/README.md). The store
name is **HearthHold: Ember Siege** (23 characters; both stores allow 30). On
the home screen the app is just **HearthHold** (`appName` in
`capacitor.config.json`, `CFBundleDisplayName` in `ios/App/App/Info.plist`,
`app_name` in `android/app/src/main/res/values/strings.xml`), because iOS cuts
longer names short under the icon. The privacy answers are in store/README.md: no account, no ads, no tracking;
anonymous play stats (with an off switch) and feedback the player chooses to send. The public privacy policy is
<https://granterickson.github.io/HearthHold/privacy.html>, and the support page
<https://granterickson.github.io/HearthHold/support.html>. Category:
Games / Strategy. It plays in portrait and landscape, with touch controls (drag
anywhere to move, buttons for the abilities).

## Test tools and TestFlight

The main menu's *Skip ahead* panel (start at any wave, with any base) shows on
the dev server, on the website with `?debug`
(<https://granterickson.github.io/HearthHold/?debug>, which works in a phone's
browser too) and in TestFlight installs of the iPhone and iPad app. App Store
and Google Play installs never show it. Players get their own, smaller skip
after holding all 100 waves (*Start further on*, `src/unlocks.ts`).

`GameViewController` in `ios/App/App/SceneDelegate.swift` checks the install's
receipt: TestFlight and Xcode installs have a `sandboxReceipt`, App Store
installs never do. For those it sets `window.hearthholdChannel = 'testflight'`
before the game loads; the game shows the panel (marked *TestFlight*) and the
play stats carry `channel: testflight`, so testers' play doesn't count as
players'. The check is local: no network, no StoreKit call. Xcode may warn that
`appStoreReceiptURL` is deprecated (iOS 18); it still works.

App Review installs builds the way TestFlight does, so reviewers see the panel
too. The review notes (`store/ios/metadata/review_information/notes.txt`)
describe it, so it isn't a hidden feature (guideline 2.3.1). Keep that
paragraph in the notes for as long as the panel shows on TestFlight.

## Locally (optional)

```sh
npm run app:sync      # build the game and copy it into ios/ and android/
npm run app:android   # open Android Studio (needs it installed)
npm run app:ios       # open Xcode (Mac only)
```
