---
"@infrabyx/connectors": patch
---

`bullmq` 6.7.14 (was 6.3.17), which pins `semver` 7.8.6 and so clears GHSA-rfgr-cjwv-66j6 (moderate) from what `connectors` installs (FinbyxCl PR-FBX-1004, R1-D-534). It also brings `cron-parser` 5.10.7 and `msgpackr` 2.1.4. The QUEUE port and its settings are unchanged. Remove any local `semver@>=7.0.0 <7.8.6` override.
