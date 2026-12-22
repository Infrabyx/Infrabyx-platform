// A sample form built from the R2b controls (R1-D-487), for the browser test and the comparison
// page: server-rendered by `controlsDocument` (controls-doc.tsx), then hydrated by the client bundle
// the test builds from `controls-client.tsx`.
// Synthetic and generic: no product's names, screens or icons.
import {
  Banner,
  Button,
  Field,
  InfoPopover,
  OptionCardGroup,
  SelectField,
  StickyActionBar,
} from "../index.js";
import { BusinessDatePicker } from "../date-picker/index.js";
import { AmountField, ValidatedForm, type SummaryError } from "../form/index.js";

export interface ControlsPageProps {
  /** Errors as the server would return them after a refused post. */
  serverErrors?: boolean;
  /** Adds a radio and a checkbox group, each with the server's error (PR-FBX-1001). */
  groups?: boolean;
}

const PLUS = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
  >
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export function ControlsPage({ serverErrors, groups }: ControlsPageProps) {
  const errors: SummaryError[] = serverErrors
    ? [
        { fieldId: "borrower", message: "Enter the borrower's name" },
        {
          fieldId: "amount",
          message: "Enter an amount in rupees using digits, like 5,00,000 or 5,00,000.50",
        },
      ]
    : [];
  if (groups)
    errors.push(
      { fieldId: "repay-field", message: "Choose how to pay" },
      { fieldId: "channels", message: "Choose at least one channel" },
      { fieldId: "plan", message: "Choose a plan" },
    );
  return (
    <>
      <Banner tone="info" name="SANDBOX" printWatermark="SANDBOX">
        Test data only. Nothing here reaches a bureau, a bank or a regulator.
      </Banner>
      <Banner tone="warning" name="Close of business">
        is running for 30-11-2026. Postings are queued until it completes.
      </Banner>
      <Banner
        tone="danger"
        name="Break-glass access"
        action={<Button variant="danger">End session</Button>}
      >
        active until 11:30 IST. Every action is logged and reviewed.
      </Banner>
      <main className="ibx-main" id="main">
        <h1>New application</h1>
        <p>
          Overdue EMIs ₹1,73,625.75{" "}
          <InfoPopover
            level={2}
            label="Overdue EMIs"
            reference={{ instrument: "Example Direction", paragraph: "para 5", date: "01-04-2026" }}
            howCalculatedHref="#how"
          >
            Sum of instalments past their due date as on the business date, across active loan
            accounts.
          </InfoPopover>
        </p>
        <ValidatedForm id="app" action="/applications" errors={errors}>
          <Field
            id="borrower"
            label="Borrower name"
            helpKey="app.borrower"
            required
            autoComplete="name"
            {...(serverErrors ? { error: "Enter the borrower's name" } : {})}
            validation={{ valueMissing: "Enter the borrower's name" }}
          />
          <SelectField
            id="branch"
            label="Branch"
            helpKey="app.branch"
            options={[
              { value: "north", label: "North" },
              { value: "south", label: "South" },
            ]}
          />
          <Field
            id="pan"
            label="PAN"
            helpKey="app.pan"
            hint="Enter 10 characters: 5 letters, 4 digits, 1 letter."
            pattern="[A-Z]{5}[0-9]{4}[A-Z]"
            maxLength={10}
            validation={{ patternMismatch: "Enter the PAN as 5 letters, 4 digits and 1 letter" }}
          />
          <Field
            id="sanctioned-by"
            label="Sanctioned by"
            helpKey="app.sanctioned_by"
            defaultValue="A. Sample"
            readOnly="Read-only: set at sanction."
          />
          <AmountField
            id="amount"
            label="Loan amount"
            helpKey="app.amount"
            required
            min={100_00}
            max={50_00_000_00}
            defaultValue={serverErrors ? "5,00,0x" : "500000"}
            {...(serverErrors
              ? { error: "Enter an amount in rupees using digits, like 5,00,000 or 5,00,000.50" }
              : {})}
            validation={{ valueMissing: "Enter the loan amount" }}
          />
          <BusinessDatePicker
            id="value-date"
            label="Value date"
            helpKey="app.value_date"
            businessDate="2026-11-30"
            defaultValue="2026-11-27"
            min="2026-11-01"
            max="2026-12-31"
            weeklyOff={[0]}
            nonBusinessDates={["2026-11-24"]}
            required
          />
          {groups ? (
            <>
              <Field
                id="mobile"
                label="Mobile number"
                helpKey="app.mobile"
                type="tel"
                inputMode="numeric"
                prefix="+91"
              />
              {/* The error names a wrapper around the group, the group's name, or its own id. */}
              <div id="repay-field">
                <OptionCardGroup
                  legend="How to pay"
                  name="repay"
                  options={[
                    { value: "full", label: "Full payment" },
                    { value: "part", label: "Part payment" },
                  ]}
                  hint="You can change this later."
                  error="Choose how to pay"
                />
              </div>
              <OptionCardGroup
                legend="Channels"
                name="channels"
                type="checkbox"
                options={[
                  { value: "sms", label: "SMS" },
                  { value: "email", label: "Email" },
                ]}
                error="Choose at least one channel"
              />
              <OptionCardGroup
                id="plan"
                legend="Plan"
                name="plan-code"
                options={[
                  { value: "a", label: "Plan A" },
                  { value: "b", label: "Plan B" },
                ]}
                error="Choose a plan"
              />
            </>
          ) : null}
          <StickyActionBar status="Saved 10:42 IST">
            <Button loading loadingLabel="Saving">
              Save
            </Button>
            <Button disabledReason="Approve is unavailable because you created this record. A different user must check it.">
              Approve
            </Button>
            <Button>Save draft</Button>
            <Button variant="primary" type="submit" icon={PLUS}>
              Submit application
            </Button>
          </StickyActionBar>
        </ValidatedForm>
      </main>
    </>
  );
}
