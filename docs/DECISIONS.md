# Decisions

One line each: the decision, why, and how to change it. Links are the documentation that was checked.

## Protocol

| Decision | Why | To change it |
|---|---|---|
| JSON with RFC 8785, not CBOR | Receipts are read by people; mobile signing APIs take text; stable libraries exist | New protocol version |
| P-256 on phones, Ed25519 on servers; everyone verifies both | [Secure Enclave](https://developer.apple.com/documentation/security/protecting-keys-with-the-secure-enclave) holds only P-256; [StrongBox](https://developer.android.com/privacy-and-security/keystore) lists P-256 | `SigAlg` in core, spec 2.3 |
| Request signed only by the asked side; the asker is authenticated by encryption | A biometric prompt before every check would slow down a frightened person | New protocol version |
| Fresh X25519 key for each pairing, no ratchet | Links stay independent and the protocol stays small. Cost: no forward secrecy | New protocol version |
| Both people always confirm the safety code, also after a QR scan | One tap that also catches a photographed QR code | `confirm_code` status in `device.ts` |
| Nine-digit code with a commitment | Easy to read aloud; one guess in 10^9 per attempt | Spec 4.2 |
| 3 words, 60-second step, one step of tolerance | 33 bits, short enough to read on a call | `words.ts`, spec 7 |
| The app never shows the words it expects; the user types what they hear | Removes the "victim speaks first" failure completely | `WordsScreen` |
| Blobs always 2088 bytes | Length reveals nothing | Spec 6.1 |
| Backup opens with 12 random BIP-39 words, not a password | No weak passwords, and no slow password hashing on old phones | `exportBackup` in core |
| Added `bank_detail_change` and `other` request types | The policies in the brief need the first; free-text checks need the second | Spec 5.1 |
| ProVerif, not Tamarin | Fully automatic for this stateless protocol | `spec/formal/` |
| `@noble` for P-256, SHA-256 and HKDF, libsodium for the rest | `libsodium-wrappers` has no P-256, HKDF or SHA-256 function in its standard build | `crypto.ts` |

## Relay

| Decision | Why | To change it |
|---|---|---|
| Python, FastAPI and SQLite in one process | Your stack; one container; long-polling and rate limits stay in memory. Limit: one worker | Replace `store.py`, `limits.py` |
| Pushes carry **no** blob, only a fixed wake-up text | Apple and Google learn nothing; no iOS notification extension is needed; details never appear on a lock screen. This differs from "forwards encrypted blobs via APNs/FCM" in the brief | `push.py`; an iOS [service extension](https://developer.apple.com/documentation/usernotifications/modifying-content-in-newly-delivered-notifications) would be needed |
| Open mailbox creation, limited by IP address | No accounts | `RELAY_MAILBOXES_PER_HOUR` |
| Direct APNs and FCM, not the Expo push service | One party fewer sees tokens and timing. [Expo guide](https://docs.expo.dev/push-notifications/sending-notifications-custom/), [APNs requests](https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns), [APNs tokens](https://developer.apple.com/documentation/usernotifications/establishing-a-token-based-connection-to-apns) | `push.py` |

## App

| Decision | Why | To change it |
|---|---|---|
| Own small native module for the identity key | The npm libraries found were beta, RSA-only or little used. The module only calls platform keystore APIs | `app/modules/reallyyou-keys` |
| A screen lock is required | Without one the key could not be protected | `isDeviceSecure` check |
| **Call screening skipped** | [CallScreeningService](https://developer.android.com/reference/android/telecom/CallScreeningService) gives an app the number but not the caller's name, so "Bob's name from another number" cannot be detected | Revisit if Android adds it |
| No call inspection on iOS | Not offered to apps | None |
| Push permission is asked after the first person is added | The reason is obvious then | `session.tsx` |
| Maestro, not Detox | Tests the unmodified release APK and can type into the system's PIN screen | `app/.maestro` |
| Small in-app navigation, no library | 17 plain screens | `nav.tsx` |
| Amharic and Afaan Oromo files hold empty strings | Machine translations of safety text could mislead. Empty strings show English | `app/src/strings` |
| Browser build is a labelled preview | Useful for development; it has no secure key storage | `*.web.ts` |
| App IDs `org.reallyyou.app` | Placeholder that must be settled before the first store upload | `app.config.ts` |

## Org mode and SDK

| Decision | Why | To change it |
|---|---|---|
| The bot is its own ReallyYou device and shows the requester's name as a field | Requesters need no app. The bot vouches for who asked | `service.py` |
| An admin must type the safety code | A stolen Slack account alone cannot enrol a fake CFO | `_confirm` |
| All matching rules apply, any "no" ends the request, requesters cannot approve their own | Strictest reading | `policy.py`, `_decide` |
| A policy with payment rules must say what happens to other currencies | Otherwise a payment in another currency would skip every check | `other_currencies` |
| Slack over HTTP with signed requests | [Slash commands](https://docs.slack.dev/interactivity/implementing-slash-commands), [manifest](https://docs.slack.dev/reference/app-manifest), [signatures](https://docs.slack.dev/authentication/verifying-requests-from-slack) | `slack.py` |
| Telegram by long polling with an allow list | No public address needed; anyone can write to a bot. [Bot API](https://core.telegram.org/bots/api), [bots cannot write first](https://core.telegram.org/bots) | `telegram.py` |
| The SDK is a server package plus a button | A browser result can be faked, so the server checks and consumes each confirmation once | `packages/server` |

## Project

| Decision | Why | To change it |
|---|---|---|
| Spec CC BY 4.0; core, server SDK and widget Apache-2.0; app, relay, org and demo AGPL-3.0 | Banks can adopt the libraries; hosted versions stay open | `LICENSES.md` |
| All phases on one branch (`phase-1`), merged by pull request when CI is green | One person's review; the commits separate the phases | None |
| iOS builds run only when native iOS code or the config changes | macOS minutes cost more on private repositories | `ios.yml` |
