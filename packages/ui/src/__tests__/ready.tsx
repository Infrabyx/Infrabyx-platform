// When a test page is ready: React has hydrated it and run its effects. A parent's effect runs after
// those of its children, so this one is the last. A frame or a timer alone is a guess: on a busy
// machine React comes later, and a test then reads a page without focus or listeners.
import { useEffect, type ReactNode } from "react";

export function Ready({ done, children }: { done: () => void; children: ReactNode }) {
  useEffect(() => {
    // One more frame, for what an effect itself renders.
    requestAnimationFrame(() => setTimeout(done, 0));
  }, [done]);
  return children;
}
