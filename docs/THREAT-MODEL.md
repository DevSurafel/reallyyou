# Threat model

## What ReallyYou can and cannot prove

**It can prove** that the phone you paired with signed "yes" to this exact request before it expired and, on phones with secure hardware, that someone unlocked the key with a fingerprint, face or the screen lock.

**It cannot prove** that the person was calm, free and well informed, that the request is a good idea, or that the person you paired with is who they said they were on the day you paired.

## Attackers

| Attacker | What they try | What stops them | What remains |
|---|---|---|---|
| Voice or video deepfake | Sounds like Bob and asks for money | Bob's own phone gets the question. The voice is never used as evidence | The victim must start a check |
| Caller-ID spoofing | Shows Bob's number | The number plays no part in a check | None known |
| Compromised messaging account | Writes from Bob's real WhatsApp or Telegram | The key is in Bob's phone, not in the account | Remote invites sent through that account: compare the code elsewhere |
| SIM swap | Takes over Bob's number | ReallyYou does not use phone numbers | The advice "call back on the saved number" fails during a SIM swap. Meet, or use another channel |
| Malicious relay | Reads, changes, replays, drops | Encryption, signatures, nonces, expiry. Tested in `relay/tests/test_end_to_end.py` and modelled in ProVerif | It can block checks, and it sees IP addresses, timing and push tokens |
| Network attacker | As above | HTTPS and end-to-end encryption | Can block |
| Someone in the middle of a remote pairing | Pairs with both sides | The safety code and commitment | People who press "same" without comparing, or who compare over a cloned voice |
| Push fatigue | Sends many requests until Bob gives in | At most 5 per contact in 10 minutes, a question that stays put, full details, "no" as large as "yes", an unlock for each answer | Someone who presses yes without reading |
| Social pressure ("just press yes") | Talks Bob into approving | The question names the amount and payee and says to press no if pushed | A convinced person can approve. This tool cannot prevent that |
| Thief with a locked phone | Answers as Bob | The key needs a fingerprint, face or PIN for every signature on Android 11+ and iOS | A thief who knows the PIN can answer, unless *Face or fingerprint only* is on. Tell your contacts to remove you, and pair again later |
| Thief who watched you type the PIN | Answers as Bob, or adds their own face first | *Face or fingerprint only*, off by default: the PIN does not open the key, and adding a face or fingerprint destroys it | A thief can make a new key with the PIN. Everyone is warned and nothing is confirmed until they pair again. Not yet tried on a physical phone |
| Stolen link secret | Reads messages, sends fake requests, computes words | Cannot make a confirmation: that needs the identity key | Pair again |

## Out of scope or only partly covered

- **A fully compromised, unlocked phone of the real person.** Malware with control of the screen could change what is shown before the person unlocks the key.
- **Coercion.** Someone forced to press yes will produce a valid yes. There is no duress code in version 1.
- **Android 10 and older.** The key opens for 10 seconds after unlocking, not for one signature.
- **Face or fingerprint only** protects against a PIN, not against force or a look-alike. Some phones have weak face unlock: Android refuses those for this key.
- **Devices without secure hardware.** Settings shows "Kept in software". The other side is not told: version 1 has no key attestation.
- **The org bot and the server SDK.** Their keys are files on a server. Whoever controls the server can send requests in its name and can lie to its own users about answers. They still cannot forge a contact's signature, and receipts can be checked elsewhere.
- **Slack and Telegram.** They see commands and results. An admin account that is taken over can start a pairing, but must also type the code from the approver's phone.

## Tests that must fail closed

| Case | Where |
|---|---|
| Replayed request or answer | `packages/core/test/device.test.ts`, `python/tests/test_device.py` |
| Expired request, late answer | same |
| Wrong key, stolen link secret, flipped answer | same |
| Tampered request fields | `spec/test-vectors/invalid-receipts.json`, run by both libraries |
| Key change | device tests, `app/__tests__/app.test.tsx` |
| Relay tampering, replay, reflection and loss | `relay/tests/test_end_to_end.py` |
| Changed payee after approval | `packages/server/test/server.test.ts`, `demo/e2e/demo.spec.ts` |

No outside party has audited this project yet.
