# The ReallyYou Protocol, version 1

Status: draft. Author: Surafel Diriba. Licence: CC BY 4.0.

## 1. Introduction

ReallyYou lets one person (the asker) find out whether another person (the asked) approved **one exact request**, using a phone that the two paired beforehand. The answer is a signature over a hash of the request, so it cannot be moved to a different amount, payee or moment.

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119 and RFC 8174.

### 1.1 Terminology

- **Device**: one installation, identified by one identity key.
- **Link**: the relationship between two paired devices.
- **Asker** / **asked**: the device that starts a check, and the device that answers it.
- **Relay**: an untrusted store-and-forward server. It holds mailboxes and sends wake-up pushes.
- **Mailbox**: a random 32-byte address on a relay. Knowing it allows sending. Reading needs a separate token.

### 1.2 What a confirmation means

"Confirmed" means: the private key held by the paired device signed "yes" to exactly this request, before it expired. On a phone with a hardware keystore, using that key takes the owner's fingerprint, face or screen lock. It does not mean the person was not deceived or coerced, or that the request is wise.

## 2. Conventions

### 2.1 Encoding

- Byte strings are base64url without padding (RFC 4648 section 5). Decoders MUST reject padding, other alphabets and non-zero trailing bits.
- Structured data is JSON containing only objects, strings and integers in the range ±(2^53 − 1).
- `JCS(x)` is the RFC 8785 canonical form. A received message MUST be byte-for-byte canonical, which also rules out duplicate keys.
- Objects MUST contain exactly the fields listed here. Receivers MUST reject missing and unknown fields.
- Times are Unix seconds.

JSON was chosen over CBOR because receipts are read by banks and police, because RFC 8785 is stable and implemented in the languages needed, and because a signed message that is text can be passed unchanged to every mobile signing API.

### 2.2 Labels and hashes

```
LABEL(name)   = "reallyyou/v1/" || name || 0x0A
HASH(name, s) = base64url(SHA-256(LABEL(name) || UTF8(s)))
KDF(ikm, salt, name, suffix, n) = HKDF-SHA256(ikm, salt, info = LABEL(name) || suffix, n)      RFC 5869
```

### 2.3 Algorithms

| Purpose | Algorithm |
|---|---|
| Identity signature | `p256`: ECDSA P-256 with SHA-256, or `ed25519`: RFC 8032 |
| Key agreement | X25519 (RFC 7748). An all-zero result MUST be rejected |
| Link messages | XChaCha20-Poly1305 (libsodium IETF variant), random 24-byte nonce |
| Messages before a link exists | libsodium sealed box (`crypto_box_seal`) |
| Hash, KDF, MAC | SHA-256, HKDF-SHA256, HMAC-SHA256 |

Every implementation MUST verify both signature algorithms. A phone SHOULD use `p256`, because that is what phone hardware offers: Apple's Secure Enclave holds only NIST P-256 elliptic curve keys, and Android's StrongBox list includes ECDSA P-256 but not Ed25519. Servers and bots SHOULD use `ed25519`.

`p256` signatures are 64 bytes, `r || s`, with `s ≤ n/2`. Signers MUST normalise `s`, and verifiers MUST reject a high `s`, so that each signature has one encoding.

## 3. Keys

- **Identity key** `ik = {"alg", "pk"}`. `pk` is a 33-byte compressed SEC1 point (`p256`) or 32 bytes (`ed25519`). One per device, generated on the device and never exported. Implementations MUST reject invalid points and small-order Ed25519 points.
- **Fingerprint** `FP(ik) = HASH("fingerprint", alg || 0x0A || pk)`.
- **Encryption key** `ek`: X25519, fresh for every pairing, held in software. It must be usable without a prompt, because the phone decrypts a request before showing it.

## 4. Pairing

The offerer shows a QR code (`in_person`) or sends a link (`remote`). The acceptor replies through the relay.

```
Offerer                                             Acceptor
  pick ek_A, na, ps
  offer ------------ QR code or invite link ------>
                                                    pick ek_B, nb
        <----- sealed to ek_A: accept, sig_B ------
  check sig_B and offer_hash
        ------ sealed to ek_B: confirm, sig_A ---->
                                                    check sig_A, accept_hash, commitment
  both show the safety code; people compare it; only then is the link verified
```

### 4.1 Messages

**Offer**: `{v:1, t:"pair_offer", mode, ik, ek, relay, mailbox, commit, ps, expires_at}`
`commit = HASH("pair-commit", na)`, where `na` is the base64url text of 32 random bytes. `ps` is 32 random bytes. It expires after 10 minutes (`in_person`) or 24 hours (`remote`), and MUST be used at most once.
As a URI: `reallyyou://pair?o=` || base64url(JCS(offer)).

**Accept**: `{v:1, t:"pair_accept", offer_hash, ik, ek, relay, mailbox, nb}`
`offer_hash = HASH("pair-offer", JCS(offer))`. Signed over `LABEL("pair-accept") || JCS(accept)`.

