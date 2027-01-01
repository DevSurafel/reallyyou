# Privacy

This describes the ReallyYou app and relay software as written in this repository, version 0.1. Whoever runs a relay for other people is responsible for it and should publish their own notice.

## The app

It has no account, no analytics, no advertising and no crash reporting. It does not ask for your phone number, contacts, location or microphone. The camera is used only to scan pairing codes.

| Stays on your phone | Protected by |
|---|---|
| Your identity key | The phone's keystore. It cannot be copied out |
| Names you typed, pairings and receipts | An encrypted file |

Your face or fingerprint is checked by the phone's own system. The app never sees it.

Requests and answers are end-to-end encrypted between the two paired phones. **The person you check sees what you ask, and both of you keep the signed answer.** If you share a receipt or a backup, you decide who gets it.

## The relay

| It handles | For how long |
|---|---|
| Encrypted messages of one fixed size. It cannot read them | Until collected, at most 24 hours |
| A random mailbox address for your phone | Until you erase the app, or a year without use |
| A push token, if you allow notifications | With the mailbox |
| IP addresses, for rate limits | In memory. Access logs are off in the container we provide |

A relay operator can see when a mailbox is used and from which address. If notifications are on, Apple or Google sees that one was sent, always with the same text.

## Delete everything

Settings, then *Erase everything on this phone*, deletes your key, contacts and receipts, and asks the relay to delete your mailbox. Receipts that other people already hold stay with them.

## Questions

Open an issue, or contact the maintainer through https://devsurafel.github.io.
