// DISPATCH adapter `by-hand` (Equator PR-EQ-1010; R1-D-794): a person of the tenant prints the letter,
// takes it to the post office or gives it to a courier, and writes down what they were told. Nothing
// external is called, nothing is bought and there is no account. Off behind
// `int.dispatch.by_hand.enabled` (default false).
//
//   waiting    the list of letters to print, with their addresses.
//   letter     the document to print. It is given only if it still has the SHA-256 of the request.
//   booked     the number of the article and the receipt: the letter is on its way.
//   moved      what the post's own page says in between.
//   delivered, returned, notSent    the end of it.
//   addProof   the scan of a proof that comes later than the news.
//
// Only a person writes something down, never an agent or a job. Each scan is read back from STORAGE and
// its SHA-256 compared, and it lies under the evidence prefix of the request. What a person writes is
// their own word: nobody outside has confirmed it, and `status` cannot say more than that.
//
// The rows are the product's: it keeps them in a table of its own under row security, with a unique
// index on the key, and calls these methods inside its kernel mutation, so that the ledger entry is
// written in the same transaction. A row holds a postal address: personal data, never logged.
import { PortError } from "@infrabyx/contracts/errors";
import {
  DispatchRequest,
  DocFileRef,
  FINAL_DISPATCH_STATES,
  type AdapterDescriptor,
  type DispatchHandle,
  type DispatchPort,
  type DispatchProof,
  type DispatchProofKind,
  type DispatchStatus,
  type PortHealth,
  type PostalAddress,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { canonicalDigest, newId, sha256Hex } from "@infrabyx/crypto";

const ADAPTER = "by-hand";
/** Clock skew allowed on what a person writes down. */
const SKEW_MS = 5 * 60_000;
const TRACKING_ID = /^[A-Z0-9][A-Z0-9-]{3,39}$/;
const REASON = /^[a-z][a-z0-9_]{1,59}$/;
const CONTENT_TYPES = ["application/pdf", "image/jpeg", "image/png"];

/** One letter, as the product keeps it. */
export interface StoredDispatch {
  request: DispatchRequest;
  /** Of the request: another request under the same key is refused. */
  digest: string;
  status: DispatchStatus;
  proofs: DispatchProof[];
  /** Who wrote down the last step. */
  notedBy: string | null;
  /** Counts the changes, from 1. */
  version: number;
}

export interface DispatchStore {
  /** Adds the row, or gives the one that already has this key. The key is unique. */
  add(row: StoredDispatch): Promise<StoredDispatch>;
  get(dispatchId: string): Promise<StoredDispatch | null | undefined>;
  /** Replaces the row if its version is still `was`; `false` if it is not. */
  replace(row: StoredDispatch, was: number): Promise<boolean>;
  /** Rows in the state `queued`, the oldest first. */
  waiting(limit: number): Promise<StoredDispatch[]>;
}

/** What each step needs: who writes it down, and when it happened. */
export interface ByHandNote {
  by: { type: "user"; id: string };
  /** ISO 8601 instant; now without it. */
  at?: string;
}

/** A scan that is already in the tenant's STORAGE, under the evidence prefix of the request. */
export interface ByHandProof {
  file: DocFileRef;
  contentType: string;
}

export interface ByHandDispatchOptions {
  /** `int.dispatch.by_hand.enabled`, read for every new letter (default false). */
  enabled: () => Promise<boolean> | boolean;
  storage: Pick<StoragePort, "get">;
  store: DispatchStore;
  now?: () => number;
}

const refused = (detail: string) =>
  new PortError("IPB-PORT-003", "DISPATCH", { adapter: ADAPTER, detail });

export class ByHandDispatch implements DispatchPort {
  readonly descriptor: AdapterDescriptor = {
    port: "DISPATCH",
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };

  constructor(private readonly o: ByHandDispatchOptions) {}

  async health(): Promise<PortHealth> {
    let up = false;
    try {
      up = await this.o.enabled();
    } catch {
      // The setting cannot be read: off.
    }
    return {
      status: up ? "up" : "down",
      latency_ms: 0,
      checked_at: new Date(this.now()).toISOString(),
      detail: { probed: false },
    };
  }

  async dispatch(raw: DispatchRequest): Promise<DispatchHandle> {
    if (!(await this.o.enabled()))
      throw new PortError("IPB-PORT-001", "DISPATCH", {
        adapter: ADAPTER,
        detail: "letters by hand are off (int.dispatch.by_hand.enabled)",
        meta: { reason: "adapter_disabled", definite: true },
      });
    if ((raw as { initiatedBy?: { type?: string } })?.initiatedBy?.type === "agent")
      throw new PortError("IPB-SEC-004", "DISPATCH", {
        adapter: ADAPTER,
        detail: "an agent never sends a dispatch",
      });
    const request = DispatchRequest.parse(raw);
    // Two tenants never meet in one letter.
    if (!request.document.storageKey.startsWith(tenantOf(request.evidencePrefix)))
      throw new RangeError("the document and its evidence belong to one tenant");
    const digest = canonicalDigest(request);
    const row = await this.o.store.add({
      request,
      digest,
      status: {
        dispatchId: newId("dsp"),
        channel: request.channel,
        state: "queued",
        trackingId: null,
        purpose: request.purpose,
        documentSha256: request.document.sha256,
        bookedAt: null,
        deliveredAt: null,
        returnReason: null,
        events: [],
      },
      proofs: [],
      notedBy: null,
      version: 1,
    });
    if (row.digest !== digest)
      throw new PortError("IPB-PORT-004", "DISPATCH", {
        adapter: ADAPTER,
        meta: { key: request.idempotencyKey },
      });
    return handle(row);
  }

  async status(dispatchId: string): Promise<DispatchStatus> {
    return structuredClone((await this.row(dispatchId)).status);
  }

  async storeProof(dispatchId: string, kind: DispatchProofKind): Promise<DispatchProof> {
    const row = await this.row(dispatchId);
    const have = row.proofs.find((p) => p.kind === kind);
    if (!have) throw refused(`no ${kind} was added to this letter, which is ${row.status.state}`);
    return structuredClone(have);
  }

  async cancel(dispatchId: string): Promise<DispatchHandle> {
    const row = await this.row(dispatchId);
    if (FINAL_DISPATCH_STATES.includes(row.status.state)) return handle(row);
    if (row.status.state !== "queued") throw refused("a booked dispatch is not cancelled");
    return handle(await this.write(row, (s) => void (s.state = "cancelled")));
  }

  /** The letters to print, the oldest first; 1 to 200. */
  async waiting(limit = 50): Promise<
    {
      dispatchId: string;
      channel: DispatchRequest["channel"];
      purpose: string;
      subjectRef: string;
      addressee: PostalAddress;
    }[]
  > {
    if (!Number.isInteger(limit) || limit < 1 || limit > 200)
      throw new RangeError("limit is a whole number from 1 to 200");
    return (await this.o.store.waiting(limit)).map(({ request: r, status }) => ({
      dispatchId: status.dispatchId,
      channel: r.channel,
      purpose: r.purpose,
      subjectRef: r.subjectRef,
      addressee: structuredClone(r.addressee),
    }));
  }

  /** The document to print, if it is still the one that was asked for. */
  async letter(dispatchId: string): Promise<{ addressee: PostalAddress; body: Uint8Array }> {
    const row = await this.row(dispatchId);
    if (row.status.state !== "queued") throw refused(`this letter is ${row.status.state}`);
    return {
      addressee: structuredClone(row.request.addressee),
      body: await this.checked(row.request.document, "the document"),
    };
  }

  /** It was handed in: the number of the article and a scan of the receipt. */
  async booked(
    dispatchId: string,
    n: ByHandNote & { trackingId: string; receipt: ByHandProof },
  ): Promise<DispatchStatus> {
    const row = await this.row(dispatchId);
    if (row.status.state !== "queued") throw refused(`this letter is ${row.status.state}`);
    const trackingId = n.trackingId.trim().toUpperCase();
    if (!TRACKING_ID.test(trackingId))
      throw new RangeError("trackingId is the number on the receipt: 4 to 40 letters and digits");
    const at = this.at(row, n);
    const proof = await this.proof(row, "booking_receipt", n.receipt, trackingId);
    return this.noted(row, n, proof, (s) => {
      s.state = "booked";
      s.trackingId = trackingId;
      s.bookedAt = at;
      s.events.push({ at, code: "BOOKED", description: "Handed in", location: null });
    });
  }

  /** What the carrier's own page says while the letter is on its way. */
  async moved(
    dispatchId: string,
    n: ByHandNote & { code: string; description: string; location?: string },
  ): Promise<DispatchStatus> {
    const row = await this.onItsWay(dispatchId);
    const [code, description] = [short(n.code, 40, "code"), short(n.description, 300, "text")];
    const location = n.location === undefined ? null : short(n.location, 120, "location");
    const at = this.at(row, n);
    return this.noted(row, n, null, (s) => {
      s.state = "in_transit";
      s.events.push({ at, code, description, location });
    });
  }

  async delivered(
    dispatchId: string,
    n: ByHandNote & { proof?: ByHandProof },
  ): Promise<DispatchStatus> {
    const row = await this.onItsWay(dispatchId);
    const at = this.at(row, n);
    const proof = n.proof
      ? await this.proof(row, "proof_of_delivery", n.proof, row.status.trackingId)
      : null;
    return this.noted(row, n, proof, (s) => {
      s.state = "delivered";
      s.deliveredAt = at;
      s.events.push({ at, code: "DELIVERED", description: "Delivered", location: null });
    });
  }

  /** `reason` is a code, such as `refused`, `addressee_left` or `insufficient_address`. */
  async returned(
    dispatchId: string,
    n: ByHandNote & { reason: string; proof?: ByHandProof },
  ): Promise<DispatchStatus> {
    const row = await this.onItsWay(dispatchId);
    if (!REASON.test(n.reason)) throw new RangeError("reason is a code in small letters");
    const at = this.at(row, n);
    const proof = n.proof
      ? await this.proof(row, "proof_of_return", n.proof, row.status.trackingId)
      : null;
    return this.noted(row, n, proof, (s) => {
      s.state = "returned";
      s.returnReason = n.reason;
      s.events.push({ at, code: "RETURNED", description: "Came back", location: null });
    });
  }

  /** It was not handed in and will not be. A new letter takes a new key. */
  async notSent(dispatchId: string, n: ByHandNote & { reason: string }): Promise<DispatchStatus> {
    const row = await this.row(dispatchId);
    if (row.status.state !== "queued") throw refused(`this letter is ${row.status.state}`);
    const description = short(n.reason, 300, "reason");
    const at = this.at(row, n);
    return this.noted(row, n, null, (s) => {
      s.state = "failed";
      s.events.push({ at, code: "NOT_SENT", description, location: null });
    });
  }

  /** The scan that came after the news. A proof is added once and never replaced. */
  async addProof(
    dispatchId: string,
    kind: "proof_of_delivery" | "proof_of_return",
    n: ByHandNote & { proof: ByHandProof },
  ): Promise<DispatchProof> {
    const row = await this.row(dispatchId);
    const state = kind === "proof_of_delivery" ? "delivered" : "returned";
    if (row.status.state !== state) throw refused(`no ${kind} for a letter that is not ${state}`);
    if (row.proofs.some((p) => p.kind === kind)) throw refused(`this letter has its ${kind}`);
    const proof = await this.proof(row, kind, n.proof, row.status.trackingId);
    await this.noted(row, n, proof, () => undefined);
    return proof;
  }

  private now(): number {
    return this.o.now ? this.o.now() : Date.now();
  }

  private async row(dispatchId: string): Promise<StoredDispatch> {
    const row = await this.o.store.get(dispatchId);
    if (!row)
      throw new PortError("IPB-PORT-005", "DISPATCH", {
        adapter: ADAPTER,
        detail: "no such letter",
      });
    return row;
  }

  private async onItsWay(dispatchId: string): Promise<StoredDispatch> {
    const row = await this.row(dispatchId);
    if (row.status.state !== "booked" && row.status.state !== "in_transit")
      throw refused(`this letter is ${row.status.state}`);
    return row;
  }

  /** The instant of a step: not in the future, and not before the one before it. */
  private at(row: StoredDispatch, n: ByHandNote): string {
    if (n.at === undefined) return new Date(this.now()).toISOString();
    const t = Date.parse(n.at);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(n.at) || Number.isNaN(t))
      throw new RangeError("at is an ISO 8601 instant");
    if (t > this.now() + SKEW_MS) throw new RangeError("at is in the future");
    const before = row.status.events.at(-1);
    if (before && t < Date.parse(before.at))
      throw new RangeError("at is before the step that was written down last");
    return new Date(t).toISOString();
  }

  private async checked(ref: DocFileRef, what: string): Promise<Uint8Array> {
    const { body } = await this.o.storage.get(ref.storageKey);
    if (sha256Hex(body) !== ref.sha256)
      throw refused(`${what} in STORAGE does not have the SHA-256 that was named`);
    return body;
  }

  private async proof(
    row: StoredDispatch,
    kind: DispatchProofKind,
    p: ByHandProof,
    trackingId: string | null,
  ): Promise<DispatchProof> {
    const file = DocFileRef.parse(p.file);
    if (!file.storageKey.startsWith(`${row.request.evidencePrefix}/`))
      throw new RangeError("a scan lies under the evidence prefix of its letter");
    if (!CONTENT_TYPES.includes(p.contentType))
      throw new RangeError(`a scan is one of ${CONTENT_TYPES.join(", ")}`);
    await this.checked(file, "the scan");
    return {
      dispatchId: row.status.dispatchId,
      kind,
      file,
      contentType: p.contentType,
      documentSha256: row.status.documentSha256,
      trackingId,
    };
  }

  private async noted(
    row: StoredDispatch,
    n: ByHandNote,
    proof: DispatchProof | null,
    change: (s: DispatchStatus) => void,
  ): Promise<DispatchStatus> {
    if (n.by?.type !== "user" || typeof n.by.id !== "string" || n.by.id.length < 3)
      throw new PortError("IPB-SEC-004", "DISPATCH", {
        adapter: ADAPTER,
        detail: "a person writes down what happened to a letter",
      });
    const next = await this.write(row, change, proof, n.by.id);
    return structuredClone(next.status);
  }

  private async write(
    row: StoredDispatch,
    change: (s: DispatchStatus) => void,
    proof: DispatchProof | null = null,
    by: string | null = null,
  ): Promise<StoredDispatch> {
    const next = structuredClone(row);
    change(next.status);
    if (proof) next.proofs.push(proof);
    next.notedBy = by ?? row.notedBy;
    next.version = row.version + 1;
    if (!(await this.o.store.replace(next, row.version)))
      throw refused("somebody else wrote about this letter in the meantime: read it again");
    return next;
  }
}