**Confirm**: `{v:1, t:"pair_confirm", accept_hash, na}`
`accept_hash = HASH("pair-accept", JCS(accept))`. Signed over `LABEL("pair-confirm") || JCS(confirm)`.

Accept and confirm travel as `{t, body, sig}` in a sealed box. The offerer MUST check that `offer_hash` matches its own offer. In person, `ps` never leaves the QR code, so only someone who saw it can produce the right hash. The acceptor MUST check `HASH("pair-commit", na) = commit`.

### 4.2 Derivation

```
transcript  = HASH("pair-transcript", JCS({accept_hash, na, offer_hash}))
th          = the 32 bytes of transcript
link_secret = KDF(X25519(ek_mine, ek_theirs), th, "link-secret", "", 32)
link_id     = KDF(link_secret, "", "link-id", "", 16)
safety_code = big-endian integer of KDF(th, "", "safety-code", "", 8) mod 10^9, nine digits, shown as "123 456 789"
message_key(sender) = KDF(link_secret, "", "message-key", FP(sender), 32)
words_key(speaker)  = KDF(link_secret, "", "words-key", FP(speaker), 32)
```

### 4.3 The safety code

A link MUST NOT be used until its owner confirms that both screens show the same safety code.

The commitment stops someone in the middle from searching for a matching code. They must fix `na` towards the acceptor before seeing `nb`, and fix `nb` towards the offerer before seeing `na`, so they get one guess in 10^9 for each attempt.

For a remote pairing, the people MUST compare the code over a different channel from the one that carried the invite, preferably face to face or on a call that one of them places to a saved number. A cloned voice can read out a code, so remote links are weaker and MUST be shown as remote.

### 4.4 Key changes

A device that pairs again under an existing contact's name with a different identity key MUST be presented as a changed key. The old link stays until the new one is verified.

A device restored from backup, or whose identity key was lost, has a new identity key. It sends each old contact `{t:"key_change", link_id, new_ik}` in a sealed box to that contact's old `ek`. The receiver MUST mark the link unverified and MUST NOT trust `new_ik`. This message is unauthenticated on purpose: the worst a forger who knows `link_id` can do is make people pair again.

## 5. Checks

### 5.1 Request

`{v:1, t:"request", type, fields, channel, asker, asked, nonce, created_at, expires_at}`

- `asker` and `asked` are fingerprints. `nonce` is 32 random bytes.
- `expires_at - created_at` is 600 by default, and between 1 and 3600.
- `channel`: `phone_call`, `video_call`, `whatsapp`, `telegram`, `sms`, `email`, `slack`, `in_person`, `web` or `other`.

| `type` | Required fields |
|---|---|
| `money_transfer` | `amount`, `currency`, `payee` |
| `share_code` | none |
| `access_change` | `target` |
| `bank_detail_change` | `payee`, `new_details` |
| `presence` ("is this you contacting me right now?") | none |
| `other` | `detail` |

Any type MAY carry `reason` and `requested_by`. All fields are strings.

- `amount`: `(0|[1-9][0-9]{0,14})(\.[0-9]{1,8})?` in ASCII digits, not zero. `currency`: 3 to 5 capital letters.
- Limits in UTF-8 bytes: `payee`, `target`, `new_details` 200; `detail`, `reason` 300; `requested_by` 100.
- Text MUST NOT be empty, start or end with white space, or contain U+0000–001F, U+007F–009F, U+200B, U+200E–200F, U+2028–202E, U+2060–2069 or U+FEFF. These can make the screen differ from what is signed.

`request_hash = HASH("request", JCS(request))`

### 5.2 Answer

`{v:1, t:"answer", request_hash, answer:"yes"|"no", asker, asked, answered_at}`, signed by the asked device over `LABEL("answer") || JCS(answer)`.

### 5.3 Rules for the asked device

1. Accept requests only on a verified link, where `asker` is the contact and `asked` is this device.
2. Reject a request if `now >= expires_at` or `created_at > now + 120`. Check again just before signing.
3. Remember each `request_hash` until it expires, and ignore repeats.
4. Show at most 5 requests per contact in any 10 minutes.
5. Show every field, and the contact's name as saved on this device. Never show a name taken from the message as the contact's identity.
6. Give "No, that's not me" the same prominence as "Yes".
7. Require user verification for the signature where the platform supports it.

### 5.4 Rules for the asker

Show **confirmed** only if all of these hold. Otherwise show denied (a valid "no") or no answer.

1. The answer arrived on the link the request was sent on, and the check is still open.
2. `now < expires_at`, by the asker's own clock.
3. The signature verifies under the identity key pinned at pairing.
4. `request_hash` equals the hash of the asker's own stored copy of the request.
5. `asker`, `asked` and `answer` are as expected.

Silence, errors and late answers MUST NOT be shown as confirmation. The app SHOULD then tell the asker to call back on a saved number.

### 5.5 Impersonation report

