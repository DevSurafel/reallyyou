# reallyyou-py

Python port of the ReallyYou protocol for servers and bots. It passes the same test vectors as `@reallyyou/core`.

```python
from reallyyou import Device, FileStore, SoftwareSigner

device = Device(signer=SoftwareSigner.from_file("identity.key"), store=FileStore("state.json"), relay_url="https://relay.example")
print(device.create_offer("remote", "Finance lead"))   # open this link on their phone
device.poll(wait=20)
```

Licence: Apache-2.0. Protocol: [`spec/reallyyou-protocol.md`](../spec/reallyyou-protocol.md).
