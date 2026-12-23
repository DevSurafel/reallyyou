"""Pairs two devices through a running relay, does one check and prints timings. Usage: smoke.py http://127.0.0.1:8080"""

import statistics
import sys
import threading
import time

from reallyyou import Device, SoftwareSigner

url = sys.argv[1]
a, b = Device(SoftwareSigner.generate(), url), Device(SoftwareSigner.generate("p256"), url)
b.accept_offer(a.create_offer("in_person", "Bob"), "Alice")
a.poll(5)
b.poll(5)
link = a.links[0]["id"]
a.confirm_safety_code(link, True)
b.confirm_safety_code(link, True)


def bob() -> None:
    b.poll(20)
    b.answer(next(c["hash"] for c in b.incoming if c["status"] == "waiting"), "yes")


times = []
for _ in range(5):
    t = threading.Thread(target=bob)
    t.start()
    time.sleep(0.3)
    start = time.perf_counter()
    h = a.check(link, "money_transfer", {"amount": "25000", "currency": "ETB", "payee": "account ending 4471"}, "phone_call")
    a.poll(20)
    times.append((time.perf_counter() - start) * 1000)
    t.join()
    if a.get_check(h)["status"] != "confirmed":
        sys.exit("check was not confirmed")
print(f"ok: 5 checks confirmed, median round trip {statistics.median(times):.0f} ms (no human, no push, same machine)")