`{t:"impersonation_report", request_hash, at}` tells the asker that someone keeps using the asked person's name. It is not an answer.

## 6. Transport

### 6.1 Blobs

Every blob is exactly **2088 bytes**. Plaintext is `JCS(message)`, padded with ISO/IEC 7816-4 padding (`sodium_pad`).

- Link messages: padded to 2048 bytes; `blob = nonce(24) || XChaCha20-Poly1305(key = message_key(sender), ad = LABEL("message") || link_id)`. Messages: `{t:"check_request", request}`, `{t:"check_answer", answer, sig}` and the impersonation report.
- Sealed messages: padded to 2040 bytes; `blob = crypto_box_seal(...)`.

A receiver tries its links, then its open pairings. A blob that fits none is dropped.

### 6.2 Relay API

| Method and path | Auth | Effect |
|---|---|---|
| `POST /v1/mailboxes` | none | Returns `{mailbox, token}` |
| `DELETE /v1/mailboxes/{mailbox}` | token | Deletes the mailbox and its messages |
| `PUT /v1/mailboxes/{mailbox}/push` | token | Sets `{platform: "apns" \| "apns_sandbox" \| "fcm", token}` |
| `DELETE /v1/mailboxes/{mailbox}/push` | token | Removes it |
| `POST /v1/mailboxes/{mailbox}/messages` | none | Stores `{blob}`, sends a wake-up push |
| `GET /v1/mailboxes/{mailbox}/messages?wait=0..25` | token | Returns `{messages: [{id, blob}]}`, waiting for one if asked |
| `DELETE /v1/mailboxes/{mailbox}/messages/{id}` | token | Acknowledges and deletes |

The token goes in `Authorization: Bearer`. A relay MUST reject blobs of any other size, MUST delete messages on acknowledgement and after at most 24 hours, and MUST store only a hash of the token. The push MUST NOT contain the blob or anything about it: it is the same text every time. The receiver saves its state before acknowledging.

## 7. Offline words

For when there is no internet. The asked person reads three words; the asker's app checks them.

```
T     = floor(now / step)                                  step = 60
bits  = first 40 bits of HMAC-SHA256(words_key(speaker), T as 8 bytes big-endian)
word i (i = 0, 1, 2) = BIP-39 English word number (bits >> (29 - 11 i)) & 2047
```

A checker accepts T−1, T and T+1. Three words carry 33 bits. Because `speaker` is in the key, one side's words cannot be reflected back as the other's. Signet uses direction-aware words for the same reason.

The asker's app MUST NOT display the expected words. It MUST ask the user to have the other person speak first and to type what they hear. This prevents the known safe-word failure where the victim says it first.

Words prove knowledge of the link secret now. They say nothing about a request, and an attacker who has the real person on another line can relay them. Apps MUST present them as weaker than a check.

## 8. Receipts

`{v:1, t:"receipt", request, answer, sig, asked_key, received_at}`

A verifier repeats section 5.4 using only the receipt, and requires `received_at < request.expires_at`. `received_at` is the asker's own statement and is not signed by the other side. A receipt proves which key signed. Who holds that key is known only from the pairing.

## 9. Versioning

`v` and every label name the version. A receiver MUST reject versions it does not know. A new version uses new labels, so signatures and keys never carry over. Unknown request types are rejected, so new ones need a new version.

## 10. Security considerations

- **Relay.** It can drop, delay, reorder and replay, but not read or alter. Everything it does ends in "no answer". It sees IP addresses, timing, push tokens and which mailbox receives. It is not anonymous, and it can guess that two mailboxes are talking from timing.
- **Leaked link secret.** An attacker can read messages on that link and send fake requests, and can compute words. They cannot produce a confirmation, because answers need the identity key. `spec/formal/link_secret_leak.pv` checks this.
- **No forward secrecy.** `link_secret` is static. Someone who records relay traffic and later takes the secret from a device can read old requests. A ratchet was left out of version 1 to keep it easy to implement.
- **Stolen phone.** The fingerprint, face or PIN is the barrier. Someone who knows the PIN can answer.
- **Coercion and deception.** A signature shows that the person approved, not that they were free or well informed.
- **Pressure to press yes.** See rules 4 to 6 in section 5.3.
- **Clocks.** A wrong clock causes refusals, not false confirmations: the asker relies on its own clock and nonce.
- **Backups.** They MUST NOT contain the identity key or link secrets.

## 11. Test vectors and formal model

[`test-vectors/`](test-vectors/README.md) covers every derivation and message type. [`formal/`](formal/README.md) has ProVerif models of pairing and checks.

## 12. References

RFC 2119, RFC 4648, RFC 5869, RFC 7748, RFC 8032, RFC 8174, RFC 8785; [libsodium sealed boxes](https://doc.libsodium.org/public-key_cryptography/sealed_boxes); [BIP-39](https://github.com/bitcoin/bips/blob/master/bip-0039.mediawiki); [Signet](https://f-droid.org/en/packages/dev.digitalgrease.signet/).
