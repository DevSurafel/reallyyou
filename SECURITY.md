# Security policy

**Report a vulnerability privately** through GitHub: *Security → Report a vulnerability* on this repository. Please do not open a public issue.

Include what an attacker needs, what they gain, and steps to reproduce. You should get a first answer within 7 days. This is a small project without a bug bounty. Reporters are credited unless they prefer not to be.

## What matters most

1. A result shown as confirmed without a matching approval by the paired key.
2. A changed request that still verifies.
3. A changed key accepted without a warning.
4. Anything that lets the relay read content.
5. The identity key used without unlocking the phone, on Android 11+ or iOS.

Known limits are in the [threat model](docs/THREAT-MODEL.md). A report that one of them is worse than described is welcome.

## Supported versions

Only the newest release. The project has not been audited by an outside party.
