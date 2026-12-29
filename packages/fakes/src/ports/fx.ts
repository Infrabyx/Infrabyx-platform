// FX fake (Equator PR-EQ-1003; ADR-0022; R1-D-747): a test publishes rates (`publish`), and the fake
// answers by the port's rules. It holds no real rate.
import { PortError } from "@infrabyx/contracts/errors";
import {
  FxQuery,
  FxRate,
  fxRateAnswers,
  type AdapterDescriptor,
  type FxPort,
  type PortHealth,
} from "@infrabyx/contracts/ports";
import { sha256Hex } from "@infrabyx/crypto";

export type PublishedRate = Pick<FxRate, "currency" | "on" | "inr"> & Partial<Pick<FxRate, "per">>;

export class FakeFx implements FxPort {
  readonly descriptor: AdapterDescriptor = {
    port: "FX",
    adapter: "fake-fx",
    residency: "IN",
    maxDataClass: "INTERNAL",
  };
  private readonly rates: FxRate[] = [];

  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date().toISOString() };
  }

  /** Test control: the source publishes a rate at 13:00 in India. */
  publish(r: PublishedRate): FxRate {
    const text = JSON.stringify([r.currency, r.per ?? 1, r.inr, r.on]);
    const rate = FxRate.parse({
      ...r,
      per: r.per ?? 1,
      publishedAt: `${r.on}T13:00:00+05:30`,
      source: "fake-source",
      sha256: sha256Hex(text),
      fetchedAt: `${r.on}T13:05:00+05:30`,
      adapter: "fake-fx",
    });
    this.rates.push(rate);
    return rate;
  }

  async referenceRate(raw: FxQuery): Promise<FxRate> {
    const q = FxQuery.parse(raw);
    const found = this.rates
      .filter((r) => r.currency === q.currency && fxRateAnswers(r.on, q.day))
      .sort((a, b) => b.on.localeCompare(a.on))[0];
    if (!found)
      throw new PortError("IPB-PORT-005", "FX", {
        adapter: "fake-fx",
        detail: `no rate for ${q.currency} on ${q.day} or shortly before`,
      });
    return { ...found };
  }
}
