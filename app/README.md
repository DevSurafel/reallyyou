# ReallyYou app

React Native with Expo SDK 58, for Android and iOS. Licence: AGPL-3.0. It uses a native module, so real use needs a development build. Expo Go works as an insecure preview only: a software key, no Face ID or PIN, no push.

```sh
npm ci && npm run build -w @reallyyou/core
cd relay && docker compose up -d && cd ../app
REALLYYOU_RELAY_URL=http://10.0.2.2:8080 npx expo run:android    # emulator
npx expo run:ios                                                  # needs a Mac
```

To look at it on a phone with Expo Go, use an address the phone can reach (your computer's IP):

```sh
uvicorn --factory relay.app:create_app --host 0.0.0.0 --port 8090      # main folder
REALLYYOU_RELAY_URL=http://<your IP>:8090 npx expo start --go --clear  # app folder
```

| Variable | Meaning |
|---|---|
| `REALLYYOU_RELAY_URL` | Default relay, fixed at build time. **Set your HTTPS relay for any real build** |
| `REALLYYOU_APNS` | `apns` for TestFlight and App Store builds, `apns_sandbox` (default) for development |
| `REALLYYOU_TIMING` | `1` logs step times. For tests |

Put `google-services.json` in this folder to turn on Android push. Git ignores it.

## Tests

- `npx jest`: every flow, with a scripted second phone and an in-memory relay.
- `e2e/run.sh`: the release APK on an emulator with a real relay and a scripted second phone, including the system PIN prompt. Runs in CI (`android.yml`).

## Where things are

| Path | What |
|---|---|
| `src/screens` | Screens |
| `src/session.tsx` | Device state, long-polling, notifications |
| `src/platform` | Keystore, encrypted storage, push, files. `.web.ts` files are the browser preview |
| `modules/reallyyou-keys` | Kotlin and Swift: the identity key |
| `src/strings` | Text. `am.json` and `om.json` are empty stubs that need native review |

## Platform limits

- **Both:** without push set up, or with notifications off, a check arrives only while the app is open.
- **iOS:** apps cannot see calls, so the app cannot suggest a check during one.
- **Android:** a call-screening app gets the number but not the caller's name, so "Bob's name from a different number" cannot be detected. The feature was skipped.
- **Android 10 and older:** the key opens for 10 seconds after unlocking, not for one signature.
- **Face or fingerprint only** (Settings): the PIN no longer opens the key, and adding a face or fingerprint destroys it. Turning it on or off makes a new key. It compiles and the app logic is tested, but it has not been tried on a physical phone.
- Removing the screen lock destroys the key. You then pair with everyone again.

## Backup and restore

A backup holds contact names and receipts, encrypted with 12 random words. It never holds the identity key or link secrets. After a restore the phone has a new key, all contacts are unverified on both sides, and each must be paired again.
