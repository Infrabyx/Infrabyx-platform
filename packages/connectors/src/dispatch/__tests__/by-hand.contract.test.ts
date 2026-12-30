// DISPATCH contract legs (Equator PR-EQ-1010; R1-D-794): `by-hand` with a person played by the test,
// and the fake. Then what only the adapter by hand promises.
import { describe, expect, it } from "vitest";
import type { DispatchRequest } from "@infrabyx/contracts/ports";
import { sha256Hex, ulid } from "@infrabyx/crypto";
import {
  defineContractSuite,
  dispatchContractCases,
  FakeDispatch,
  MemoryStorage,
  type ScriptedDispatch,
} from "@infrabyx/testing";
import { ByHandDispatch, MemoryDispatchStore } from "../index.js";

const PREFIX = "tenant/tnt_a/dispatch";
const by = { type: "user", id: "usr_clerk" } as const;
const NOW = Date.parse("2026-12-30T10:00:00Z");

/** Scans are put into the store first, as the product's upload does. */
function setup(enabled = true) {
  const storage = new MemoryStorage();
  const store = new MemoryDispatchStore();
  const state = { enabled };
  const p = new ByHandDispatch({ enabled: () => state.enabled, storage, store, now: () => NOW });
  let n = 0;
  const scan = async (prefix = PREFIX) => {
    const body = new TextEncoder().encode(`scan ${++n}`);
    const file = { storageKey: `${prefix}/${ulid()}.pdf`, sha256: sha256Hex(body) };
    await storage.put(file.storageKey, body, { bucketClass: "GENERAL", sha256: file.sha256 });
    return { file, contentType: "application/pdf" };
  };
  return { p, storage, store, state, scan };
}
const LETTER = new TextEncoder().encode("the letter");
const request = (over: Partial<DispatchRequest> = {}): DispatchRequest => ({
  initiatedBy: { type: "user", id: "usr_case_manager" },
  channel: "india_post_speed_post",
  document: {
    storageKey: "tenant/tnt_a/letters/01J9ZC9Q2K7M8N3P4R5S6T7V8W.pdf",
    sha256: sha256Hex(LETTER),
  },
  addressee: {
    name: "A Party",
    lines: ["12 Example Road"],
    city: "Pune",
    state: "Maharashtra",
    pincode: "411001",
  },
  purpose: "case.notice",
  subjectRef: "case_0001",
  evidencePrefix: PREFIX,
  idempotencyKey: "letter-key-0001",
  ...over,
});

describe("@IPB-01-15 DISPATCH hermetic leg (by-hand)", () => {
  const s = setup();
  const scripts = new Map<string, ScriptedDispatch>();
  // A step of the script is what the person writes down. The port's calls wait for it.
  let steps: Promise<unknown> = Promise.resolve();
  const step = async (id: string) => {
    const { state } = await s.p.status(id);
    const row = await s.store.get(id);
    const outcome = scripts.get(row!.request.addressee.pincode) ?? "deliver";
    if (state === "queued")
      return outcome === "fail"
        ? s.p.notSent(id, { by, reason: "The address is not complete" })
        : s.p.booked(id, { by, trackingId: "EX000000001IN", receipt: await s.scan() });
    if (state === "booked") return s.p.moved(id, { by, code: "IT", description: "On its way" });
    return outcome === "return"
      ? s.p.returned(id, { by, reason: "refused", proof: await s.scan() })
      : s.p.delivered(id, { by, proof: await s.scan() });
  };
  const after =
    <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A) => {
      await steps;
      return f(...a);
    };
  const port = new Proxy(s.p, {
    get(t, k) {
      const v = Reflect.get(t, k);
      return typeof v === "function" ? after(v.bind(t)) : v;
    },
  });
  defineContractSuite(
    "DISPATCH",
    () => port,
    dispatchContractCases({
      script: (pincode, outcome) => void scripts.set(pincode, outcome),
      advance: (id) => {
        steps = steps.then(() => step(id));
      },
    }),
    { leg: "hermetic" },
  );
});

describe("@IPB-01-15 DISPATCH hermetic leg (fake-dispatch, the alternative)", () => {
  const fake = new FakeDispatch();
  defineContractSuite("DISPATCH", () => fake, dispatchContractCases(fake), { leg: "hermetic" });
});

