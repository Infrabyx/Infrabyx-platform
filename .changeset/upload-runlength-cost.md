---
"@infrabyx/connectors": patch
---

The upload check's PDF RunLength decoder no longer builds a JavaScript number array. The checker tries every stream
with it, so a blank scanned page (megabytes of 0xFF once inflated) cost about 250 MB and half the check's time, and
on a loaded CI runner its test passed 10 seconds. It now measures the output in one pass and fills one byte array in a
second: the same results, about 45 % less time on that page and less memory. A new test decodes literals and runs
of both lengths exactly.
