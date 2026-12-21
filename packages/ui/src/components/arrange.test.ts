// arrangeSections and customiseSections (PR-FBX-15 plan §6.3; R1-D-512).
import { describe, expect, it } from "vitest";
import { arrangeSections, customiseSections } from "./arrange.js";

const S = ["kyc", "loans", "fees", "brand"].map((id) => ({ id }));
const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);

describe("arrangeSections", () => {
  it("keeps the page's order with no arrangement", () => {
    const a = arrangeSections(S, null);
    expect([ids(a.pinned), ids(a.shown), ids(a.hidden)]).toEqual([
      [],
      ["kyc", "loans", "fees", "brand"],
      [],
    ]);
  });

  it("puts pinned first, follows the person's order, sets hidden apart", () => {
    const a = arrangeSections(S, { order: ["fees", "loans"], pinned: ["brand"], hidden: ["kyc"] });
    expect([ids(a.pinned), ids(a.shown), ids(a.hidden)]).toEqual([
      ["brand"],
      ["fees", "loans"],
      ["kyc"],
    ]);
  });

  it("drops sections the page no longer has and adds new ones at the end", () => {
    const a = arrangeSections(S, { order: ["gone", "fees"], pinned: ["gone"], hidden: ["gone"] });
    expect(ids(a.shown)).toEqual(["fees", "kyc", "loans", "brand"]);
    expect(a.pinned).toEqual([]);
  });

  it("lets hidden win over pinned", () => {
    const a = arrangeSections(S, { pinned: ["kyc"], hidden: ["kyc"] });
    expect(ids(a.pinned)).toEqual([]);
    expect(ids(a.hidden)).toEqual(["kyc"]);
  });
});

describe("customiseSections", () => {
  const all = S.map((s) => s.id);
  it("pins, unpins, hides, shows and moves", () => {
    let p = customiseSections(all, null, "pin:fees");
    expect(p).toEqual({ order: ["kyc", "loans", "brand"], pinned: ["fees"] });
    p = customiseSections(all, p, "hide:kyc");
    expect(p).toEqual({ order: ["loans", "brand"], pinned: ["fees"], hidden: ["kyc"] });
    p = customiseSections(all, p, "down:loans");
    expect(p.order).toEqual(["brand", "loans"]);
    p = customiseSections(all, p, "show:kyc");
    expect(p).toEqual({ order: ["brand", "loans", "kyc"], pinned: ["fees"] });
    p = customiseSections(all, p, "unpin:fees");
    expect(p).toEqual({ order: ["fees", "brand", "loans", "kyc"] });
  });

  it("ignores an unknown section or action, and the ends of the list", () => {
    const p = { order: ["kyc", "loans", "fees", "brand"] };
    expect(customiseSections(all, p, "pin:nope")).toEqual(p);
    expect(customiseSections(all, p, "explode:kyc")).toEqual(p);
    expect(customiseSections(all, p, "up:kyc")).toEqual(p);
    expect(customiseSections(all, p, "down:brand")).toEqual(p);
  });

  it("resets to the page's own order", () => {
    expect(customiseSections(all, { pinned: ["kyc"] }, "reset")).toEqual({});
  });
});
