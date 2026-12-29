"use client";
// The one line of page tabs (PR-LDC-85): brings the open page's tab into sight when the line is
// wider than its place. It is not held there: a held tab lay over its neighbours (PR-LDC-94).
import { useEffect, useRef, type ReactNode } from "react";
import { showOpenTab } from "./tab-line-core.js";

/** `current` is the open page's id: the line moves again when another page opens. */
export function TabLine({
  current,
  children,
}: {
  current?: string | undefined;
  children: ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    showOpenTab(el);
    // Again when the line or the tab changes its width: a font that arrives late, a turned phone.
    const sizes = new ResizeObserver(() => showOpenTab(el));
    sizes.observe(el);
    const open = el.querySelector('[aria-current="page"]');
    if (open) sizes.observe(open);
    return () => sizes.disconnect();
  }, [current]);
  return (
    <ul className="ibx-pagetabs__list" ref={list}>
      {children}
    </ul>
  );
}
