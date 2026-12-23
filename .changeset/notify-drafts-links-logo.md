---
"@infrabyx/notify": minor
"@infrabyx/contracts": minor
---

`TenantTemplateStore` keeps a draft of a tenant's template: `saveDraft`, `draft`, `drafts`, `discardDraft`, `proposeDraft`. A variable may be the whole address of a link (`href="{{name}}"`), checked against `emailTemplates.linkHosts` at every delivery. `<img src="{{brand_logo}}" alt="…">` carries the brand's logo from `emailTemplates.logo`. A class's SMS template takes `by_locale`: one DLT template and variable order for each language. Migration `notify` 0011. PR-EQ-040; R1-D-590; guide §7lk.
