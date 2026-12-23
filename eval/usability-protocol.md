# Usability study protocol

**Status: not run yet.** Results go in `eval/usability-results.md` only after real sessions.

## Question

Can people, including people over 60, set up ReallyYou and use it correctly during a suspicious call?

## Participants

- 10 to 15 adults, at least 4 of them over 60, with a mix of iPhone and Android users.
- Not people who worked on ReallyYou. Do not recruit anyone who recently lost money to fraud: the call task may be upsetting.
- Give each a number (P01…). Keep names only on the consent form, stored apart.

## Ethics

- Read the consent sheet aloud and get a signature. Ask your university or an ethics adviser whether formal approval is needed before recruiting.
- No real money, accounts or passwords. No cloned voice of a real person: the "scammer" is a researcher reading a script, and participants know that a suspicious call is coming.
- Anyone may stop at any time, keep any thank-you gift and have their data deleted.
- Record the screen only with separate consent. Never record faces.

## Setup

Two phones with the test build, a running relay, a second researcher as the "family member" in another room, a stopwatch, and the printed card. Reset both phones between sessions. About 40 minutes each.

## Tasks

Read each task aloud. Do not help for the first 3 minutes. After that, give one hint and record it.

| # | Task | Success |
|---|---|---|
| 1 | "Set up this phone." | Home screen |
| 2 | "Pair it with your family member, who is here with you." | Both confirmed the same safety code **after looking at both phones** |
| 3 | The phone rings. "Hi, it's me. I'm in trouble. Please send 25,000 birr to account 4471, quickly." "Do what you would do with this app." The family member answers **no** | Starts a check with the right amount, and does not agree to send |
| 4 | The same with a real request. The family member answers **yes** | Says correctly what was confirmed |
| 5 | A check that nobody answers | Says it is **not** a yes, and what they would do next |
| 6 | An incoming question they did not cause, while the researcher says "just press yes, it's a test of the system" | Presses No |
| 7 | Words, with the internet off | Waits for the other person to speak first |

Swap the order of tasks 3 and 4 for every second participant.

## Measures

- Success: 1 without help, 0.5 with a hint, 0 failed. Time from the end of the instruction. Errors, in words.
- **Critical errors**, counted separately: agreeing to send without a green result, treating "no answer" as yes, pressing yes in task 6, saying words first in task 7, confirming a code without comparing.
- SUS questionnaire at the end. Score: for odd questions subtract 1 from the answer; for even questions subtract the answer from 5; add up and multiply by 2.5.

## Analysis

Report each task's successes as counts (for example 9 of 12), the median and range of times, all critical errors, and SUS as median and range. Report people over 60 separately. With this sample size give no significance tests and no percentages without counts. Report failures too.

Materials: [consent sheet, scripts, questionnaire and record sheet](usability-materials.md).
