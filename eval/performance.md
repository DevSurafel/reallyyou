# Performance

Measured on 23 December 2026 and 1 January 2027. These are machine times: nobody had to read or decide anything, and no push service was involved. Time through APNs or FCM is **not measured**, because those accounts do not exist yet.

| Setup | Step | Result |
|---|---|---|
| Android 14 emulator (x86_64, software graphics) on a 2-core GitHub runner, release build, relay and scripted second phone on the same machine | Tap on "Ask" → signed answer verified | 261, 270, 279 and 282 ms (n = 4, December) |
| same, version 0.1.0 as published, two runs | same | 314, 324, 350 and 355 ms; 382, 395, 429 and 514 ms (n = 8, January) |
| Two Node.js devices and a relay on one Linux machine | Check sent → request open on the other device | median 18 ms, slowest 23 ms (n = 20) |
| same | Check sent → signed answer verified | median 41 ms, slowest 52 ms (n = 20) |

What this shows: cryptography, the app and the relay add about half a second or less when both apps are open. The January runs were slower. The runners are shared and vary, so we cannot tell how much of that is the new interface. A real check takes as long as the network, the push service and the person need.

What it does not show: mobile networks, a sleeping phone, or any physical phone. The second device answered at once with a software key.

## Repeat it

- Emulator: the `android` workflow prints the `[timing]` lines. They exist only in builds made with `REALLYYOU_TIMING=1`.
- Node.js: start a relay, then `node eval/latency.mjs http://127.0.0.1:8080 20`.
- **To do on real phones:** build with `REALLYYOU_TIMING=1`, pair two phones, lock the second, and time from the tap until its notification appears. Repeat at least 20 times on Wi-Fi and on mobile data, for Android and iOS, and add the results here.
