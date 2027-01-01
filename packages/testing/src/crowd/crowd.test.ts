// The crowd test (common part C2; R1-D-728) against a small server on this machine: what it counts, the
// cookies of each visitor, the limits, and what it refuses.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "./cli.js";
import { runCrowd, type CrowdOptions } from "./index.js";

let server: Server;
let baseUrl: string;
// The slow page answers nobody before this many wait for it together. Visitors who came one after another
// would never get there, and a slow machine changes nothing.
const TOGETHER = 6;
const waiting: Array<() => void> = [];
let together = false;
const sessions = new Set<string>();

beforeAll(async () => {
  let next = 0;
  server = createServer((q, r) => {
    const cookie = q.headers.cookie ?? "";
    const send = (status: number, body = "", headers = {}) => {
      r.writeHead(status, headers);
      r.end(body);
    };
    if (q.url === "/sign-in")
      return send(204, "", {
        "set-cookie": [`sid=${++next}; Path=/; HttpOnly`, "old=1; Max-Age=0"],
      });
    if (q.url === "/mine") {
      if (cookie) sessions.add(cookie);
      return send(cookie ? 200 : 401, "mine");
    }
    if (q.url === "/slow") {
      const answer = () => void setTimeout(() => send(200), 120);
      if (together) return answer();
      if (waiting.push(answer) < TOGETHER) return;
      together = true;
      return waiting.forEach((go) => go());
    }
    if (q.url === "/never") return;
    if (q.url === "/echo") {
      let body = "";
      q.on("data", (d) => (body += d));
      return void q.on("end", () => send(200, `${q.headers["content-type"]} ${body}`));
    }
    return send(q.url === "/bad" ? 500 : 200, "ok");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const run = (over: Partial<CrowdOptions>) =>
  runCrowd({
    baseUrl,
    visitors: 8,
    seconds: 1,
    rampSeconds: 0,
    thinkMs: [5, 10],
    journeys: [{ name: "home", visit: async (v) => void (await v.get("/")) }],
    ...over,
  });

describe("the crowd", () => {
  it("goes through the steps at the same time, each with a cookie of its own", async () => {
    const texts: string[] = [];
    const r = await run({
      seconds: 4, // long enough for a machine that is busy with other tests
      journeys: [
        {
          name: "account",
          share: 3,
          visit: async (v) => {
            await v.get("/sign-in");
            await v.get("/mine");
            await v.get("/slow", { as: "the slow one" });
            await v.think();
          },
        },
        {
          name: "form",
          visit: async (v) => {
            texts.push((await v.send("POST", "/echo", { a: 1 })).text);
            await v.think();
          },
        },
      ],
      limits: { p99Ms: 5000, perSecond: 5 },
    });
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(together).toBe(true);
    // Six of eight go the first way, and none shares its session.
    expect(sessions.size).toBeGreaterThanOrEqual(6);
    expect([...sessions].every((s) => /^sid=\d+$/.test(s))).toBe(true);
    expect(texts[0]).toBe('application/json {"a":1}');
    expect(r.steps.map((s) => s.name).sort()).toEqual([
      "GET /mine",
      "GET /sign-in",
      "POST /echo",
      "the slow one",
    ]);
    // The slowest first, by what was measured: on a busy machine that may be a quick step.
    const p95 = r.steps.map((s) => s.p95Ms);
    expect(p95).toEqual([...p95].sort((a, b) => b - a));
    const slow = r.steps.find((s) => s.name === "the slow one")!;
    expect(slow.p50Ms).toBeGreaterThan(110);
    expect(slow.p95Ms).toBeLessThanOrEqual(slow.maxMs);
    expect(r.requests).toBe(r.steps.reduce((n, s) => n + s.requests, 0));
    // How many rounds a second holds is the machine's affair; each round began with one of these two.
    const begun = r.steps.filter((s) => s.name === "GET /sign-in" || s.name === "POST /echo");
    expect(r.rounds).toBeGreaterThan(0);
    expect(r.rounds).toBeLessThanOrEqual(begun.reduce((n, s) => n + s.requests, 0));
  }, 30_000);

  it("begins again when a round is over", async () => {
    expect((await run({ visitors: 1 })).rounds).toBeGreaterThan(1);
  });

  it("says what is outside the limits", async () => {
    const slow = await run({
      journeys: [{ name: "slow", visit: async (v) => void (await v.get("/slow")) }],
      limits: { p95Ms: 50, p99Ms: 60, perSecond: 100_000 },
    });
    expect(slow.problems).toHaveLength(3);
    const wrong = await run({
      journeys: [
        {
          name: "one in three",
          visit: async (v) => {
            await v.get("/bad");
            await v.get("/bad", { expect: [500], as: "meant" });
            await v.get("/");
            await v.think();
          },
        },
      ],
    });
    expect(wrong.ok).toBe(false);
    expect(wrong.steps.find((s) => s.name === "GET /bad")?.statuses).toEqual({
      "500": wrong.failed,
    });
    expect(wrong.steps.find((s) => s.name === "meant")?.failed).toBe(0);
  });

  it("ends early when the server only gives errors, and counts no answer as wrong", async () => {
    const bad = await run({
      seconds: 60,
      journeys: [{ name: "bad", visit: async (v) => void (await v.get("/bad")) }],
    });
    expect(bad.seconds).toBeLessThan(20);
    expect(bad.problems[0]).toMatch(/ended early/);
    const none = await run({
      visitors: 2,
      timeoutMs: 100,
      journeys: [{ name: "never", visit: async (v) => void (await v.get("/never")) }],
    });
    expect(none.steps[0]?.statuses).toEqual({ "0": none.failed });
    expect(none.failed).toBe(none.requests);
    const broken = await run({
      journeys: [{ name: "x", visit: () => Promise.reject(new Error("mine")) }],
    });
    expect(broken.problems.join(" ")).toMatch(/no page was asked.*error of the journey/);
  });

  it("asks only the server that it was told, and another machine only on your word", async () => {
    await expect(run({ baseUrl: "https://app.example.test" })).rejects.toThrow(/not this machine/);
    await expect(
      run({ baseUrl: "https://app.example.test", iMayTest: "example.test" }),
    ).rejects.toThrow(/not this machine/);
    for (const path of ["//other.example.test/", "https://other.example.test/", "mine"])
      await expect(
        run({ journeys: [{ name: "x", visit: async (v) => void (await v.get(path)) }] }),
      ).rejects.toThrow(/path of the same server/);
    for (const over of [
      { visitors: 0 },
      { visitors: 2001 },
      { visitors: 1.5 },
      { seconds: 3601 },
      { thinkMs: [5, 1] as const },
      { journeys: [] },
      { baseUrl: "ftp://localhost" },
      { baseUrl: "http://a:b@localhost" },
    ])
      await expect(run(over)).rejects.toThrow(RangeError);
  });

  it("the program reads one file, writes the report and says how it went", async () => {
    const dir = await mkdtemp(join(tmpdir(), "crowd-"));
    try {
      const plan = join(dir, "plan.mjs");
      const out = join(dir, "report.json");
      const body = (limit: number) => `export default () => ({ baseUrl: ${JSON.stringify(baseUrl)},
        visitors: 2, seconds: 1, rampSeconds: 0, thinkMs: [5, 10], limits: { perSecond: ${limit} },
        journeys: [{ name: "home", visit: async (v) => { await v.get("/"); await v.think(); } }] })`;
      await writeFile(plan, body(1));
      expect(await main([plan, "--out", out])).toBe(0);
      expect(JSON.parse(await readFile(out, "utf8"))).toMatchObject({ format: 1, ok: true });
      const strict = join(dir, "strict.mjs");
      await writeFile(strict, body(1_000_000));
      expect(await main([strict])).toBe(1);
      const wrong = join(dir, "wrong.mjs");
      await writeFile(wrong, "export const a = 1;");
      expect(await main([wrong])).toBe(2);
      expect(await main([])).toBe(2);
      expect(await main([join(dir, "none.mjs")])).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
