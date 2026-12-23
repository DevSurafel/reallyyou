# Formal model

[ProVerif](https://bblanche.gitlabpages.inria.fr/proverif/) 2.05 models of pairing followed by checks, with any number of sessions and an attacker who controls the network, the relay and the push services.

ProVerif was chosen over Tamarin because it proves these properties without hand-written lemmas, handles unbounded sessions, and the protocol keeps no mutable state that would need Tamarin.

## Run

```sh
opam install proverif.2.05
spec/formal/run.sh              # all models; compares the results with expected/
spec/formal/run.sh pairing_qr   # one model
```

CI (`formal.yml`) does this on every change.

## Results

"Proved" is ProVerif's `is true`. "Attack found" is `is false`.

| Property | `pairing_qr` | `pairing_remote` | `link_secret_leak` |
|---|---|---|---|
| Every "confirmed" matches a **distinct** approval, by the paired identity key, of **that exact request** (authentication and no replay) | proved | proved | proved |
| Pairing ends with the intended person's key, on both sides | proved | proved | proved |
| The link secret stays secret | proved | proved | leaked on purpose |
| The relay cannot learn a request's content | proved | proved | not applicable |
| A request shown as coming from an honest contact was really sent by that contact | proved | proved | not applicable |
| Sanity: an honest check can finish | reachable | reachable | reachable |

- `pairing_qr`: in-person pairing. A and B also pair knowingly with devices the attacker runs.
- `pairing_remote`: the invite travels over the attacker's network, then the people compare the code.
- `link_secret_leak`: every link secret is published. Confirmations still cannot be forged.

Negative controls show that the models can find attacks:

| Model | Change | Result |
|---|---|---|
| `neg_remote_no_code` | nobody compares the safety code | attack found: someone in the middle owns both links |
| `neg_unbound_answer` | the asker does not compare the request hash | attack found: a "yes" confirms a request that was never approved |

Exact output: [`expected/`](expected/).

## What went wrong on the way

- The first draft modelled the sealed box as a second Diffie-Hellman and did not finish. It is now an abstract public-key encryption.
- In the first remote model, both sides waited for each other while comparing codes, so nothing after pairing could happen and its results were vacuous. The sanity query exposed this. The model was fixed and rerun.
- One query failed because the model did not log one kind of request as "asked". That was a mistake in the model, not the protocol.

No change to the protocol was needed.

## What the models do not cover

- They are symbolic: cryptography is assumed perfect. They say nothing about bit lengths or implementation bugs.
- The safety code is compared as a full hash. The 1 in 10^9 chance of guessing a nine-digit code, and the commitment that limits an attacker to one guess, are argued in section 4.3 of the specification, not proved.
- The sealed box and the static Diffie-Hellman share one key pair. The models treat them as independent.
- Time and expiry are not modelled. "No replay" comes from the nonce and the single use of each check. Tests cover expiry.
- Offline words, key-change notices, impersonation reports and backups are not modelled.
- The code itself is tied to the model only by the specification and the test vectors.
