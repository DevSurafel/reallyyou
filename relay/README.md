# ReallyYou relay

Stores encrypted blobs until the other device collects them, for at most 24 hours, and sends a fixed wake-up push. It cannot read anything. API: [specification, section 6.2](../spec/reallyyou-protocol.md#62-relay-api). Licence: AGPL-3.0.

## Run

```sh
cp .env.example .env
docker compose up -d                  # http://127.0.0.1:8080
docker compose --profile tls up -d    # also Caddy, with a certificate for RELAY_DOMAIN
python scripts/smoke.py http://127.0.0.1:8080    # needs: pip install ../python
```

Phones need HTTPS. Behind your own proxy, set `FORWARDED_ALLOW_IPS` to its address, or every client will share one rate limit.

## Push notifications

Without these, checks still arrive, but only while the app is open.

**iOS (APNs).** Needs a paid Apple Developer account.
1. Register the app ID `org.reallyyou.app` with Push Notifications turned on.
2. Under Keys, create a key for the Apple Push Notifications service and download the `.p8` file. Apple may ask for separate sandbox and production keys.
3. Put it in `relay/secrets/` and set `APNS_KEY_FILE=/run/reallyyou/<file>.p8`, `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_TOPIC=org.reallyyou.app`.

**Android (FCM).**
1. Create a Firebase project and add an Android app with package `org.reallyyou.app`.
2. Save `google-services.json` in `app/`.
3. In Project settings → Service accounts, create a private key. Put it in `relay/secrets/` and set `FCM_SERVICE_ACCOUNT_FILE=/run/reallyyou/<file>.json`.

The container user (10001) must be able to read the files. Real delivery through APNs and FCM has not been tested: only the requests are tested, against a fake server.

## What it stores

| Data | How long |
|---|---|
| SHA-256 of mailbox addresses and tokens | Until deleted, or 365 days unused. 7 days if never opened |
| Push token | Until removed or rejected by Apple or Google |
| Blobs of 2088 random-looking bytes | Until collected, at most 24 hours |
| IP addresses | In memory only, for rate limits. Access logs are off |

## Limits

One process only. Rate limits reset on restart. Settings: `relay/config.py`.
