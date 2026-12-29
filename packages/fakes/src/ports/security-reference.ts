// SECURITY_REFERENCE fake (Finbyx PR-FBX-930, 931; ADR-0023; R1-D-751): a test publishes a list or an
// action, and the fake answers by the port's rules. It holds no real security.
import { PortError } from "@infrabyx/contracts/errors";
import {
  CorporateAction,
  CorporateActionsQuery,
  ListingsFile,
  ListingsQuery,
  type AdapterDescriptor,
  type PortHealth,
  type SecurityReferencePort,
} from "@infrabyx/contracts/ports";
import { sha256Hex } from "@infrabyx/crypto";

const ADAPTER = "fake-security-reference";
type Made = "sourceFileSha256" | "fetchedAt" | "adapter";
export type PublishedListings = Pick<ListingsFile, "exchange" | "fileAsOf" | "listings">;
export type PublishedCorporateAction = Omit<CorporateAction, Made>;

export class FakeSecurityReference implements SecurityReferencePort {
  readonly descriptor: AdapterDescriptor = {
    port: "SECURITY_REFERENCE",
    adapter: ADAPTER,
    residency: "IN",
    maxDataClass: "INTERNAL",
  };
  private readonly files: PublishedListings[] = [];
  private readonly actions = new Map<string, CorporateAction>();
  private readonly now: () => Date;

  constructor(o: { now?: () => Date } = {}) {
    this.now = o.now ?? (() => new Date());
  }

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: this.now().toISOString() };
  }

  private made(what: unknown): Pick<CorporateAction, Made> {
    return {
      sourceFileSha256: sha256Hex(JSON.stringify(what)),
      fetchedAt: this.now().toISOString(),
      adapter: ADAPTER,
    };
  }

  /** Test control: the exchange publishes its list of a day. */
  publishListings(f: PublishedListings): void {
    ListingsFile.parse({ ...f, asOf: f.fileAsOf, ...this.made(f) });
    this.files.push(structuredClone(f));
  }

  /** Test control: an action is announced, or changed: the last word for its `id` counts. */
  publishAction(a: PublishedCorporateAction): CorporateAction {
    const action = CorporateAction.parse({ ...a, ...this.made(a) });
    this.actions.set(a.id, action);
    return structuredClone(action);
  }

  async listings(raw: ListingsQuery): Promise<ListingsFile> {
    const q = ListingsQuery.parse(raw);
    const file = this.files
      .filter((f) => f.exchange === q.exchange && f.fileAsOf <= q.asOf)
      .sort((a, b) => b.fileAsOf.localeCompare(a.fileAsOf))[0];
    if (!file)
      throw new PortError("IPB-PORT-005", "SECURITY_REFERENCE", {
        adapter: ADAPTER,
        detail: `no list of ${q.exchange} on or before ${q.asOf}`,
      });
    return ListingsFile.parse({ ...structuredClone(file), asOf: q.asOf, ...this.made(file) });
  }

  async corporateActions(raw: CorporateActionsQuery): Promise<CorporateAction[]> {
    const q = CorporateActionsQuery.parse(raw);
    return [...this.actions.values()]
      .filter((a) => q.isins.includes(a.isin) && a.recordDate >= q.from && a.recordDate <= q.to)
      .sort((a, b) => a.recordDate.localeCompare(b.recordDate) || a.id.localeCompare(b.id))
      .map((a) => structuredClone(a));
  }
}
