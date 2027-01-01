<p align="center"><img src="docs/images/banner.png" alt="ReallyYou. Don't trust the voice. Confirm the request. Two phones: on a green one Mum confirmed this exact request, on a red one Mum says this is not them"></p>

<h1 align="center">ReallyYou</h1>

<p align="center">
  <a href="https://github.com/DevSurafel/reallyyou/actions/workflows/ci.yml"><img src="https://github.com/DevSurafel/reallyyou/actions/workflows/ci.yml/badge.svg?branch=main" alt="Tests"></a>
  <a href="https://github.com/DevSurafel/reallyyou/actions/workflows/android.yml"><img src="https://github.com/DevSurafel/reallyyou/actions/workflows/android.yml/badge.svg?branch=main" alt="Android emulator test"></a>
  <a href="https://github.com/DevSurafel/reallyyou/actions/workflows/ios.yml"><img src="https://github.com/DevSurafel/reallyyou/actions/workflows/ios.yml/badge.svg?branch=main" alt="iOS build"></a>
  <a href="https://github.com/DevSurafel/reallyyou/actions/workflows/formal.yml"><img src="https://github.com/DevSurafel/reallyyou/actions/workflows/formal.yml/badge.svg?branch=main" alt="Formal proofs"></a>
</p>

<p align="center">
  <a href="#try-it">Try it</a> &nbsp;|&nbsp;
  <a href="#how-a-check-works">How it works</a> &nbsp;|&nbsp;
  <a href="spec/reallyyou-protocol.md">Protocol</a> &nbsp;|&nbsp;
  <a href="docs/THREAT-MODEL.md">Threat model</a> &nbsp;|&nbsp;
  <a href="#limitations">Limitations</a>
</p>

Someone calls. It sounds like your son, or your CEO, and they need money now. ReallyYou asks the real person, on their own phone: *"Are you asking Alice to send 2,500 USD to account ending 4471, for rent?"* You see a green tick only if they unlock their phone and say yes to **exactly that**.

It is an open protocol, with apps for families, a self-hosted bot for small teams, and an SDK for developers.

