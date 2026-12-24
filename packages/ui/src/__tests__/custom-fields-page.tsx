// A tenant's own fields in a form (PR-LD-07; R1-D-614), for the browser test. Synthetic data.
import type { CustomFieldDef, CustomFieldFault } from "@infrabyx/contracts/custom-fields";
import { Button } from "../index.js";
import { CustomFields, customFieldSummary, ValidatedForm } from "../form/index.js";
import { messages } from "../i18n/index.js";

const hi = (word: string) => ({ "hi-IN": word });
export const FIELDS: CustomFieldDef[] = [
  {
    key: "branch_code",
    label: "Branch code",
    labels: hi("शाखा कोड"),
    hint: "Three letters",
    type: "text",
    pii_class: "none",
    required: true,
    max_length: 5,
  },
  { key: "notes", label: "Notes", type: "long_text", pii_class: "personal" },
  { key: "floors", label: "Floors", type: "integer", pii_class: "none", min: 1, max: 200000 },
  { key: "area", label: "Area", type: "decimal", pii_class: "none" },
  { key: "visit", label: "Visit", type: "date", pii_class: "none", min: "2026-01-01" },
  {
    key: "kind",
    label: "Kind",
    type: "choice",
    pii_class: "none",
    options: [
      { value: "new", label: "New", labels: hi("नया") },
      { value: "old", label: "Old" },
    ],
  },
  {
    key: "papers",
    label: "Papers",
    type: "choices",
    pii_class: "none",
    options: [
      { value: "deed", label: "Deed" },
      { value: "plan", label: "Plan" },
    ],
  },
  { key: "agreed", label: "Agreed", type: "yes_no", pii_class: "none" },
  { key: "gone", label: "Gone", type: "text", pii_class: "none", retired: true },
];

export function CustomFieldsPage({
  values,
  faults,
  locale = "en-IN",
}: {
  values?: Record<string, unknown>;
  faults?: CustomFieldFault[];
  locale?: "en-IN" | "hi-IN";
}) {
  const t = messages(locale);
  return (
    <main>
      <h1>Matter</h1>
      <ValidatedForm
        id="matter"
        action="/matters"
        errors={customFieldSummary(FIELDS, faults ?? [], { t })}
        t={t}
      >
        <CustomFields
          fields={FIELDS}
          helpKey="x.custom"
          {...(values ? { values } : {})}
          {...(faults ? { faults } : {})}
          t={t}
        />
        <Button type="submit">Save</Button>
      </ValidatedForm>
    </main>
  );
}
