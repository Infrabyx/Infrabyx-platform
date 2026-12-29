// Every component of `@infrabyx/ui/form`, `/date-picker`, `/table` and `/virtual-table` rendered
// once by a server component (owner request PR-FBX-995 (a)), each with a translator where it takes
// one (the server wrapper must send the client part plain data, never the function). The client
// views (`BulkActionBarView`, `VirtualTableView`) are given their strings as plain data, as a
// product's server component may render them. Synthetic and generic data.
import { Button, Field } from "@infrabyx/ui";
import { BusinessDatePicker, BusinessDateTimePicker } from "@infrabyx/ui/date-picker";
import {
  AmountField,
  CustomFields,
  FieldRows,
  FileFingerprint,
  ValidatedForm,
} from "@infrabyx/ui/form";
import { messages } from "@infrabyx/ui/i18n";
import { StageBoard, StageBoardView } from "@infrabyx/ui/board";
import { BulkActionBar, BulkActionBarView } from "@infrabyx/ui/table";
import { VirtualTable, VirtualTableView } from "@infrabyx/ui/virtual-table";

export const dynamic = "force-dynamic";

const COLUMNS = [
  { key: "loan", header: "Loan", rowHeader: true, sortable: true },
  { key: "borrower", header: "Borrower", sortable: true },
  { key: "amount", header: "Amount", numeric: true, sortable: true },
];
const ROWS = Array.from({ length: 30 }, (_, i) => ({
  id: `R${i + 1}`,
  href: `/loans/R${i + 1}`,
  cells: { loan: `R-${i + 1}`, borrower: `Borrower ${i + 1}`, amount: `₹${i + 1},000.00` },
  sortValues: { amount: (i + 1) * 100_000 },
}));

export default function Page() {
  const t = messages("en-IN");
  return (
    <main id="main">
      <h1>Forms and tables</h1>
      <ValidatedForm
        id="loan"
        action="/applications"
        errors={[{ fieldId: "amount", message: "Enter the amount." }]}
        t={t}
      >
        <AmountField
          id="amount"
          label="Loan amount"
          helpKey="hlp.loan.amount"
          hint="In rupees"
          error="Enter the amount."
          required
          min={100_000}
          max={1_000_000_000}
          validation={{ valueMissing: "Enter the amount." }}
          t={t}
        />
        <FieldRows
          id="bands"
          legend="Bands"
          item={{ word: "band", title: "Band" }}
          values={[{ share: "80" }]}
          min={1}
          max={3}
          row={(r) => (
            <Field
              id={r.id("share")}
              name={r.name("share")}
              label="Share in percent"
              helpKey="hlp.share"
              defaultValue={r.value?.share}
            />
          )}
          t={t}
        />
        <FileFingerprint id="report" label="Inspection report" helpKey="hlp.report" t={t} />
        <BusinessDatePicker
          id="value-date"
          label="Value date"
          helpKey="hlp.value.date"
          businessDate="2026-11-30"
          defaultValue="2026-11-27"
          min="2026-11-01"
          max="2026-12-31"
          nonBusinessDates={["2026-11-14"]}
          weeklyOff={[0]}
          required
          t={t}
        />
        <BusinessDateTimePicker
          id="received-at"
          label="Received"
          helpKey="hlp.received.at"
          businessDate="2026-11-30"
          defaultValue="2026-11-27T09:05"
          max="2026-11-30T18:00"
          allowNonBusinessDays
          t={t}
        />
        <CustomFields
          fields={[
            { key: "branch", label: "Branch", type: "text", pii_class: "none", required: true },
            { key: "agreed", label: "Agreed", type: "yes_no", pii_class: "none" },
          ]}
          values={{ agreed: true }}
          helpKey="hlp.custom"
          t={t}
        />
        <Button type="submit" variant="primary">
          Submit
        </Button>
      </ValidatedForm>

      <StageBoard
        id="leads"
        label="Leads by stage"
        action="/leads/move"
        stages={[
          { id: "new", label: "New" },
          { id: "won", label: "Won" },
        ]}
        cards={[{ id: "L1", stage: "new", title: "Lead 1" }]}
        t={t}
      />
      <StageBoardView id="plain-board" label="A board of the product's own">
        <p>One column</p>
      </StageBoardView>

      <BulkActionBar formId="bulk" action="/loans/bulk" csrfToken="tok" t={t}>
        <Button type="submit" name="intent" value="export">
          Export
        </Button>
      </BulkActionBar>
      <VirtualTable
        id="vloans"
        caption="All loans"
        columns={COLUMNS}
        rows={ROWS}
        selection={{ form: "bulk", defaultSelected: ["R1"] }}
        defaultSort={{ key: "amount", direction: "descending" }}
        t={t}
      />

      <BulkActionBarView
        formId="bulk-view"
        action="/loans/bulk"
        method="post"
        name="ids"
        strings={{
          label: "Actions on selected rows",
          selected: "{count} selected",
          none: "None selected",
          selectFirst: "Select rows first",
          selectAll: "Select all",
          clear: "Clear",
        }}
      >
        <Button type="submit" name="intent" value="approve">
          Approve
        </Button>
      </BulkActionBarView>
      <VirtualTableView
        id="vloans-view"
        caption="All loans, view"
        columns={COLUMNS}
        rows={ROWS}
        selection={{ form: "bulk-view" }}
        strings={{ selectColumn: "Select", selectRow: "Select {row}" }}
      />
    </main>
  );
}
