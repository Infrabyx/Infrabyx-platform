// A date picker outside `ValidatedForm` (PR-EQ-035; R1-D-584), for the browser test: a plain form, a
// `noValidate` form with steps that calls `checkFields`, and a step switched off.
// Synthetic and generic: no product's names or screens.
import { useRef, useState } from "react";
import { Button, Field } from "../index.js";
import { BusinessDatePicker } from "../date-picker/index.js";
import { checkFields, type SummaryError } from "../form/index.js";

const day = { businessDate: "2026-12-23", allowNonBusinessDays: true } as const;

export function FormPlainPage() {
  const [step, setStep] = useState(1);
  const [errors, setErrors] = useState<SummaryError[]>([]);
  const one = useRef<HTMLFieldSetElement>(null);
  return (
    <main>
      <h1>Dates</h1>
      <form id="plain" action="/plain" method="post">
        <BusinessDatePicker id="from" label="From" helpKey="x.from" {...day} />
        <BusinessDatePicker id="to" label="To" helpKey="x.to" required {...day} />
        <Button type="submit">Send plain</Button>
        <Button type="submit" formNoValidate>
          Leave plain
        </Button>
      </form>
      <form
        id="steps"
        action="/steps"
        method="post"
        noValidate
        onSubmit={(e) => {
          const found = checkFields(e.currentTarget, { focus: true });
          setErrors(found);
        }}
      >
        <fieldset ref={one} disabled={step !== 1}>
          <legend>Step 1</legend>
          <Field
            id="who"
            label="Name"
            helpKey="x.who"
            required
            validation={{ valueMissing: "Enter the name" }}
          />
          <BusinessDatePicker id="born" label="Start" helpKey="x.born" {...day} />
        </fieldset>
        <fieldset disabled={step !== 2}>
          <legend>Step 2</legend>
          <BusinessDatePicker id="ends" label="End" helpKey="x.ends" required {...day} />
        </fieldset>
        <button
          type="button"
          className="ibx-button"
          onClick={() => {
            const found = checkFields(one.current!, { focus: true });
            setErrors(found);
            if (!found.length) setStep(2);
          }}
        >
          Next
        </button>
        <Button type="submit">Send steps</Button>
      </form>
      <output id="found">{errors.map((x) => `${x.fieldId}: ${x.message}`).join(" | ")}</output>
      <output id="step">{step}</output>
    </main>
  );
}
