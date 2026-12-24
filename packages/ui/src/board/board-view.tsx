"use client";
// Dragging for the stage board (PR-OH-29; R1-D-606). A drop presses the button of that stage in the
// card's own move menu, so the pointer, the keyboard and a page without script post the same form.
// Listeners sit on the board, so cards that arrive later need nothing of their own.
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

const OVER = "data-ibx-over";

const closest = (e: { target: EventTarget }, selector: string): HTMLElement | null =>
  e.target instanceof Element ? e.target.closest<HTMLElement>(selector) : null;

/** The button in the dragged card's menu that moves it to the stage under the pointer. */
const buttonFor = (card: HTMLElement | null, stage: HTMLElement | null) => {
  const to = stage?.dataset["ibxStage"];
  if (!card || to === undefined) return undefined;
  return [...card.querySelectorAll<HTMLButtonElement>("button[data-ibx-to]")].find(
    (b) => b.dataset["ibxTo"] === to,
  );
};

export function StageBoardView({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  const dragged = useRef<HTMLElement | null>(null);
  const over = useRef<HTMLElement | null>(null);
  useEffect(() => setMounted(true), []);

  const mark = (stage: HTMLElement | null) => {
    if (over.current === stage) return;
    over.current?.removeAttribute(OVER);
    stage?.setAttribute(OVER, "");
    over.current = stage;
  };
  const target = (e: DragEvent) => {
    const stage = closest(e, "[data-ibx-stage]");
    return { stage, button: buttonFor(dragged.current, stage) };
  };

  return (
    <div
      id={id}
      className="ibx-board"
      role="region"
      aria-label={label}
      tabIndex={0}
      data-ibx-drag={mounted ? "" : undefined}
      onDragStart={(e) => {
        const card = closest(e, "[data-ibx-card][draggable=true]");
        // Dragging selected text or a link inside a card is the browser's own.
        if (!card || e.target !== card) return;
        dragged.current = card;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", card.dataset["ibxCard"] ?? "");
      }}
      onDragOver={(e) => {
        const { stage, button } = target(e);
        mark(button ? stage : null);
        if (!button) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) mark(null);
      }}
      onDrop={(e) => {
        const { button } = target(e);
        dragged.current = null;
        mark(null);
        if (!button) return;
        e.preventDefault();
        button.form?.requestSubmit(button);
      }}
      onDragEnd={() => {
        dragged.current = null;
        mark(null);
      }}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        const menu = closest(e, "details[open].ibx-board__move");
        if (!menu) return;
        e.preventDefault();
        menu.removeAttribute("open");
        menu.querySelector("summary")?.focus();
      }}
    >
      {children}
    </div>
  );
}
