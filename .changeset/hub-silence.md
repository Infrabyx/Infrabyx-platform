---
"@infrabyx/config": minor
"@infrabyx/tenancy": minor
---

PR-124: `HubSilence` tells the product's own staff when the Operations Hub has not answered for some days (setting `int.hub.silence_days`, 1 to 30, 7 at first). It changes no licence and tells no client. Off until a product runs it. Migration `tenancy/0072`. R1-D-836; guide §7rv.
