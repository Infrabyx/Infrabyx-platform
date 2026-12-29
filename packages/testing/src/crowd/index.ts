// The crowd test (common part C2; docs/phases/R1-restore-and-crowd-plan.md; R1-D-728): many visitors go
// through your pages at the same time, each with cookies of their own and pauses between the steps, and the
// answers are measured. For your own system, at a quiet time, and never for the one that customers use.
import { setTimeout as sleep } from "node:timers/promises";

export interface StepOptions {
  /** The name in the report (default: the method and the path without its query). Give one where the path holds an id. */
  as?: string;
  headers?: Record<string, string>;
  /** The statuses that are right (default: every one below 400). */
  expect?: readonly number[];
}
export interface StepAnswer {
  ok: boolean;
  /** 0 when there was no answer. */
  status: number;
  headers: Headers;
  text: string;
}

export interface Visitor {
  /** From 0, so that each can have an account of its own. */
  readonly number: number;
  get(path: string, o?: StepOptions): Promise<StepAnswer>;
  /** A string is sent as it is; anything else as JSON. */
  send(method: string, path: string, body?: unknown, o?: StepOptions): Promise<StepAnswer>;
  /** A pause as a person makes one: `thinkMs` of the test, or this long. */
  think(ms?: number): Promise<void>;
}

export interface CrowdJourney {
  name: string;
  /** How many of the visitors go this way, compared with the other journeys (default 1). */
  share?: number;
  /** One round; it begins again until the time is over. */
  visit: (v: Visitor) => Promise<void>;
}

export interface CrowdLimits {
  /** 95 and 99 of 100 answers come within this time. */
  p95Ms?: number;
  p99Ms?: number;
  /** The share of answers that may be wrong (default 0.01). */
  failedShare?: number;
  /** Answers a second, at least. */
  perSecond?: number;
}

export interface CrowdOptions {
  /** The address, such as `http://localhost:3000`. Only this origin is asked. */
  baseUrl: string;
  /** For a server that is not this machine: its host name once more, as your word that you may test it. */
  iMayTest?: string;
  journeys: readonly CrowdJourney[];
  /** 1 to 2000 at the same time. */
  visitors: number;
  /** The visitors come one after another within this time (default 10). */
  rampSeconds?: number;
  /** How long the test runs with all of them, up to 3600. */
  seconds: number;
  /** The shortest and the longest pause of `think` (default 1000 to 3000). */
  thinkMs?: readonly [number, number];
  /** An answer that takes longer counts as wrong (default 10000). */
  timeoutMs?: number;
  limits?: CrowdLimits;
  /** The same number gives the same pauses (default 1). */
  seed?: number;
}

export interface CrowdStep {
  name: string;
  requests: number;
  failed: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  /** How often each status came; 0 for no answer. */
  statuses: Record<string, number>;
}

export interface CrowdReport {
  format: 1;
  ok: boolean;
  problems: string[];
  visitors: number;
  begunAt: string;
  seconds: number;
  requests: number;
  failed: number;
  perSecond: number;
  /** Rounds that were gone through, and rounds that your journey broke off with an error of its own. */
  rounds: number;
  brokenRounds: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  steps: CrowdStep[];
}

/** The test ends early when more than half of the last answers are wrong: a crowd does not help then. */
const GIVE_UP_AFTER = 200;
const GIVE_UP_SHARE = 0.5;
const MAX_STEPS = 500;

/** Times in steps of two in a hundred, so that an hour of answers takes no memory. */
class Times {
  private readonly buckets = new Map<number, number>();
  count = 0;
  max = 0;
  add(ms: number): void {
    const b = ms <= 0.1 ? 0 : Math.ceil(Math.log(ms / 0.1) / Math.log(1.02));
    this.buckets.set(b, (this.buckets.get(b) ?? 0) + 1);
    this.count++;
    this.max = Math.max(this.max, ms);
  }
  at(share: number): number {
    let left = Math.ceil(this.count * share);
    for (const [b, n] of [...this.buckets].sort((x, y) => x[0] - y[0])) {
      left -= n;
      if (left <= 0) return round(Math.min(this.max, 0.1 * 1.02 ** b));
    }
    return 0;
  }
}
const round = (ms: number) => Math.round(ms * 10) / 10;

