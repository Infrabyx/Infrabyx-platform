// A date and a time in plain forms (PR-FBX-1008), for the browser test. Synthetic and generic.
import { Button } from "../index.js";
import { BusinessDateTimePicker } from "../date-picker/index.js";

const day = { businessDate: "2026-12-23", allowNonBusinessDays: true } as const;

export function DateTimePage() {
  return (
    <main>
      <h1>Times</h1>
      <form id="times" action="/times" method="post">
        <BusinessDateTimePicker
          id="seen"
          label="Received"
          helpKey="x.seen"
          required
          min="2026-12-01T09:30"
          max="2026-12-24T18:00"
          {...day}
        />
        <BusinessDateTimePicker
          id="kept"
          label="Answered"
          helpKey="x.kept"
          defaultValue="2026-12-20T07:05"
          {...day}
        />
        <Button type="submit">Send</Button>
      </form>
    </main>
  );
}