/** For tests and local work. */
export class MemoryDispatchStore implements DispatchStore {
  private readonly rows = new Map<string, StoredDispatch>();

  async add(row: StoredDispatch) {
    for (const r of this.rows.values())
      if (r.request.idempotencyKey === row.request.idempotencyKey) return structuredClone(r);
    this.rows.set(row.status.dispatchId, structuredClone(row));
    return row;
  }
  async get(dispatchId: string) {
    return structuredClone(this.rows.get(dispatchId) ?? null);
  }
  async replace(row: StoredDispatch, was: number) {
    if (this.rows.get(row.status.dispatchId)?.version !== was) return false;
    this.rows.set(row.status.dispatchId, structuredClone(row));
    return true;
  }
  async waiting(limit: number) {
    return structuredClone(
      [...this.rows.values()].filter((r) => r.status.state === "queued").slice(0, limit),
    );
  }
}

const tenantOf = (prefix: string) => `${prefix.split("/").slice(0, 2).join("/")}/`;

function short(v: string, max: number, what: string): string {
  const s = v.trim();
  if (!s || s.length > max) throw new RangeError(`${what} has 1 to ${max} characters`);
  return s;
}

const handle = (r: StoredDispatch): DispatchHandle => ({
  dispatchId: r.status.dispatchId,
  state: r.status.state,
  trackingId: r.status.trackingId,
  idempotencyKey: r.request.idempotencyKey,
});
