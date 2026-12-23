# ReallyYou for small organisations

A Slack command and a Telegram bot that ask a colleague to confirm a request on their own phone. You host it. Licence: AGPL-3.0.

```
/reallyyou check @cfo "Approve wire 48,000 USD to vendor ACME, invoice 1182"
/reallyyou pay 48000 USD to "ACME" for "invoice 1182"
/reallyyou bank-change "ACME" to "IBAN ending 9921" for "email from supplier"
```

`check` asks one person. `pay` and `bank-change` follow your [policy](policy.example.yaml), which decides who must approve and how many. Results go privately to the requester, and to a log channel if you set one. In Telegram the commands are `/check`, `/pay` and `/bankchange`.

Try it now, without any account: `pip install ./python ./relay ./org && python org/demo/run.py`

## Install

```sh
cd org
cp policy.example.yaml policy.yaml
cp .env.example .env
docker compose up -d
```

**Slack**
1. Put your public HTTPS address into `slack-manifest.yaml` and create the app from it at https://api.slack.com/apps.
2. Install it in a test workspace. Copy the bot token, signing secret and team ID to `.env`.
3. Put your member ID in `admins`. Invite the bot to the log channel.

**Telegram**
1. Create a bot with [@BotFather](https://t.me/BotFather) and put its token in `.env`.
2. Everyone opens a chat with the bot, presses Start and sends `/whoami`. Put the numbers in `members`, and yours in `admins`.

**Pair the approvers**
1. An admin runs `/reallyyou pair @dana cfo` and opens the link on Dana's phone, with ReallyYou installed.
2. Dana reads out the safety code, face to face. The admin runs `/reallyyou confirm cfo 123 456 789`.

## Audit

```sh
docker compose exec org python -m reallyyou_org.main export-csv > audit.csv
docker compose exec org python -m reallyyou_org.main export-receipts > receipts.json
```

## Limits

- It advises; it does not move or block money. Your bank rights and accounting process stay in charge.
- Whoever runs this server can change its log. The signed receipts cannot be forged, but they can be deleted.
- Slack or Telegram sees the text of commands and results.
- Tested with simulated Slack and Telegram services, not yet in a real workspace.