> **Status: 0.1, not audited, not in any app store.** The protocol, libraries, relay, app, bots and SDK work and are tested. Not tested yet: push delivery, Face ID and the Secure Enclave on a physical iPhone, a physical Android phone, and real Slack and Telegram workspaces. See [Limitations](#limitations).

| You ask | Their phone asks them | They said yes | They said no |
|---|---|---|---|
| ![Form with amount and payee](docs/screenshots/form.png) | ![Question with No and Yes side by side](docs/screenshots/incoming.png) | ![Green result with a tick](docs/screenshots/confirmed.png) | ![Red result with a cross](docs/screenshots/denied.png) |

*Real screens from the Android emulator.*

## The problem

- The FBI advises families to [agree on a secret word](https://www.ic3.gov/PSA/2024/PSA241203), because AI-cloned voices are used for fraud.
- In February 2026, a message that seemed to come from the group's CEO and a call with a cloned lawyer's voice led to about €95 million being moved at the Italian bank Fideuram. In 2024, a finance worker at Arup made 15 transfers worth about US$25 million after a deepfake video call. Both are described by [SANS](https://www.sans.org/blog/ceo-phone-your-deepfake-verification-checklist-holiday-season), whose advice is to verify through a channel **you** choose.

### Why not just a safe word?

Agree on one anyway. It costs nothing. But:

1. **Frightened people say it first.** The head of the Identity Theft Resource Center told [CBS News](https://www.cbsnews.com/news/elder-scams-family-safe-word) this has already happened: the victim offers the word to the caller.
2. **It proves who, not what.** A real son with a hijacked chat, or a real CEO on a bad line, does not confirm an account number.

With ReallyYou the person being asked for money starts the check, and there is nothing to say aloud.

## How a check works

```mermaid
sequenceDiagram
    participant S as Caller ("it's Bob!")
    participant A as Alice's phone
    participant R as Relay (sees only encrypted blobs)
    participant B as Bob's own phone
    S->>A: "Send 2,500 USD to 4471, quickly"
    Note over A: Alice taps Check someone, Bob,<br/>and enters the amount and account
    A->>R: encrypted request
    R->>B: wake-up push, then the encrypted request
    Note over B: Shows every detail.<br/>No and Yes, same size
    B->>B: fingerprint, face or PIN unlocks the key
    B->>R: signature over the hash of this exact request
    R->>A: encrypted answer
    Note over A: ✅ confirmed · ⛔ not him · ⏳ no answer is never a yes
```

The two phones pair once, by QR code in person or by a link plus a safety code. The identity key is made in the phone's keystore and never leaves it. No account, no phone number. Without internet, three [rotating words](spec/reallyyou-protocol.md#7-offline-words) are a weaker fallback: the app always has the **other** person speak first.

## Try it

You need Node.js 22 and either Docker or Python 3.11+.

```sh
git clone https://github.com/DevSurafel/reallyyou && cd reallyyou
npm ci && npm run build
(cd relay && docker compose up -d)
npm start -w @reallyyou/demo      # http://127.0.0.1:8200: a marketplace and a simulated phone
```

Without Docker, or when port 8080 is taken, run the relay with Python in one terminal and point the demo at it in another:

```sh
pip install ./relay && uvicorn --factory relay.app:create_app --port 8090
RELAY_URL=http://127.0.0.1:8090 npm start -w @reallyyou/demo
```

To see the app itself, [open it in Expo Go](app/README.md). That is a preview with a software key, not for real use.

| Part | For | |
|---|---|---|
| [`app/`](app) | Families | Android and iOS app with a two-button simple mode |
| [`org/`](org) | Small teams | Slack command, Telegram bot, approval policies, CSV audit log |
| [`packages/server`](packages/server), [`packages/widget`](packages/widget), [`demo/`](demo) | Developers | "Verify with ReallyYou" for banks and marketplaces |
| [`packages/core`](packages/core), [`python/`](python) | Implementers | The protocol in TypeScript and Python |
| [`relay/`](relay) | Anyone who hosts | One container |
| [`spec/`](spec) | Everyone | [Protocol](spec/reallyyou-protocol.md), [test vectors](spec/test-vectors), [formal models](spec/formal) |

## Why you might trust it

- **Standard cryptography only:** P-256 or Ed25519 signatures, X25519, XChaCha20-Poly1305, HKDF, through libsodium, `@noble` and pyca/cryptography.
- **Formal model.** [ProVerif](spec/formal) proves, for any number of sessions and an attacker who runs the network and the relay, that every confirmation matches a separate approval of that exact request by the paired key, that pairing reaches the intended person, and that the link secret stays secret. Confirmations hold even if the link secret leaks. Two deliberately broken variants show that the model finds attacks. [What it does not cover](spec/formal/README.md#what-the-models-do-not-cover).
- **Shared test vectors**, passed by both libraries, including receipts that must be rejected.
- **[Threat model](docs/THREAT-MODEL.md)** that says what can still go wrong.

## Privacy

[In full](docs/PRIVACY.md). No analytics. No crash reports. No contacts or phone numbers uploaded. The relay stores fixed-size encrypted blobs for at most 24 hours. It does see IP addresses, push tokens and timing. Apple and Google see that a push was sent, with the same text every time.

## Limitations

- **Both people need the app**, or any app that implements the protocol, and must have paired before the call.
- **It cannot prove that someone was free or well informed.** A deceived or threatened person can still press yes.
- **Someone who knows your phone's PIN can answer as you**, unless you turn on *Face or fingerprint only*.
- **Without push set up, a check arrives only while the app is open.** The maintainer still has to create the Apple and Firebase accounts.
- **iOS:** the real build compiles in CI but has not run on an iPhone. The Expo Go preview, with a software key, has. iOS does not let apps see calls.
- **Android:** apps get a caller's number but not the name, so the planned "Bob is calling from a new number" hint was [not possible](docs/DECISIONS.md#app).
- **Languages:** English only so far. [Translations into any language](CONTRIBUTING.md) are welcome, by native speakers.
- No outside audit and no [usability study](eval/usability-protocol.md) yet. [Measured speed](eval/performance.md) covers machines, not people.

## Other tools, and how this differs

These are good tools, and some are better choices for you today.

| | Proves | Needs |
|---|---|---|
| [Signet](https://f-droid.org/en/packages/dev.digitalgrease.signet/) (AGPL-3.0, Android) | The person has the paired phone, by direction-aware rotating words | Same app, paired |
| [OurPhrase](https://github.com/zordor/ourphrase) (MPL-2.0, iOS), [Vouch](https://github.com/ericscalibur/Vouch), [TrustWord](https://trustword.app/), [Trust Onion](https://trustonion.io/), [Trusted Codes](https://trusted.codes/en/product), ShakeMyHand, Vouchd | As above, by shared rotating words | Same app, paired |
| [Android fake call detection](https://blog.google/security/android-fake-call-detection/) | A call that shows a contact's number really comes from their phone. Automatic | Both use Phone by Google, Android 12+ |
| Enterprise caller verification, for example [Persona Voice Attestation](https://helpnetsecurity.com/2026/12/18/persona-voice-attestation) | Identity, and increasingly intent | A business contract |
| **ReallyYou** | The paired phone approved **this exact request** | A ReallyYou-compatible app, paired |

Rotating words work without internet or a server, which is a real advantage. Signet's direction-aware words shaped our offline words. We would like these apps to be able to talk to each other: see [implementing the protocol](CONTRIBUTING.md#implement-the-protocol-in-your-app).

## Roadmap

Not built yet:

- Interoperability with other verification apps
- Bank integrations: confirm unusual transfers with the account owner's chosen contact
- A passkey-based web flow for people who cannot install the app, labelled as weaker
- Group checks: two family members must confirm
- Hardware keys (YubiKey over NFC) for executives
- Key attestation, so that the other side can see whether a key is in secure hardware

## Licence and author

Specification CC BY 4.0, libraries Apache-2.0, apps and relay AGPL-3.0: [details](LICENSES.md).

Made by Surafel Diriba ([GitHub](https://github.com/DevSurafel), [website](https://devsurafel.github.io)).
