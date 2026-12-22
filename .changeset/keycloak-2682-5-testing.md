---
"@infrabyx/testing": patch
---

`TEST_IMAGES.keycloak` moves to Keycloak's 26.8.2-5 rebuild (`sha256:8671e6d0…`, pushed 14 Dec 2026), the image the platform's customer IdP and Compose now pin; it clears CVE-2026-136270 and four `sqlite-libs` findings (R1-D-519). See guide §7jm.
