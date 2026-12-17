// The R3 test page (R1-D-489): a settings screen with the maker-checker review, effective-dated
// history, the activity timeline, a stepper with the autosave chip, a file drop zone, toasts and the
// Vidhi panel; the `dialog` view adds a destructive confirmation. Synthetic data only.
import {
  ActivityTimeline,
  AutosaveChip,
  BlockList,
  Button,
  ChangeReview,
  ConfirmDialog,
  EffectiveDatedHistory,
  FileDrop,
  SettingsRow,
  Stepper,
  Toast,
  ToastRegion,
  VidhiPanel,
} from "../index.js";

export type R3View = "page" | "dialog" | "maker";

export function R3Page({ view, toastTimeout }: { view: R3View; toastTimeout?: number }) {
  return (
    <div className="r3-layout">
      <main id="main">
        <h1>Settings · Example Co</h1>
        <Stepper
          steps={["Application", "Underwriting", "Sanction", "Documentation", "Disbursement"]}
          current={2}
        />
        <AutosaveChip state="saved" time="10:42 IST" />
        <BlockList heading="Fees and floors" layout="rows">
          <SettingsRow
            title="Cooling-off period (days)"
            href="/settings/cooling-off"
            description="Minimum period a borrower may exit a digital loan without penalty."
            settingClass="regulatory"
            value="3"
            effectiveFrom="01-04-2026"
          />
          <SettingsRow
            title="Processing fee (%)"
            href="/settings/fee"
            description="Applied at sanction; shown in the KFS."
            settingClass="commercial"
            value="1.50"
            effectiveFrom="01-12-2026"
            pending
          />
        </BlockList>
        <ChangeReview
          title="Change awaiting approval: Processing fee (%)"
          changes={[{ label: "Processing fee (%)", before: "1.50", after: "1.75" }]}
          effectiveFrom="01-12-2026"
          consequences={[
            "Applies to sanctions made on or after the effective date. Existing loans are unchanged.",
            "Reversible: a later effective-dated entry can supersede it. This entry is never deleted.",
          ]}
          maker={{ name: "Example Maker", at: "30-11-2026 10:42 IST" }}
          viewerIsMaker={view === "maker"}
          approve={{ action: "/changes/7/approve", csrfToken: "tok" }}
          returnTo={{ action: "/changes/7/return", csrfToken: "tok" }}
        />
        <h2>History</h2>
        <EffectiveDatedHistory
          name="Processing fee (%)"
          entries={[
            { effectiveFrom: "01-12-2026", value: "1.75", state: "proposed" },
            { effectiveFrom: "01-04-2026", value: "1.50", state: "current" },
            { effectiveFrom: "01-04-2025", value: "2.00", state: "superseded" },
          ]}
        />
        <h2>Activity</h2>
        <ActivityTimeline
          items={[
            {
              id: "a3",
              at: "2026-11-30T10:50:00+05:30",
              atText: "30-11-2026 10:50 IST",
              actor: "Vidhi",
              kind: "ai",
              children: "Suggested a review of the fee change.",
            },
            {
              id: "a2",
              at: "2026-11-30T10:42:00+05:30",
              atText: "30-11-2026 10:42 IST",
              actor: "Example Maker",
              children: "Proposed a processing fee of 1.75 %.",
            },
            {
              id: "a1",
              at: "2026-04-01T09:00:00+05:30",
              atText: "01-04-2026 09:00 IST",
              actor: "System",
              kind: "system",
              children: "Applied the fee of 1.50 %.",
            },
          ]}
        />
        <form className="r3-upload" method="post" action="/upload">
          <FileDrop
            id="proof"
            label="Income proof"
            name="income"
            hint="PDF, up to 10 MB"
            accept=".pdf,application/pdf"
            files={[
              { name: "salary-slip-synthetic.pdf", size: "1.2 MB", state: "clean" },
              { name: "bank-statement-synthetic.pdf", size: "3.4 MB", state: "scanning" },
            ]}
          />
          <Button type="submit" variant="primary">
            Submit
          </Button>
        </form>
        <a className="ibx-button ibx-button--danger" id="write-off" href="?confirm=write-off">
          Write off
        </a>
      </main>
      <VidhiPanel
        id="vidhi"
        dataClass="Confidential"
        autonomy="Suggest only"
        closeHref="/settings"
        returnFocusId="ask-vidhi"
        sources={[
          { label: "Fee schedule, version 12", href: "/settings/fee/history" },
          { label: "Instrument · paragraph · date" },
        ]}
        why="The proposed fee is above the last three changes."
        proposal={{
          text: "Ask the Credit Head to review the fee change before approval.",
          approve: { action: "/vidhi/p/1/approve", csrfToken: "tok" },
          dismiss: { action: "/vidhi/p/1/dismiss", csrfToken: "tok" },
        }}
      >
        <p>The fee change raises the KFS APR for new sanctions.</p>
      </VidhiPanel>
      <ToastRegion>
        <Toast tone="success" {...(toastTimeout ? { timeout: toastTimeout } : {})}>
          Return DNBS-02 submitted for sign-off.
        </Toast>
        <Toast
          tone="error"
          action={
            <button type="button" className="ibx-button ibx-button--secondary">
              Retry
            </button>
          }
        >
          Could not post receipt. Nothing was saved.
        </Toast>
      </ToastRegion>
      {view === "dialog" ? (
        <ConfirmDialog
          id="confirm"
          title="Write off FBX-LN-000912?"
          confirmLabel="Submit write-off for approval"
          action="/loans/912/write-off"
          csrfToken="tok"
          cancelHref="/settings"
          returnFocusId="write-off"
          destructive
        >
          <p>
            This posts a write-off of ₹1,12,875.25 to the ledger and sends it for checker approval.
            It can be reversed only by a recovery entry; the write-off record itself is permanent.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
