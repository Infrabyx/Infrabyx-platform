// The companies that another product may ask about (owner answer #391; R1-D-738), against a real
// database: two people, at most 90 days, one person ends it, and a line in the ledger for each answer.
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { MachineCall } from "@infrabyx/contracts/machine";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import { ProductLinks, type ProductLinksOptions } from "@infrabyx/tenancy";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startPostgres, type TestDatabase } from "./postgres.js";

const [A, B] = ["tnt_linka", "tnt_linkb"];
const DAY = 86_400_000;
const PEOPLE: Record<string, [string, string]> = {
  owner: [A, "ORG_OWNER"],
  check: [A, "ORG_CHECKER"],
  maker: [A, "ORG_MAKER"],
  other: [B, "ORG_OWNER"],
};
const ID = Object.fromEntries(Object.keys(PEOPLE).map((n) => [n, newId("usr")]));
const at = (n: string): KernelContext => ({
  tenantId: PEOPLE[n]![0],
  principal: { id: ID[n]!, type: "user", roles: [PEOPLE[n]![1]] },
});
const service = (tenantId = A): KernelContext => ({
  tenantId,
  principal: { id: "svc_directory", type: "service", roles: ["SVC_DIRECTORY"] },
});
let clock: number;
const claims = (n: string) =>
  ({
    sub: `sub-${n}`,
    uid: ID[n]!,
    tid: PEOPLE[n]![0],
    typ: "user",
    auth_time: Math.floor(clock / 1000),
  }) as VerifiedClaims;
const client = {
  clientId: "fx-directory",
  product: "FINBYX",
  right: "directory.professional:read",
} as const;
const call: MachineCall = { ...client, company: "tnt_acme", callId: "c".repeat(32) };
const want = { ...client, company: "tnt_acme", why: "Agreement 12 of 2026" };
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "went through",
    (e: { meta?: { refusal?: string }; code?: string; name: string }) =>
      e.meta?.refusal ?? e.code ?? e.name,
  );