/** Small, repeatable random numbers (mulberry32); not for anything secret. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const isLocal = (host: string) =>
  host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]";

function checked(o: CrowdOptions) {
  let base: URL;
  try {
    base = new URL(o.baseUrl);
  } catch {
    throw new RangeError("baseUrl is an address such as http://localhost:3000");
  }
  if (!/^https?:$/.test(base.protocol) || base.username || base.password)
    throw new RangeError("baseUrl is an http or https address without a password");
  if (!isLocal(base.hostname) && o.iMayTest !== base.hostname)
    throw new RangeError(
      `${base.hostname} is not this machine: say iMayTest: "${base.hostname}" if it is yours and customers do not use it`,
    );
  const whole = (n: number, from: number, to: number, what: string) => {
    if (!Number.isFinite(n) || n < from || n > to)
      throw new RangeError(`${what} is ${from} to ${to}`);
    return n;
  };
  if (!Number.isInteger(o.visitors)) throw new RangeError("visitors is a whole number");
  whole(o.visitors, 1, 2000, "visitors");
  whole(o.seconds, 1, 3600, "seconds");
  const ramp = whole(o.rampSeconds ?? 10, 0, 3600, "rampSeconds");
  const [least, most] = o.thinkMs ?? [1000, 3000];
  whole(least, 0, 600_000, "thinkMs");
  whole(most, least, 600_000, "thinkMs");
  const timeout = whole(o.timeoutMs ?? 10_000, 1, 120_000, "timeoutMs");
  if (!o.journeys.length || new Set(o.journeys.map((j) => j.name)).size !== o.journeys.length)
    throw new RangeError("at least one journey, each with a name of its own");
  if (o.journeys.some((j) => !((j.share ?? 1) > 0)))
    throw new RangeError("a journey's share is above 0");
  return { base, ramp, least, most, timeout };
}

/** Which journey each visitor goes, so that every share is met as nearly as whole people allow. */
function assign(journeys: readonly CrowdJourney[], visitors: number): CrowdJourney[] {
  const total = journeys.reduce((n, j) => n + (j.share ?? 1), 0);
  const given = journeys.map(() => 0);
  return Array.from({ length: visitors }, (_, i) => {
    let best = 0;
    let lead = -Infinity;
    journeys.forEach((j, k) => {
      const behind = ((i + 1) * (j.share ?? 1)) / total - given[k]!;
      if (behind > lead) [best, lead] = [k, behind];
    });
    given[best]!++;
    return journeys[best]!;
  });
}

/** The cookies of one visitor for the one origin that is asked. */
class Cookies {
  private readonly held = new Map<string, string>();
  take(h: Headers): void {
    for (const line of h.getSetCookie()) {
      const [pair = "", ...rest] = line.split(";");
      const at = pair.indexOf("=");
      if (at < 1) continue;
      const name = pair.slice(0, at).trim();
      const gone = rest.some((a) => {
        const [k = "", v = ""] = a.trim().split("=");
        return (
          (/^max-age$/i.test(k) && Number(v) <= 0) ||
          (/^expires$/i.test(k) && Date.parse(v) <= Date.now())
        );
      });
      if (gone) this.held.delete(name);
      else this.held.set(name, pair.slice(at + 1).trim());
    }
  }
  header(): Record<string, string> {
    return this.held.size ? { cookie: [...this.held].map(([k, v]) => `${k}=${v}`).join("; ") } : {};
  }
}

