// The channel between two products: the call for missed messages and its answer (LawDocs PR-LD-68).
import { describe, expect, it } from "vitest";
import type { EcosystemEnvelope } from "./envelope.js";
import {
  NotDeliveredError,
  missedEventsPage,
  missedEventsQuery,
  parseMissedEventsQuery,
  throwUnlessDelivered,
} from "./product-channel.js";

const PLAIN = "in.infrabyx.ops.UsageRecorded.v1";
const SIGNED = "in.infrabyx.ops.EntitlementChanged.v1";
const q = { after: "0190d5a5-7c1a-7000-8000-000000000001", types: [PLAIN, SIGNED], limit: 2 };

describe("GET /v1/events", () => {
  it("both sides read one query the same way", () => {
    const query = missedEventsQuery(q);
    expect(query).toBe(
      "?after=0190d5a5-7c1a-7000-8000-000000000001&types=in.infrabyx.ops.UsageRecorded.v1%2Cin.infrabyx.ops.EntitlementChanged.v1&limit=2",
    );
    expect(parseMissedEventsQuery(`/v1/events${query}`)).toEqual(q);
    expect(parseMissedEventsQuery(`/v1/events?after=a&types=${PLAIN}`)).toEqual({
      after: "a",
      types: [PLAIN],
      limit: 50,
    });
  });

  it("refuses a query that is not this call", () => {
    for (const bad of [
      "",
      `?types=${PLAIN}`,
      "?after=a",
      `?after=a&types=${PLAIN}&limit=0`,
      `?after=a&types=${PLAIN}&limit=501`,
      `?after=a&types=${PLAIN}&limit=-1`,
      `?after=a&after=b&types=${PLAIN}`,
      `?after=a'%20or%201=1&types=${PLAIN}`,
      "?after=a&types=*",
      `?after=a&types=${Array(51).fill(PLAIN).join(",")}`,
    ])
      expect([bad, parseMissedEventsQuery(`/v1/events${bad}`)]).toEqual([bad, null]);
    expect(() => missedEventsQuery({ after: "a", types: [] })).toThrow(RangeError);
  });

  it("a page leaves the regulated messages out and gives them back to be sent on their own", () => {
    const row = (id: string, type: string) => ({ id, type }) as EcosystemEnvelope;
    const rows = [row("1", PLAIN), row("2", SIGNED), row("3", PLAIN)];
    expect(missedEventsPage(rows, 2)).toEqual({
      page: { data: [rows[0]], next_cursor: "2", has_more: true, through: "2" },
      redeliver: [rows[1]],
    });
    expect(missedEventsPage(rows.slice(2), 2)).toEqual({
      page: { data: [rows[2]], next_cursor: null, has_more: false, through: "3" },
      redeliver: [],
    });
    // Only a regulated one: the caller goes on behind it, or it would be sent again for ever.
    expect(missedEventsPage([rows[1]!], 2)).toEqual({
      page: { data: [], next_cursor: null, has_more: false, through: "2" },
      redeliver: [rows[1]],
    });
    expect(missedEventsPage([], 2).page.through).toBeNull();
  });
});

describe("throwUnlessDelivered", () => {
  it("tells the relay whether another attempt can help", () => {
    expect(() => throwUnlessDelivered({ outcome: "delivered", status: 202 })).not.toThrow();
    const of = (o: Parameters<typeof throwUnlessDelivered>[0]) => {
      try {
        throwUnlessDelivered(o);
      } catch (e) {
        return [(e as NotDeliveredError).code, (e as NotDeliveredError).meta];
      }
      return null;
    };
    expect(of({ outcome: "retry", reason: "status", status: 503, retryAfterSeconds: 30 })).toEqual([
      "IPB-PORT-002",
      { reason: "status", retryAfterSeconds: 30 },
    ]);
    expect(of({ outcome: "gone", status: 410 })).toEqual(["IPB-PORT-003", { reason: "gone" }]);
    expect(of({ outcome: "refused", reason: "jws_missing" })).toEqual([
      "IPB-PORT-003",
      { reason: "jws_missing" },
    ]);
  });
});
