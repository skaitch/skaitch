# skAItch Survey

Offline mobile survey app (ADR 0006, ADR 0007). It produces a **survey file** (`.skaitch-survey`) imported in a storey's Survey tab in skAItch, or sends it to the skAItch account once paired (ADR 0011).

## Languages

The same 11 languages as skAItch: French, English, German, Spanish, Portuguese, Italian,
Dutch, Arabic, Chinese, Japanese and Russian. The app follows the phone's language (English
when skAItch has not got it); another one can be chosen in the app settings (⋯ on the home
screen) or the survey menu's Settings. Arabic is shown right to left. Room, wall and level
names typed in a survey stay as typed.

Texts are written in French and English in the code, `tr(fr, en)`; the other languages come
from `packages/core/src/survey/i18n/<lang>.ts`, keyed by the English text. After adding or
changing a text, list what each table lacks:

```bash
node apps/survey/scripts/extract-survey-strings.mjs --missing
```

## Development (browser)

```bash
pnpm --filter @skaitch/survey dev   # http://localhost:5175
```

## Android / iOS

The Capacitor CLI requires Node ≥ 22 (the repository uses Node 26).

```bash
pnpm --filter @skaitch/survey cap:sync   # web build + copy into android/ and ios/
pnpm --filter @skaitch/survey android    # opens Android Studio (Android SDK required)
pnpm --filter @skaitch/survey ios        # opens Xcode (macOS required)
```

The `android/` and `ios/` folders are versioned; `dist/` is not.

## Storage

Surveys are saved to IndexedDB on every edit, with their format version, and migrated when read. Photos are stored apart, re-encoded without EXIF (ADR 0010). Export goes through the phone's share sheet (Filesystem + Share) or a download in a browser.

## Sending to skAItch

Optional. In skAItch, a storey's Survey tab › "Pair a phone" creates a pairing key; paste it in the app (Export › Pair with skAItch). The key only allows sending surveys to that account and can be revoked from skAItch.

## Signature of the released APK

Android only accepts an update signed with the key of the installed app. The release workflow signs every APK with one permanent key, from the secrets `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`, and fails if the certificate is another. The key itself is never committed; losing it means every user must uninstall the app once, which deletes their surveys. That was the case up to v0.17.2, whose APKs were each signed with a throwaway key.

Local builds keep the machine's debug key, so they cannot update an app installed from a release, nor the reverse.

## Room capture trial (ADR 0024)

Debug builds on ARCore phones show "Film the room (trial)" in a room's sheet. It checks one thing: whether the alignment on two corners holds without LiDAR.

1. Draw a room and measure it until its checks sheet says the shape is determined by the measurements; type its ceiling height. Otherwise wrong lines may come from the drawing. Pick two corners as far apart as possible, each visible on the floor or on the ceiling (often the only one in a kitchen). Some floor must be visible somewhere. Aiming at the ceiling relies on the ceiling height, assumed when it was not typed. When the plan is resolved, its distance between the two corners gives the height of the phone, and the floor ARCore detects only confirms it (shiny tiles can put it 30 cm too low); the aimed distance therefore no longer judges the aim. Where it is lowered or has a cornice, aim at the floor.
2. Baseline: aim at both corners, take an image or two on the spot, then aim at the first corner again. The "drift" found is mostly aiming error.
   Once both corners are aimed at, each wall is drawn in its own colour (the same on the small plan) with its name, a mark every metre, and its doors and windows: the window's outline falling on the real window is the quickest check. Pinch or tap the zoom button to aim precisely; it changes the display only, never the saved images. Its lowest value (about 0.8× on a tall screen) shows the whole saved picture, whose sides are cut off at 1×; while filming it goes down to 0.5× to leave room for the tiles. ARCore gives no access to the ultra-wide lens.
3. Film slowly, all the way round. Walls, floor and ceiling are cut into tiles of about a metre: dark until filmed from less than 3 m and not too sideways, then shown with their own picture around the live one. Never film the ceiling alone: with the top of the walls in view, a third of its tiles is enough. Plain surfaces make tracking lose its position: images taken from then on wait, and are placed once ARCore recognises somewhere already filmed (or once you confirm the lines). Finish lists what is missing without blocking, then Save ends the trial. Before saving, tap Drift to aim at the first corner again to measure drift.
4. Repeat in a furnished room, one with plain white walls, and one that is dim.
5. Copy the trials to a folder outside the repository and report on them (Node 22.18 or later):

```bash
node apps/survey/scripts/capture-report.mjs --pull ~/survey-trials
```

Each trial gets a `report.html`: aimed distance against the plan, drift, tracking losses, and the room's edges drawn over every image with the walls it is said to show. The lines should follow the real corners.

Judge mainly by the corners that were **not** aimed at, and by the wall names. A low drift alone proves little: tracking can correct itself on returning to a known place and hide errors made across the room.

The projection uses the room as drawn, so a wrong cote also shifts the lines. The alignment maths exists twice, in `packages/core/src/survey/capture.ts` and `CaptureMath.java`; both have tests on the same case.

A capture is attached to its room (format 10: a reference; its files stay in the app's private storage until it is deleted there, or its room or survey is). "Send to skAItch" transfers it with the survey to skAItch Desktop, file by file, and only what Desktop lacks (ADR 0025). The exported file and the web leave captures out.

The [notice Google requires](https://developers.google.com/ar/develop/privacy-requirements) for apps using ARCore (`ArCoreNotice.tsx`) is a screen that opens by itself once, on the first launch where filming is available, then from the app settings.

Before this leaves debug builds: the other texts of the capture in the languages besides French and English.