/** Let the crowd in, and measure. */
export async function runCrowd(o: CrowdOptions): Promise<CrowdReport> {
  const { base, ramp, least, most, timeout } = checked(o);
  const steps = new Map<string, { times: Times; failed: number; statuses: Map<number, number> }>();
  const all = new Times();
  const stop = new AbortController();
  const last: boolean[] = [];
  let failed = 0;
  let rounds = 0;
  let brokenRounds = 0;
  let gaveUp = false;
  const begun = performance.now();
  const begunAt = new Date().toISOString();
  const end = begun + (ramp + o.seconds) * 1000;

  const note = (name: string, ms: number, status: number, ok: boolean) => {
    const key = steps.has(name) || steps.size < MAX_STEPS ? name : "(others)";
    const s = steps.get(key) ?? { times: new Times(), failed: 0, statuses: new Map() };
    steps.set(key, s);
    s.times.add(ms);
    all.add(ms);
    s.statuses.set(status, (s.statuses.get(status) ?? 0) + 1);
    if (!ok) {
      s.failed++;
      failed++;
    }
    last.push(!ok);
    if (last.length > GIVE_UP_AFTER) last.shift();
    if (
      last.length === GIVE_UP_AFTER &&
      last.filter(Boolean).length > GIVE_UP_AFTER * GIVE_UP_SHARE
    ) {
      gaveUp = true;
      stop.abort();
    }
  };
  const pause = (ms: number) =>
    sleep(ms, undefined, { signal: stop.signal }).catch(() => undefined);

  const visitor = (number: number, rand: () => number): Visitor => {
    const cookies = new Cookies();
    const send: Visitor["send"] = async (method, path, body, s = {}) => {
      const url = new URL(path, base);
      if (!path.startsWith("/") || url.origin !== base.origin)
        throw new RangeError("a step names a path of the same server, from /");
      const json = body !== undefined && typeof body !== "string";
      const from = performance.now();
      let answer: StepAnswer = { ok: false, status: 0, headers: new Headers(), text: "" };
      try {
        const r = await fetch(url, {
          method,
          redirect: "manual",
          signal: AbortSignal.any([stop.signal, AbortSignal.timeout(timeout)]),
          headers: {
            "user-agent": "infrabyx-crowd",
            ...(json ? { "content-type": "application/json" } : {}),
            ...cookies.header(),
            ...s.headers,
          },
          ...(body === undefined ? {} : { body: json ? JSON.stringify(body) : (body as string) }),
        });
        const text = await r.text();
        cookies.take(r.headers);
        const ok = s.expect ? s.expect.includes(r.status) : r.status < 400;
        answer = { ok, status: r.status, headers: r.headers, text };
      } catch {
        // No answer, or none in time. What the test itself broke off at its end is not counted.
        if (stop.signal.aborted) return answer;
      }
      note(s.as ?? `${method} ${url.pathname}`, performance.now() - from, answer.status, answer.ok);
      return answer;
    };
    return {
      number,
      send,
      get: (path, s) => send("GET", path, undefined, s),
      think: (ms) => pause(ms ?? least + rand() * (most - least)),
    };
  };

  const timer = setTimeout(() => stop.abort(), end - begun);
  const live = () => !stop.signal.aborted;
  await Promise.all(
    assign(o.journeys, o.visitors).map(async (j, i) => {
      const rand = random((o.seed ?? 1) * 100_003 + i);
      await pause((ramp * 1000 * i) / o.visitors);
      const v = visitor(i, rand);
      while (live()) {
        try {
          await j.visit(v);
          if (live()) rounds++;
        } catch (e) {
          if (e instanceof RangeError) {
            stop.abort();
            throw e;
          }
          if (live()) brokenRounds++;
        }
        // A journey without a pause must not keep this program from its own timers.
        await pause(1);
      }
    }),
  ).finally(() => clearTimeout(timer));

  const seconds = Math.round((performance.now() - begun) / 100) / 10;
  const requests = all.count;
  const perSecond = Math.round((requests / Math.max(seconds, 0.1)) * 10) / 10;
  const l = o.limits ?? {};
  const p95 = all.at(0.95);
  const p99 = all.at(0.99);
  const problems: string[] = [];
  if (gaveUp) problems.push("ended early: more than half of the last 200 answers were wrong");
  if (!requests) problems.push("no page was asked for");
  const share = requests ? failed / requests : 0;
  if (share > (l.failedShare ?? 0.01)) problems.push(`${failed} of ${requests} answers were wrong`);
  if (brokenRounds) problems.push(`${brokenRounds} rounds ended with an error of the journey`);
  if (l.p95Ms !== undefined && p95 > l.p95Ms)
    problems.push(`95 of 100 answers took up to ${p95} ms; ${l.p95Ms} are allowed`);
  if (l.p99Ms !== undefined && p99 > l.p99Ms)
    problems.push(`99 of 100 answers took up to ${p99} ms; ${l.p99Ms} are allowed`);
  if (l.perSecond !== undefined && perSecond < l.perSecond)
    problems.push(`${perSecond} answers a second; at least ${l.perSecond} are asked`);
  return {
    format: 1,
    ok: problems.length === 0,
    problems,
    visitors: o.visitors,
    begunAt,
    seconds,
    requests,
    failed,
    perSecond,
    rounds,
    brokenRounds,
    p50Ms: all.at(0.5),
    p95Ms: p95,
    p99Ms: p99,
    steps: [...steps]
      .map(([name, s]) => ({
        name,
        requests: s.times.count,
        failed: s.failed,
        p50Ms: s.times.at(0.5),
        p95Ms: s.times.at(0.95),
        p99Ms: s.times.at(0.99),
        maxMs: round(s.times.max),
        statuses: Object.fromEntries([...s.statuses].map(([k, n]) => [String(k), n])),
      }))
      .sort((a, b) => b.p95Ms - a.p95Ms),
  };
}
