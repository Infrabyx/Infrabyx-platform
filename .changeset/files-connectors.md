---
"@infrabyx/connectors": minor
---

`objectErasure`: a handler that erases stored files by their keys, for `Erasures` of `@infrabyx/tenancy`. Off until the owner's yes. `S3Storage.previewErasure`, and `only` and `notAfter` for `eraseObject`. `eraseObject` ends uploads in parts under the key too, so its role needs `s3:ListBucketMultipartUploads` and `s3:AbortMultipartUpload`. Migration `connectors/0028` (PR-LD-24, R1-D-673).
