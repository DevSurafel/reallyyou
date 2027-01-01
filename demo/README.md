# Demo marketplace

Almaz wants large payments confirmed by someone she trusts. The page uses `@reallyyou/widget`, the server uses `@reallyyou/server`, and a second tab simulates the contact's phone.

```sh
npm ci && npm run build
cd relay && docker compose up -d && cd ..
npm start -w @reallyyou/demo          # http://127.0.0.1:8200
```

Try "Secretly change the payee" after the contact says yes: the server refuses to pay. The browser test does the same: `npm run e2e -w @reallyyou/demo`.

It has one fixed account and no login. Copy the verifier calls, not the rest.
