---
"@infrabyx/notify": patch
---

Security: an HTML reply is turned into text in one pass, so a crafted reply can no longer hold up the process, and a very long line no longer ends in an error. The text is the same as before. No setting, migration or call changes. R1-D-622.
