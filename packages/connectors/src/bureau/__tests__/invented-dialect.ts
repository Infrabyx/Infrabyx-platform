// The dialect for the invented CIC of testing's member-bureau stub (R1-D-759). No CIC has this interface.
import type { BureauSummary, CreditBureau } from "@infrabyx/contracts/ports";
import { dpdBucket, enquiryCounts, type BureauDialect } from "../frame.js";

/** What a member writes in its own repository; here for the invented CIC. */
export const inventedDialect = (bureau: CreditBureau, key: () => string): BureauDialect => {
  const lines = (b: Uint8Array) =>
    new TextDecoder()
      .decode(b)
      .split("\n")
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i), l.slice(i + 1)] as const;
      });
  const one = (l: ReturnType<typeof lines>, k: string) => l.find(([x]) => x === k)?.[1];
  const states = { done: "ready", later: "pending", nobody: "no_hit" } as const;
  return {
    bureau,
    host: "bureau.example.test",
    headers: () => ({ "x-key": key() }),
    pull: (r, pullId) => ({
      method: "POST",
      path: "/ask",
      contentType: "text/plain",
      body: `who=${r.subject.pan};name=${r.subject.name};mine=${pullId};footprint=${r.enquiry === "hard" ? "yes" : "no"}`,
    }),
    readBack: (id) => ({ method: "GET", path: `/ask/${encodeURIComponent(id)}` }),
    answer(body) {
      const l = lines(body);
      const state = states[one(l, "state") as keyof typeof states];
      if (!state) throw new Error("a state that the document does not name");
      const summary = (now: Date): BureauSummary => ({
        score: Number(one(l, "score")),
        scoreVersion: "invented-1",
        tradelines: l
          .filter(([k]) => k === "line")
          .map(([, v]) => {
            const [lender, kind, limit, owed, late, emi, opened] = v.split("|");
            return {
              lenderType: lender === "bank" ? "bank" : "nbfc",
              accountType: kind!,
              ownership: "individual",
              sanctionedPaise: Number(limit) * 100,
              currentPaise: Number(owed) * 100,
              overduePaise: 0,
              emiPaise: emi === "-" ? null : Number(emi) * 100,
              worstDpd12m: dpdBucket(Number(late)),
              currentDpd: "0",
              status: "active",
              openedOn: opened!,
            };
          }),
        enquiries: enquiryCounts(
          l.filter(([k]) => k === "asked").map(([, v]) => v),
          now,
        ),
      });
      return {
        requestId: one(l, "id") ?? "",
        pullId: one(l, "mine"),
        state,
        formatVersion: `${bureau}-invented-1`,
        ...(state === "ready"
          ? { report: { bytes: body, contentType: "text/plain", extension: "txt" }, summary }
          : {}),
      };
    },
    eventPullId: (b) => one(lines(b), "mine"),
    probe: { method: "POST", path: "/ask", body: "" },
  };
};
