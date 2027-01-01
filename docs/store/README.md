# Store listing drafts

Not submitted. **Before submitting:** settle the app ID, set the production relay, publish a [privacy policy](../PRIVACY.md) for the relay you run at a public address, and make screenshots on real devices.

## Shared text

**Name:** ReallyYou
**Subtitle (30):** Confirm the request, not voice
**Short description (80):** Someone asks for money? Check with the real person, on their own phone.

**Full description**

> A call sounds like family and asks for money. Is it really them?
>
> Tap "Check someone", enter what is being asked, and the real person gets the question on their own phone. They see the exact amount and account, unlock their phone and answer.
>
> GREEN: they confirmed exactly this request.
> RED: it is not them. Hang up.
> GREY: no answer. That is not a yes.
>
> • No account and no phone number
> • Simple mode with two large buttons
> • Nothing to say aloud, so nothing for a scammer to overhear
> • Signed receipts you can give to your bank or the police
> • Offline words for when there is no internet
> • No analytics. Messages are end-to-end encrypted
> • Open source and an open protocol
>
> You and the people you want to check need ReallyYou, and must pair beforehand. Do it now, while everyone is together.
>
> ReallyYou cannot tell whether someone was pressured into saying yes, and it does not replace your bank's fraud line.

**Keywords (App Store):** scam,deepfake,fraud,verify,family,elderly,voice clone,impersonation,safety

## Apple App Store

- Category: Utilities. Age rating: 4+.
- Privacy label: the relay handles a push token and a random mailbox address to deliver messages. Declare them as *Identifiers, not linked to identity, not used for tracking*. Check Apple's current definitions when submitting.
- Encryption: the app uses only standard algorithms, and `ITSAppUsesNonExemptEncryption` is set to `false`. **Confirm that this exemption applies to you before submitting.** This is a legal statement by the publisher.
- Review notes: explain that two devices are needed. Attach a video, and offer a scripted second device.

## Google Play

- Category: Tools. Declare the camera for scanning pairing codes.
- Data safety: device identifiers (push token), for app functionality, encrypted in transit, deletable in the app.

## F-Droid

Blocked today: the app contains `expo-notifications`, which includes the proprietary Firebase client. It needs a build without it, for example with UnifiedPush or the open-app connection only. Draft metadata for that build: [`org.reallyyou.app.yml`](org.reallyyou.app.yml).
