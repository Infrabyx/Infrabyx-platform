// Cashfree Verification Suite stub (R1-D-758), with the paths, fields and statuses of Cashfree's
// published SDK `cashfree-verification` 4.0.1 and no others. Proves the adapter's logic only; the
// sandbox leg proves the vendor. Test identities only.
import { stubCredential, startStub, type VendorStub } from "./http.js";

export interface CashfreeKycStub extends VendorStub {
  clientId: string;
  clientSecret: string;
  pan: { pan: string; name: string; unknownPan: string };
  /** `a` and `same` are one person, `other` another; the frames read as live. JPEG by their first bytes. */
  faces: { a: Buffer; same: Buffer; other: Buffer };
  frames: Buffer[];
  livenessChecks(): number;
  faceMatches(): number;
  /** The next score is this raw value. */
  scoreOnce(raw: unknown): void;
  /** The next liveness answer has this status. */
  livenessStatusOnce(status: string): void;
}

const photo = (name: string) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`cashfree-stub-${name}`)]);

export async function startCashfreeKycStub(): Promise<CashfreeKycStub> {
  const ref: { s?: CashfreeKycStub } = {};
  let seq = 1000;
  let liveness = 0;
  let matches = 0;
  let score: { raw: unknown } | undefined;
  let liveStatus: string | undefined;
  const scored = (v: number): unknown => {
    const n = score;
    score = undefined;
    return n ? n.raw : v;
  };
  const stub = await startStub(async (r) => {
    const s = ref.s!;
    if (!r.headers["x-client-id"])
      return { status: 400, body: { message: "x-client-id is missing in the request." } };
    if (r.headers["x-client-id"] !== s.clientId || r.headers["x-client-secret"] !== s.clientSecret)
      return { status: 401, body: { message: "Invalid clientId and clientSecret combination" } };
    if (r.method !== "POST") return { status: 404 };
    if (r.path === "/pan") {
      const b = r.json<{ pan?: string; name?: string }>();
      if (!b.pan) return { status: 400, body: { message: "pan is missing in the request." } };
      if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(b.pan))
        return { status: 400, body: { message: "Enter valid PAN." } };
      const known = b.pan === s.pan.pan;
      return {
        status: 200,
        body: {
          pan: b.pan,
          reference_id: ++seq,
          name_provided: b.name,
          valid: known,
          message: known ? "VALID" : "Invalid PAN",
          ...(known ? { registered_name: s.pan.name.toUpperCase(), father_name: "TEST" } : {}),
        },
      };
    }
    const type = r.headers["content-type"] ?? "";
    if (!type.startsWith("multipart/form-data")) return { status: 400 };
    const form = await new Response(new Uint8Array(r.body), {
      headers: { "content-type": type },
    }).formData();
    const id = form.get("verification_id");
    if (typeof id !== "string" || !/^[A-Za-z0-9._-]{1,50}$/.test(id)) return { status: 400 };
    const file = async (k: string) => {
      const f = form.get(k);
      return f && typeof f !== "string" ? Buffer.from(await f.arrayBuffer()) : undefined;
    };
    if (r.path === "/face-match") {
      const [a, b] = [await file("first_image"), await file("second_image")];
      if (!a || !b) return { status: 400 };
      matches++;
      const one = (x: Buffer) => x.equals(s.faces.a) || x.equals(s.faces.same);
      return {
        status: 200,
        body: {
          status: "SUCCESS",
          ref_id: ++seq,
          verification_id: id,
          face_match_score: scored(one(a) && one(b) ? 0.94 : 0.18),
        },
      };
    }
    if (r.path === "/face-liveness") {
      const image = await file("image");
      if (!image) return { status: 400 };
      liveness++;
      const live = s.frames.some((f) => f.equals(image));
      const status = liveStatus ?? "SUCCESS";
      liveStatus = undefined;
      return {
        status: 200,
        body: {
          reference_id: ++seq,
          verification_id: id,
          status,
          liveness: live,
          liveness_score: scored(live ? 0.91 : 0.3),
        },
      };
    }
    return { status: 404 };
  });
  ref.s = Object.assign(stub, {
    clientId: `cf-${stubCredential().slice(0, 12)}`,
    clientSecret: stubCredential(),
    pan: { pan: "AAAPZ1234C", name: "Asha Rao", unknownPan: "ZZZPZ9999Z" },
    faces: { a: photo("face-a"), same: photo("face-a-2"), other: photo("face-b") },
    frames: [1, 2, 3].map((i) => photo(`frame-${i}`)),
    livenessChecks: () => liveness,
    faceMatches: () => matches,
    scoreOnce: (raw: unknown) => {
      score = { raw };
    },
    livenessStatusOnce: (st: string) => {
      liveStatus = st;
    },
  });
  return ref.s;
}