describe("R1-D-794 letters by hand", () => {
  it("takes no letter while it is off, and still lets a person finish an older one", async () => {
    const { p, state, scan } = setup();
    const { dispatchId } = await p.dispatch(request());
    state.enabled = false;
    await expect(p.dispatch(request({ idempotencyKey: "letter-key-0002" }))).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "adapter_disabled" },
    });
    expect((await p.health()).status).toBe("down");
    const st = await p.booked(dispatchId, { by, trackingId: "ab-1234", receipt: await scan() });
    expect(st).toMatchObject({ state: "booked", trackingId: "AB-1234" });
  });

  it("lists what is to be printed, and gives the document only while it is the one named", async () => {
    const { p, storage, scan } = setup();
    const r = request();
    const { dispatchId } = await p.dispatch(r);
    expect(await p.waiting()).toEqual([
      {
        dispatchId,
        channel: r.channel,
        purpose: r.purpose,
        subjectRef: r.subjectRef,
        addressee: r.addressee,
      },
    ]);
    await storage.put(r.document.storageKey, LETTER, {
      bucketClass: "GENERAL",
      sha256: r.document.sha256,
    });
    expect((await p.letter(dispatchId)).body).toEqual(LETTER);
    const other = new TextEncoder().encode("another letter");
    await storage.put(r.document.storageKey, other, {
      bucketClass: "GENERAL",
      sha256: sha256Hex(other),
    });
    await expect(p.letter(dispatchId)).rejects.toMatchObject({ code: "IPB-PORT-003" });
    await p.booked(dispatchId, { by, trackingId: "EX000000002IN", receipt: await scan() });
    expect(await p.waiting()).toEqual([]);
    await expect(p.letter(dispatchId)).rejects.toMatchObject({ code: "IPB-PORT-003" });
    await expect(p.waiting(0)).rejects.toThrow(RangeError);
  });

  it("only a person writes something down", async () => {
    const { p, scan } = setup();
    const { dispatchId } = await p.dispatch(request());
    for (const type of ["agent", "service"])
      await expect(
        p.booked(dispatchId, {
          by: { type, id: "someone" } as never,
          trackingId: "EX000000003IN",
          receipt: await scan(),
        }),
      ).rejects.toMatchObject({ code: "IPB-SEC-004" });
    expect((await p.status(dispatchId)).state).toBe("queued");
  });

  it("takes a scan only from the letter's own place, and only with the bytes that were named", async () => {
    const { p, scan } = setup();
    const { dispatchId } = await p.dispatch(request());
    const trackingId = "EX000000004IN";
    await expect(
      p.booked(dispatchId, { by, trackingId, receipt: await scan("tenant/tnt_b/dispatch") }),
    ).rejects.toThrow(RangeError);
    const good = await scan();
    await expect(
      p.booked(dispatchId, {
        by,
        trackingId,
        receipt: { ...good, file: { ...good.file, sha256: "b".repeat(64) } },
      }),
    ).rejects.toMatchObject({ code: "IPB-PORT-003" });
    await expect(
      p.booked(dispatchId, { by, trackingId, receipt: { ...good, contentType: "text/html" } }),
    ).rejects.toThrow(RangeError);
    await expect(
      p.dispatch(
        request({ idempotencyKey: "letter-key-0009", evidencePrefix: "tenant/tnt_b/dispatch" }),
      ),
    ).rejects.toThrow(RangeError);
  });

  it("keeps the order of time, and takes the proof of delivery later, once", async () => {
    const { p, scan } = setup();
    const { dispatchId } = await p.dispatch(request());
    const book = { by, trackingId: "EX000000005IN", receipt: await scan() };
    await expect(p.booked(dispatchId, { ...book, at: "2026-12-31T10:00:00Z" })).rejects.toThrow(
      /future/,
    );
    await expect(p.booked(dispatchId, { ...book, at: "yesterday" })).rejects.toThrow(RangeError);
    await p.booked(dispatchId, { ...book, at: "2026-12-28T10:00:00+05:30" });
    await expect(p.delivered(dispatchId, { by, at: "2026-12-27T10:00:00Z" })).rejects.toThrow(
      /before/,
    );
    const st = await p.delivered(dispatchId, { by, at: "2026-12-29T09:00:00Z" });
    expect(st).toMatchObject({
      bookedAt: "2026-12-28T04:30:00.000Z",
      deliveredAt: "2026-12-29T09:00:00.000Z",
    });
    const no = { code: "IPB-PORT-003" };
    await expect(p.storeProof(dispatchId, "proof_of_delivery")).rejects.toMatchObject(no);
    await expect(
      p.addProof(dispatchId, "proof_of_return", { by, proof: await scan() }),
    ).rejects.toMatchObject(no);
    const proof = await p.addProof(dispatchId, "proof_of_delivery", { by, proof: await scan() });
    expect(await p.storeProof(dispatchId, "proof_of_delivery")).toEqual(proof);
    await expect(
      p.addProof(dispatchId, "proof_of_delivery", { by, proof: await scan() }),
    ).rejects.toMatchObject(no);
    await expect(p.returned(dispatchId, { by, reason: "refused" })).rejects.toMatchObject(no);
  });

  it("two people at once: the second is told to read again", async () => {
    const { p, scan, store } = setup();
    const { dispatchId } = await p.dispatch(request());
    const receipt = await scan();
    const both = await Promise.allSettled([
      p.booked(dispatchId, { by, trackingId: "EX000000006IN", receipt }),
      p.booked(dispatchId, { by, trackingId: "EX000000007IN", receipt }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await store.get(dispatchId))!.version).toBe(2);
    expect((await store.get(dispatchId))!.proofs).toHaveLength(1);
  });
});
