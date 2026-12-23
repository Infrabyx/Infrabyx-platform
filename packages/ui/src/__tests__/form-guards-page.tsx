// The forms cases Equator and Operations Hub filed on 23 Dec 2026 (PR-EQ-020, PR-EQ-022, PR-EQ-026
// (2), PR-OH-15, PR-OH-17, PR-OH-20, PR-OH-21; R1-D-542), for the browser test.
// Synthetic and generic: no product's names or screens.
import {
  AppShell,
  Button,
  EmptyState,
  Field,
  Header,
  NotificationPreferences,
  OptionCardGroup,
  SelectField,
  SidebarMenuButton,
} from "../index.js";
import { BusinessDatePicker } from "../date-picker/index.js";
import { ValidatedForm } from "../form/index.js";

export function FormGuardsPage() {
  return (
    <AppShell
      sidebarDrawer
      footer={null}
      sidebar={
        <nav id="navigation" aria-label="Main">
          <a href="#one">One</a>
        </nav>
      }
      header={<Header brand={{ name: "Example Co", href: "/" }} start={<SidebarMenuButton />} />}
    >
      <h1>New request</h1>
      <ValidatedForm id="app" action="/requests">
        <Field
          id="who"
          label="Name"
          helpKey="app.who"
          required
          validation={{ valueMissing: "Enter the name" }}
        />
        <BusinessDatePicker
          id="ends"
          label="End date"
          helpKey="app.ends"
          businessDate="2026-12-23"
          allowNonBusinessDays
        />
        <BusinessDatePicker
          id="starts"
          label="Start date"
          helpKey="app.starts"
          businessDate="2026-12-23"
          hint="When it begins."
          required
          validation={{ valueMissing: "Enter the start date" }}
        />
        <SelectField
          id="kind"
          label="Kind"
          helpKey="app.kind"
          required
          options={[
            { value: "", label: "Choose" },
            { value: "a", label: "Kind A" },
          ]}
          validation={{ valueMissing: "Choose the kind" }}
        />
        <OptionCardGroup
          id="plan"
          legend="Plan"
          name="plan-code"
          required
          options={[
            { value: "a", label: "Plan A" },
            { value: "b", label: "Plan B" },
          ]}
          validation={{ valueMissing: "Choose a plan" }}
        />
        <OptionCardGroup
          legend="Speed"
          name="speed"
          required
          options={[
            { value: "slow", label: "Slow" },
            { value: "fast", label: "Fast" },
          ]}
        />
        <Button type="submit" variant="primary">
          Send
        </Button>
        <Button type="submit" name="step" value="back" formNoValidate>
          Back
        </Button>
      </ValidatedForm>
      <details className="ibx-disclosure" id="more">
        <summary>More</summary>
        <p>Text</p>
      </details>
      <EmptyState purpose="Requests you send appear here, with the date you sent them, who has them now and what happens next in each case." />
      <NotificationPreferences
        action="/prefs"
        quietHours="22:00-07:00"
        digestTime="09:00"
        emailAvailable
        value={{}}
        classes={[
          {
            id: "task.assigned",
            label: "Work assigned to you",
            channels: ["inapp", "email", "push"],
            helpKey: "hlp.x",
          },
        ]}
      />
    </AppShell>
  );
}
