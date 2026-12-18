// The client boundary (PR-FBX-991). In a React Server Components app (Next.js), a value a server
// module imports from a "use client" module is a client reference: rendering it as a component
// works, calling it or reading it does not (`displayIso()` from the server answered 500). So a
// "use client" module exports components and types only; helpers live in plain modules
// (`nav-core.ts`, `form/amount-core.ts`, `form/validity.ts`, `date-picker/iso.ts`). The Next.js
// test (`__tests__/next-app.browser.test.ts`) proves the props side: no function crosses.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = join(dirname(fileURLToPath(import.meta.url)), "..");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? e.name === "__tests__"
        ? []
        : sources(join(dir, e.name))
      : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );
}

const clientModules = sources(src).filter((f) =>
  /^\s*(?:\/\/[^\n]*\n\s*)*["']use client["']/.test(readFileSync(f, "utf8")),
);

describe("the client boundary (PR-FBX-991)", () => {
  it("finds the client modules", () => {
    expect(clientModules.length).toBeGreaterThanOrEqual(10);
  });

  for (const file of clientModules)
    it(`${relative(src, file)} exports components and types only`, () => {
      const text = readFileSync(file, "utf8");
      const values = [
        ...text.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|var|class|enum)\s+(\w+)/gm),
      ]
        .map((m) => m[1]!)
        .filter((name) => !/^[A-Z]/.test(name) || /^[A-Z0-9_]+$/.test(name));
      const reexports = [...text.matchAll(/^export\s+\{([^}]*)\}/gm)]
        .flatMap((m) => m[1]!.split(","))
        .map((s) => s.trim())
        .filter((s) => s && !s.startsWith("type "));
      expect({ values, reexports }).toEqual({ values: [], reexports: [] });
    });
});
