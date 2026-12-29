// A credit information company that does not exist, for the frame of `experian`, `equifax` and `crif`
// (R1-D-759). Its interface is INVENTED here, on purpose unlike any real one and unlike JSON: lines of
// `key=value`. It proves the frame and shows a member what a dialect has to give; it says nothing about
// how those three speak. Test identities only.
//
//   POST /ask          who=<pan>;name=<name>;mine=<our id>;footprint=yes|no
//   GET  /ask/<id>     the same answer again
//   answer             id=<id> / mine=<our id> / state=done|later|nobody, then for `done`:
//                      score=<n>, asked=<day> …, line=<lender>|<kind>|<limit>|<owed>|<late>|<instalment or ->|<opened>
import { stubCredential, startStub, type VendorStub } from "./http.js";

export interface MemberBureauStub extends VendorStub {
  key: string;
  subjects: {
    known: { pan: string; name: string };
    noHit: { pan: string; name: string };
    pending: { pan: string; name: string };
  };
  complete(id: string): void;
  reportRemarks(text: string | undefined): void;
}

export async function startMemberBureauStub(): Promise<MemberBureauStub> {
  const ref: { s?: MemberBureauStub } = {};
  const asks = new Map<string, { id: string; mine: string; pan: string; state: string }>();
  const asked = new Map<string, string[]>();
  let remarks: string | undefined;
  let seq = 0;
  const answer = (a: { id: string; mine: string; pan: string; state: string }) => ({
    status: 200,
    body: [
      `id=${a.id}`,
      `mine=${a.mine}`,
      `state=${a.state}`,
      ...(a.state === "done"
        ? [
            `who=${a.pan}`,
            "score=742",
            ...(asked.get(a.pan) ?? []).map((d) => `asked=${d}`),
            "line=bank|credit_card|100000|25000|0|-|2021-04-01",
            "line=nbfc|personal_loan|500000|310000|15|15000|2022-01-15",
            ...(remarks !== undefined ? [`remarks=${remarks}`] : []),
          ]
        : []),
    ].join("\n"),
  });
  const stub = await startStub((r) => {
    const s = ref.s!;
    if (r.headers["x-key"] !== s.key) return { status: 401 };
    if (r.method === "POST" && r.path === "/ask") {
      const b = new Map(
        r.body
          .toString("utf8")
          .split(";")
          .map((x) => x.split("=") as [string, string]),
      );
      const pan = b.get("who");
      const mine = b.get("mine");
      if (!pan || !mine || !b.get("name")) return { status: 400 };
      const known = pan === s.subjects.known.pan || pan === s.subjects.pending.pan;
      if (known && b.get("footprint") === "yes")
        asked.set(pan, [...(asked.get(pan) ?? []), new Date().toISOString().slice(0, 10)]);
      const a = {
        id: `Q${String(++seq)}`,
        mine,
        pan,
        state: !known ? "nobody" : pan === s.subjects.pending.pan ? "later" : "done",
      };
      asks.set(a.id, a);
      return answer(a);
    }
    const a = asks.get(/^\/ask\/(Q[0-9]+)$/.exec(r.path)?.[1] ?? "");
    return r.method === "GET" && a ? answer(a) : { status: 404 };
  });
  ref.s = Object.assign(stub, {
    key: stubCredential(),
    subjects: {
      known: { pan: "AAAPZ1234C", name: "Asha Rao" },
      noHit: { pan: "ZZZPZ9999Z", name: "No Record" },
      pending: { pan: "BBBPZ5678D", name: "Ravi Kumar" },
    },
    complete(id: string) {
      const a = asks.get(id);
      if (a?.state !== "later") throw new Error(`no pending request ${id}`);
      a.state = "done";
    },
    reportRemarks(text: string | undefined) {
      remarks = text;
    },
  });
  return ref.s;
}
