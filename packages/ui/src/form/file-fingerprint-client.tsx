"use client";
// The chooser of `FileFingerprint` (Finbyx PR-FBX-944; R1-D-752; IPB-02 data minimisation). The file
// input has no name, so the browser never posts the file. When a file is chosen its SHA-256 is
// computed here, by the browser itself (`@infrabyx/crypto/fingerprint-browser`), and put into the
// text field that is posted. What happens is said in a live region. A later choice wins over one that
// is still being read.
import { useEffect, useRef, useState } from "react";
import { fingerprintOf, type FingerprintFault } from "@infrabyx/crypto/fingerprint-browser";

const fill = (template: string, name: string) => template.replaceAll("{name}", () => name);

export interface FingerprintChooserProps {
  /** The id of the posted text field; the chooser's own is `<id>-file`. */
  id: string;
  accept?: string;
  maxBytes: number;
  describedBy: string;
  words: { choose: string; working: string; done: string } & Record<FingerprintFault, string>;
}

export function FingerprintChooser(p: FingerprintChooserProps) {
  const [said, setSaid] = useState<{ text: string; fault: boolean }>({ text: "", fault: false });
  const [ready, setReady] = useState(false);
  const run = useRef(0);
  const input = useRef<HTMLInputElement>(null);

  const read = async () => {
    const mine = ++run.current;
    const file = input.current?.files?.[0];
    const field = document.getElementById(p.id);
    if (!(field instanceof HTMLInputElement)) return;
    if (!file) return setSaid({ text: "", fault: false });
    field.value = "";
    setSaid({ text: fill(p.words.working, file.name), fault: false });
    const r = await fingerprintOf(file, { maxBytes: p.maxBytes });
    if (mine !== run.current) return;
    if ("fault" in r) return setSaid({ text: fill(p.words[r.fault], file.name), fault: true });
    field.value = r.sha256;
    // The form's own check hears it as if it had been typed.
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    setSaid({ text: fill(p.words.done, file.name), fault: false });
  };

  useEffect(() => {
    setReady(true);
    const onReset = (e: Event) => {
      if (e.target !== input.current?.form) return;
      run.current++;
      setSaid({ text: "", fault: false });
    };
    document.addEventListener("reset", onReset);
    return () => document.removeEventListener("reset", onReset);
  }, []);

  return (
    <>
      {ready ? (
        <div className="ibx-filedrop__zone">
          <label className="ibx-filedrop__text" htmlFor={`${p.id}-file`}>
            <span className="ibx-filedrop__icon" aria-hidden="true">
              {"\u2191"}
            </span>
            <span className="ibx-filedrop__choose">{p.words.choose}</span>
          </label>
          <input
            ref={input}
            className="ibx-filedrop__input"
            type="file"
            id={`${p.id}-file`}
            accept={p.accept}
            aria-describedby={p.describedBy}
            onChange={() => void read()}
          />
        </div>
      ) : null}
      <p
        className={said.fault ? "ibx-field__error" : "ibx-filedrop__chosen"}
        id={`${p.id}-said`}
        role="status"
      >
        {said.text}
      </p>
    </>
  );
}
