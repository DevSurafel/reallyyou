# Contributing

Thank you. Small, focused pull requests are easiest to review. For anything large, open an issue first.

## Set up

Node.js 22 and Python 3.11 or newer.

```sh
npm ci && npm run build && npm test
pip install -e "python[dev]" -e "relay[dev]" -e "org[dev]"
for d in python relay org; do (cd $d && ruff check . && mypy && pytest -q); done
```

| Change | Also needed |
|---|---|
| Anything in the protocol | Update the specification, both libraries, the vectors (`npm run vectors`) and, if messages change, the ProVerif models. Open an issue first |
| A new failure case | A test that it fails closed |
| User-visible text | `en.json`, in short sentences a stressed person can follow |
| A choice others may question | A line in `docs/DECISIONS.md` |

Never commit keys, `google-services.json` or `.env` files. CI must pass before merging. Contributions are licensed under the licence of the folder they change.

## Translate

Copy the keys from `app/src/strings/en.json`. Any language is welcome. Name the file by its two-letter code, such as `es.json`, and add it to `app/src/i18n.ts`. Please translate only into your first language, and have a second native speaker read it: these texts guide people in an emergency. Remove the `_status` line when both of you are satisfied.

## Implement the protocol in your app

You do not need our code or permission. The [specification](spec/reallyyou-protocol.md) is CC BY 4.0 and the libraries are Apache-2.0.

1. Read sections 4 (pairing) and 5 (checks).
2. Pass the [test vectors](spec/test-vectors), including `invalid-receipts.json`.
3. Test against the reference: `node app/e2e/peer.mjs <relay URL> <folder>` is a scripted second phone. It writes an invite link and answers checks.
4. Keep the rules that protect people, not only the message format: 5.3 (the asked device), 5.4 (what may be shown as confirmed) and 7 (who speaks first).
5. Open an issue so that we can list your app and test together.
