---
"@infrabyx/contracts": minor
"@infrabyx/connectors": minor
"@infrabyx/fakes": minor
"@infrabyx/config": minor
---

A bucket class `TRANSIENT` for regulated files that are needed for 1 to 30 days, and `TransientFiles` (`@infrabyx/connectors/transient`), which notes why a file may lie there, asks for a legal hold before every removal, copies a held file to `REGULATED` first and ends the life of the others (PR-UDF-169; R1-D-717; guide §7og). Off: it takes no file before the owner's decision for a product. Migration `connectors/0031`.
