# mine for Android

The app that shows the pages your agent makes for your phone. It's native Kotlin and Jetpack Compose, under 2 MB, and you install it once: pages arrive from mine on your computer and show straight away.

How pages, events and the link work is written down in [`../spec/mine-mobile.md`](../spec/mine-mobile.md).

## Using it

1. In mine on your computer, say "connect my phone", or turn it on in Settings, Phone.
2. Open mine on your phone, on the same Wi-Fi, and tap your computer.
3. Check both show the same code, and click Connect on the computer.
4. Ask mine for something on your phone: "put a button on my phone that starts my focus timer".

To send something to the computer, share it to mine from any app: a screenshot, photos, a PDF. A card there asks whether to put it on your message or save it.

Windows may ask whether mine can use the network the first time. It has to be allowed on private networks. If your network keeps devices apart (guest Wi-Fi often does), the two can't find each other.

## Building it

You need JDK 17 and the Android SDK (Android Studio brings both).

```
cd android
./gradlew :app:assembleRelease
adb install -r app/build/outputs/apk/release/app-release.apk
```

Release builds are signed with the debug key for now, so they're for your own phone, not a store. `./gradlew :app:testDebugUnitTest` runs the tests.

## How it fits together

```
app/src/main/java/computer/mine/android/
  Mine.kt           what the app knows (the computer, pages, data, what's on screen) and what actions do
  Disk.kt           all of that kept on the phone, so it opens full
  Outbox.kt         what was shared to mine from another app, on its way to the computer
  Pictures.kt       pictures a page shows, fetched over the link and kept
  link/             finding the computer, the handshake, and staying connected
  page/Page.kt      a page as the phone holds it
  page/Expr.kt      the {{ }} language
  page/PageView.kt  draws a page: one branch for each part
  ui/               mine's look, the button, and the app's own screens
```

- The `{{ }}` language is written twice, here and in `../desktop/src/shared/expr.ts`. Both are tested on the same cases, in `../spec/mobile-expressions.json`. Change all three together.
- A new part or action goes in `NODES` or `ACTIONS` in `../desktop/src/shared/mobile.ts` (which checks it and tells agents about it) and in `PageView.kt` or `Mine.act` here. A phone that hasn't been updated shows a line saying so in its place.
- The app holds no feature of its own. A part is something many pages could use; anything particular is made in a page, from parts, motion (`scaleY`, `opacity` and the rest) and `clock`.
- A value is read where it's drawn, so a change redraws that one thing. A page that scrolls is a lazy list, and so is a list on it. Keep it that way: it's why a thousand rows scroll smoothly.
