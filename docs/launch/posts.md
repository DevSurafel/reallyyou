# Launch drafts

Post only after the repository is public, a relay is running and someone outside the project has completed a check. Replace the parts in [brackets].

## Show HN

**Title:** Show HN: ReallyYou – an open protocol to confirm a request, not a voice

I'm Surafel, a software engineer in Ethiopia. Voice cloning has made "it sounded like my son" worthless as evidence. The usual advice is a family safe word, but people under pressure say the word first, and a word proves who is speaking, not what they asked for.

ReallyYou binds the answer to the request. You enter "25,000 ETB to account 4471". The person's own paired phone shows exactly that, and signs yes or no with a key in the Secure Enclave or Android Keystore, over a hash of the request and a nonce. No answer is never shown as a yes.

What's there:
- A specification (CC BY 4.0) with test vectors, and TypeScript and Python libraries (Apache-2.0)
- ProVerif models: every confirmation matches a separate approval of that exact request, even if the link secret leaks
- An Expo app, a relay in one container that sees only fixed-size encrypted blobs, a Slack and Telegram bot, and a server SDK

What's not:
- No outside audit
- Both people need a compatible app and must pair first
- It can't tell whether someone was tricked or forced into pressing yes
- No forward secrecy in v1. I kept it small so that others can implement it

I'd most like criticism of the protocol: [link to spec]. If you make a rotating-word app, I'd like to work out interoperability with you.

[repo link]

## Product Hunt

**Name:** ReallyYou
**Tagline (60):** Don't trust the voice. Confirm the request.
**Description:** Someone calls sounding like family and asks for money. ReallyYou asks the real person, on their own phone, about the exact amount and account. Green only if they unlock their phone and say yes. No account, open source.

**First comment:** Hi, I'm Surafel. I built this because the standard advice, a family safe word, has a weak spot: frightened people say it first. Here there is nothing to say. You need to pair with your family once, before anything happens. It's early: no outside audit yet, and it can't help if the real person is tricked into pressing yes. I'd love to hear where your parents would get stuck.

## For families

**Your family needs a plan for the call that sounds like you**

It takes a short recording to copy a voice. So one day your mother may get a call from "you": there's been an accident, send money, don't tell anyone.

Three things to do this week:

1. **Agree on the rule.** Nobody in our family sends money or codes because of a call. We check first, and nobody will be angry about it.
2. **Save the real numbers.** If in doubt, hang up and call the number you already have.
3. **Set up a check.** When you're together, install ReallyYou on both phones and pair them. If a call asks for money, she presses the green button and types what the caller wants. Your phone shows her question. You press yes or no.

Green means you confirmed exactly that. Anything else means: send nothing.

There's a card to print and put by the phone. Practise once: call from the next room, ask for money, and let her catch you.

ReallyYou is free and open source. It can't stop every scam, and it doesn't replace calling your bank. If money has already gone, call the bank's fraud line now and report it to the police.

[link]

## 30-second video: "Grandma gets a call"

| Time | Picture | Sound |
|---|---|---|
| 0–4 s | A kitchen. An older woman picks up a ringing phone | "Grandma? It's me. I had an accident." |
| 4–8 s | Her worried face | "I need 25,000 birr, right now. Please don't tell anyone." |
| 8–11 s | Her eyes move to a printed card by the phone | "…One moment, dear. I'll check first." |
| 11–16 s | Close-up: the green button, "25000", "4471", Ask | Soft taps |
| 16–21 s | Her grandson at a desk. His phone lights up. He frowns and presses **No, that's NOT me** | A low buzz |
| 21–25 s | Her screen turns red: "Dawit says this is NOT them" | Call: "Grandma? Hello?" She hangs up |
| 25–30 s | She calls him on his saved number. Both laugh. Logo | "ReallyYou. Don't trust the voice. Confirm the request." |

Use an actor for the caller, with consent. Do not clone a real person's voice. Show the real app.
