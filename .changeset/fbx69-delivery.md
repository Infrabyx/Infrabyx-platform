---
"@infrabyx/workflow": minor
---

`DocumentIssuer.deliver` sends an archived document through NOTIFY by deep link to the product's signed-in route, never a file link; `openDelivery` checks at the click that the person is a recipient (or that the product's `deliveryAccess` admits them) and presigns the archived copy for the template's `deliveryTtlSeconds`, at most 300 seconds, as an attachment with no-cache; `deliveries` lists each delivery with each presign's expiry, never the URL. Migration `workflow/0011` (`document_delivery`, `document_delivery_presign`; append-only) (PR-FBX-69; owner answer #280 (i); R1-D-452, R1-D-453).