let db: TestDatabase;
let on: unknown;
let links: ProductLinks;
const make = async () => {
  const l = await links.ask(at("owner"), claims("owner"), want);
  return links.approve(at("check"), claims("check"), l.id);
};
const read = async () => ["a professional"];
const sql = (ctx: KernelContext, text: string, values: unknown[] = []) =>
  db.kernel.mutate(
    ctx,
    async (tx) => {
      const r = await tx.query(text, values);
      tx.markAudited();
      return r;
    },
    { action: "test.sql" },
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values ($1, 'LD', 'A'), ($2, 'LD', 'B')`,
    [A, B],
  );
});
afterAll(() => db?.end());
beforeEach(async () => {
  clock = Date.now();
  on = true;
  await db.admin.query("truncate tenancy.product_link");
  links = new ProductLinks({
    kernel: db.kernel,
    audit: db.audit,
    settings: {
      get: async () => {
        if (on instanceof Error) throw on;
        return on;
      },
    },
    now: () => clock,
    people: async (tenantId) =>
      Object.keys(PEOPLE)
        .filter((n) => PEOPLE[n]![0] === tenantId)
        .map((n) => ({
          id: ID[n]!,
          subject: `sub-${n}`,
          roles: [PEOPLE[n]![1]],
          rolesSince: {},
        })),
  });
});

describe("a link", () => {
  it("needs two people, each with a fresh sign-in, and lasts 90 days at most", async () => {
    const l = await links.ask(at("owner"), claims("owner"), want);
    expect(l).toMatchObject({ state: "asked", days: 90, until: null });
    expect(await refusal(links.answer(service(), call, read))).toBe("no_product_link");
    expect(await refusal(links.approve(at("owner"), claims("owner"), l.id))).toBe("same_person");
    expect(
      await refusal(links.approve(at("check"), { ...claims("check"), auth_time: 1 }, l.id)),
    ).toBe("fresh_sign_in");
    const ok = await links.approve(at("check"), claims("check"), l.id);
    expect(ok.state).toBe("on");
    expect(Math.round((ok.until!.getTime() - clock) / DAY)).toBe(90);
    expect(await links.answer(service(), call, read)).toEqual(["a professional"]);
    clock += 90 * DAY + 60_000;
    expect((await links.list(at("owner")))[0]!.state).toBe("ended");
    expect(await refusal(links.answer(service(), call, read))).toBe("no_product_link");
    await expect(links.ask(at("owner"), claims("owner"), { ...want, days: 91 })).rejects.toThrow(
      /1 to 90/,
    );
  });

  it("only an owner or an administrator asks; no other product and no name of a company", async () => {
    expect(await refusal(links.ask(at("check"), claims("check"), want))).toBe("role");
    expect(await refusal(links.ask(at("maker"), claims("maker"), want))).toBe("role");
    for (const bad of [{ product: "UDOFIN" }, { company: "Acme Ltd" }])
      await expect(links.ask(at("owner"), claims("owner"), { ...want, ...bad })).rejects.toThrow(
        RangeError,
      );
  });

  it("answers for its client, its company and its tenant alone, until one person ends it", async () => {
    const l = await make();
    for (const other of [{ company: "tnt_beta" }, { clientId: "fx-other" }, { product: "EQUATOR" }])
      expect(await refusal(links.answer(service(), { ...call, ...other }, read))).toBe(
        "no_product_link",
      );
    expect(await refusal(links.answer(service(B), call, read))).toBe("no_product_link");
    await links.end(at("check"), l.id);
    expect(await refusal(links.answer(service(), call, read))).toBe("no_product_link");
  });

  it("the switch closes all of them, also when it is not set or cannot be read", async () => {
    await make();
    for (const v of [false, null, new Error("away")]) {
      on = v;
      expect(await refusal(links.answer(service(), call, read))).toBe("no_product_link");
    }
  });

  it("a new yes takes the place of the old one", async () => {
    const [first, second] = [await make(), await make()];
    const states = Object.fromEntries((await links.list(at("owner"))).map((l) => [l.id, l.state]));
    expect(states).toEqual({ [first.id]: "ended", [second.id]: "on" });
  });

  it("the ledger has each answer and each refusal, never what was answered", async () => {
    await make();
    await links.answer(service(), call, read);
    await refusal(links.answer(service(), { ...call, company: "tnt_beta" }, read));
    const r = await db.admin.query(
      `select action, to_jsonb(l)::text as line from audit.ledger l
        where tenant_id = $1 and action like 'tenancy.product_link.%' order by seq desc limit 2`,
      [A],
    );
    expect(r.rows.map((x) => x.action)).toEqual([
      "tenancy.product_link.refuse",
      "tenancy.product_link.answer",
    ]);
    expect(JSON.stringify(r.rows)).not.toContain("a professional");
  });

  it("a failed read answers nothing", async () => {
    await make();
    await expect(
      links.answer(service(), call, async () => {
        throw new Error("the directory is away");
      }),
    ).rejects.toThrow(/away/);
  });

  it("PostgreSQL holds the rules for SQL that goes round the service", async () => {
    const l = await links.ask(at("owner"), claims("owner"), want);
    const set =
      "update tenancy.product_link set approved_by = $2, approved_at = now() where id = $1";
    expect(await refusal(sql(at("owner"), set, [l.id, ID.owner]))).toBe("42501");
    expect(await refusal(sql(at("check"), set, [l.id, ID.owner]))).toBe("42501");
    await links.approve(at("check"), claims("check"), l.id);
    for (const change of ["until = now() + interval '1 year'", "days = 60", "company = 'tnt_x'"])
      expect(
        await refusal(
          sql(at("check"), `update tenancy.product_link set ${change} where id = $1`, [l.id]),
        ),
      ).toBe("42501");
  });
});

describe("a link of a caller with a bound token (PR-FBX-940; R1-D-753)", () => {
  const CURE = "collateral.margin_call:cure";
  const own = () =>
    new ProductLinks({
      ...(links as unknown as { o: ProductLinksOptions }).o,
      rights: { [CURE]: ["UDOFIN"] } as Record<typeof CURE, readonly string[]>,
    });
  const bound = {
    clientId: "ud-ent-lender",
    product: "UDOFIN",
    right: CURE,
    company: "ent_lender",
  } as const;

  it("names the product's own right, for the party that may hold it, and answers in one tenant", async () => {
    const l = own();
    const asked = await l.ask(at("owner"), claims("owner"), { ...bound, why: "Agreement 12" });
    await l.approve(at("check"), claims("check"), asked.id);
    const c = { ...bound, callId: "c".repeat(16), tenantId: A };
    expect(await l.answer(service(), c, read)).toEqual(["a professional"]);
    // The token names one tenant: a route that took another one gets nothing.
    expect(await refusal(l.answer(service(B), c, read))).toBe("no_product_link");
    for (const bad of [{ product: "FINBYX" }, { right: "directory.professional:read" }])
      await expect(
        l.ask(at("owner"), claims("owner"), {
          ...bound,
          ...(bad as object),
          why: "Agreement 12",
        }),
      ).rejects.toThrow(RangeError);
    // The list of the group's products stays as it was.
    await expect(
      links.ask(at("owner"), claims("owner"), { ...bound, why: "x x" } as never),
    ).rejects.toThrow(RangeError);
  });

  it("a right has the form of the Specification, in the code and in the table", async () => {
    expect(
      () =>
        new ProductLinks({
          ...(links as never as { o: ProductLinksOptions }).o,
          rights: { all: ["UDOFIN"] },
        }),
    ).toThrow(/domain.resource:action/);
    await expect(
      sql(
        at("owner"),
        `insert into tenancy.product_link
           (id, tenant_id, client_id, product, machine_right, company, why, days, asked_by)
         values ($1, $2, 'ud-x', 'UDOFIN', 'everything', 'ent_x', 'why not', 1, $3)`,
        [newId("plk"), A, ID["owner"]],
      ),
    ).rejects.toThrow(/machine_right_check/);
  });
});
