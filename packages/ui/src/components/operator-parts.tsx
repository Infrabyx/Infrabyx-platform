// What the platform's own screens for its operators share: the incidents (R1-D-653) and the reset of
// second factors (R1-D-661). Server components with no script; not part of the package's interface.
import { useId, type ReactNode } from "react";
import { DEFAULT_TIME_ZONE, formatDate } from "../i18n/format.js";
import type { ReviewAction } from "./changes.js";

/** A moment as `26 Dec 2026, 09:30 IST`. */
export function at(iso: string): string {
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: DEFAULT_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
  return `${formatDate(iso)}, ${time} IST`;
}

export interface FormError {
  fieldId: string;
  message: string;
}
export function Posted({ a, children }: { a: ReviewAction; children: ReactNode }) {
  return (
    <form method="post" action={a.action}>
      {a.csrfToken ? <input type="hidden" name="csrf" value={a.csrfToken} /> : null}
      {a.name ? <input type="hidden" name={a.name} value={a.value ?? ""} /> : null}
      {children}
    </form>
  );
}
export const errorOf = (errors: readonly FormError[] | undefined, id: string) =>
  errors?.find((e) => e.fieldId === id)?.message;

export function Box({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="ibx-review" aria-labelledby={id}>
      <h2 className="ibx-review__title" id={id}>
        {title}
      </h2>
      {children}
    </section>
  );
}
