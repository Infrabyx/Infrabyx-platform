"use client";
// The name of the file a person has chosen, before it is sent (PR-EQ-051). The native input lies
// unseen over the drop zone, so without this line nothing on the page changes after a choice. The
// line is a live region that is on the page from the start, so a screen reader announces each
// choice. Its words come from the server, so the client carries no catalogue.
import { useEffect, useState } from "react";

const fill = (template: string, vars: Readonly<Record<string, string>>) =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => vars[key] ?? whole);

export function ChosenFiles({
  inputId,
  one,
  many,
}: {
  inputId: string;
  /** "Chosen: {name}" */
  one: string;
  /** "{count} files chosen: {names}" */
  many: string;
}) {
  const [names, setNames] = useState<readonly string[]>([]);
  useEffect(() => {
    const input = document.getElementById(inputId);
    if (!(input instanceof HTMLInputElement)) return;
    const read = () => setNames(Array.from(input.files ?? [], (f) => f.name));
    // A reset empties the field only after its event has run.
    const onReset = (e: Event) => {
      if (e.target === input.form) setTimeout(read, 0);
    };
    read(); // chosen before the script ran, or kept by the browser on the way back
    input.addEventListener("change", read);
    document.addEventListener("reset", onReset);
    return () => {
      input.removeEventListener("change", read);
      document.removeEventListener("reset", onReset);
    };
  }, [inputId]);
  return (
    <p className="ibx-filedrop__chosen" role="status">
      {names.length === 0
        ? null
        : names.length === 1
          ? fill(one, { name: names[0]! })
          : fill(many, { count: String(names.length), names: names.join(", ") })}
    </p>
  );
}
