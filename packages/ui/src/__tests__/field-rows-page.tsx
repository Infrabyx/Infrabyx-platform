// The repeatable rows and the fingerprint field (PR-FBX-943, PR-FBX-944), for the browser test.
// Synthetic and generic: no product's names or screens.
import { Button, Field } from "../index.js";
import { AmountField, FieldRows, FileFingerprint, ValidatedForm } from "../form/index.js";

export interface Band {
  upTo: string;
  share: string;
}

export function FieldRowsPage() {
  return (
    <main style={{ padding: "1rem" }}>
      <h1>Limits</h1>
      <ValidatedForm
        id="limits"
        action="/limits"
        errors={[{ fieldId: "bands-1-share", message: "The share is above the law's limit" }]}
      >
        <FieldRows<Band>
          id="bands"
          legend="Bands"
          hint="From the smallest amount to the largest."
          item={{ word: "band", title: "Band" }}
          values={[
            { upTo: "1,000.00", share: "80" },
            { upTo: "2,000.00", share: "95" },
          ]}
          min={1}
          max={4}
          row={(r) => (
            <>
              <AmountField
                id={r.id("upTo")}
                name={r.name("upTo")}
                label="Amount up to"
                helpKey="app.up_to"
                required
                validation={{ valueMissing: "Enter the amount" }}
                {...(r.value ? { defaultValue: r.value.upTo } : {})}
              />
              <Field
                id={r.id("share")}
                name={r.name("share")}
                label="Share in percent"
                helpKey="app.share"
                inputMode="decimal"
                required
                defaultValue={r.value?.share}
                error={r.slot === 1 ? "The share is above the law's limit" : undefined}
                validation={{ valueMissing: "Enter the share" }}
              />
            </>
          )}
        />
        <FileFingerprint
          id="report"
          label="Inspection report"
          helpKey="app.report"
          accept=".pdf"
          maxMb={1}
          required
        />
        <Button type="submit" variant="primary">
          Save
        </Button>
      </ValidatedForm>
    </main>
  );
}
