// A check made when a field is left must not move the page under a press (PR-EQ-026 (2), PR-OH-21):
// the browser moves the focus on the way down, an error line that comes or goes then shifts the
// button, and the browser sends no click when the press ends somewhere else. So a check that a
// press causes waits until the press has ended and its click has been sent. Browser-only.

let down = false;
let installed = false;
let waiting: (() => void)[] = [];

const start = () => {
  down = true;
};
const end = () => {
  down = false;
  if (!waiting.length) return;
  const run = waiting;
  waiting = [];
  // The click follows the release in the same task.
  setTimeout(() => run.forEach((f) => f()), 0);
};

/** Start watching presses; call it from an effect. Safe to call more than once. */
export function watchPresses(): void {
  if (installed) return;
  installed = true;
  document.addEventListener("pointerdown", start, true);
  document.addEventListener("pointerup", end, true);
  document.addEventListener("pointercancel", end, true);
  // A release outside the window is never sent.
  window.addEventListener("blur", end);
}

/** Run `check` now, or once the press in progress has ended. */
export function afterPress(check: () => void): void {
  if (down) waiting.push(check);
  else check();
}
