// PR-UDF-169 (R1-D-717): the life of a file in `TRANSIENT`.
import { describe, expect, it } from "vitest";
import {
  compartmentAllowed,
  presignNoCache,
  promotedObjectMeta,
  transientDay,
  transientOver,
  transientRefusal,
  transientSeconds,
} from "./storage.js";

const now = new Date("2026-12-29T23:59:59Z");
const life = (days: number, purpose = "scan") => ({ purpose, lastDay: transientDay(now, days) });

describe("PR-UDF-169: a file that lives for days", () => {
  it("has a life of 1 to 30 days, counted in days of UTC", () => {
    expect(transientDay(now, 7)).toBe("2027-01-05");
    for (const d of [1, 7, 30])
      expect(transientRefusal({ bucketClass: "TRANSIENT", transient: life(d) }, now)).toBeNull();
    for (const d of [-1, 0, 31])
      expect(transientRefusal({ bucketClass: "TRANSIENT", transient: life(d) }, now)).toBe(
        "life_days",
      );
    for (const lastDay of ["", "soon", "2027-1-5", "2027-01-05T00:00:00Z"])
      expect(
        transientRefusal(
          { bucketClass: "TRANSIENT", transient: { purpose: "scan", lastDay } },
          now,
        ),
      ).toBe("life_days");
  });

  it("needs a purpose, and no other class takes a life", () => {
    expect(transientRefusal({ bucketClass: "TRANSIENT" }, now)).toBe("life_missing");
    expect(transientRefusal({ bucketClass: "TRANSIENT", transient: life(7, "A word") }, now)).toBe(
      "life_purpose",
    );
    expect(transientRefusal({ bucketClass: "REGULATED", transient: life(7) }, now)).toBe(
      "life_class",
    );
    expect(transientRefusal({ bucketClass: "REGULATED" }, now)).toBeNull();
  });

  it("is over from the day after its last one, and without a day at once", () => {
    expect(transientOver("2026-12-29", now)).toBe(false);
    expect(transientOver("2026-12-29", new Date("2026-12-30T00:00:00Z"))).toBe(true);
    expect(transientOver(undefined, now)).toBe(true);
    expect(transientOver("never", now)).toBe(true);
  });

  it("ends a link with the last day", () => {
    expect(transientSeconds("2026-12-30", 300, now)).toBe(300);
    expect(transientSeconds("2026-12-29", 300, now)).toBe(1);
    expect(transientSeconds("2026-12-28", 300, now)).toBe(0);
    expect(transientSeconds(undefined, 300, now)).toBe(0);
  });

  it("leaves its last day behind when it is promoted, takes no compartment and is never cached", () => {
    const meta = { bucketClass: "TRANSIENT", keyRef: "lender:a", transient: life(7) } as const;
    expect(promotedObjectMeta(meta, { bucketClass: "REGULATED" })).toEqual({
      bucketClass: "REGULATED",
      keyRef: "lender:a",
    });
    expect(compartmentAllowed("TRANSIENT", "SEALED")).toBe(false);
    expect(presignNoCache("TRANSIENT")).toBe(true);
  });
});
