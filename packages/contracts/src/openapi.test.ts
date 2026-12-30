// @IPB-10-AT-01 @IPB-10-AT-02 The contract of a route, the document made from it, the drift check and
// the scope check (IPB-10-02, IPB-10-13, IPB-10-18; PR-FBX-47).
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ApiMeta,
  DESCRIBING_ROUTES,
  deprecationHeaders,
  openApiDrift,
  openApiOf,
  openApiText,
  parseRequest,
  routeContract,
  routeIssues,
  type OpenApiDocument,
  type RouteContract,
} from "./openapi.js";

const Amount = z
  .object({ paise: z.string().regex(/^\d+$/), currency: z.literal("INR") })
  .strict()
  .meta({ id: "Amount" });
const Loan = z
  .object({ id: z.string(), amount: Amount, note: z.string().optional() })
  .meta({ id: "Loan" });
const create = routeContract({
  method: "POST",
  path: "/v1/loans",
  operationId: "createLoan",
  summary: "Open a loan",
  scope: "lending.loans:write",
  body: z.object({ amount: Amount, tenor: z.number().int().min(1).default(12) }).strict(),
  responses: { 201: { description: "Opened", body: Loan } },
});
const get = routeContract({
  method: "GET",
  path: "/v1/loans/{loan_id}",
  operationId: "getLoan",
  summary: "One loan",
  scope: "lending.loans:read",
  params: z.object({ loan_id: z.string().regex(/^lon_[0-9A-Z]{4}$/) }),
  query: z.object({
    limit: z.coerce.number().int().max(100).default(20).describe("How many"),
    after: z.string().optional(),
  }),
  responses: { 200: { description: "The loan", body: Loan } },
});
const O = { title: "Lending", version: "1.0.0" };
const at = (doc: unknown, path: string): unknown =>
  path
    .split("/")
    .slice(1)
    .map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~"))
    .reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], doc);
/** Every reference in the document points at something in it. */
const dangling = (doc: OpenApiDocument) =>
  [...JSON.stringify(doc).matchAll(/"\$ref":"([^"]+)"/g)]
    .map((m) => m[1]!)
    .filter((r) => !r.startsWith("#/") || at(doc, r.slice(1)) === undefined);

describe("the document", () => {
  it("is made from the schemas alone, the same text for the same contracts in any order", () => {
    const doc = openApiOf([create, get], O);
    expect(doc.openapi).toBe("3.1.1");
    expect(Object.keys(doc.paths)).toEqual(["/v1/loans", "/v1/loans/{loan_id}"]);
    expect(openApiText(openApiOf([get, create], O))).toBe(openApiText(doc));
    expect(dangling(doc)).toEqual([]);
    expect(
      at(doc, "/paths/~1v1~1loans/post/responses/201/content/application~1json/schema"),
    ).toEqual({
      $ref: "#/components/schemas/Loan",
    });
    expect(at(doc, "/components/schemas/Loan/properties/amount")).toEqual({
      $ref: "#/components/schemas/Amount",
    });
  });
  it("says what a call needs: scope, parameters, key, body and the problems", () => {
    const doc = openApiOf([create, get], { ...O, tokenUrl: "https://id.example/token" });
    const post = at(doc, "/paths/~1v1~1loans/post") as Record<string, unknown>;
    expect(post.security).toEqual([
      { bearer: ["lending.loans:write"] },
      { oauth2: ["lending.loans:write"] },
    ]);
    expect((post.parameters as { name: string }[]).map((p) => p.name)).toEqual(["Idempotency-Key"]);
    expect(at(post, "/requestBody/required")).toBe(true);
    // what a client sends may leave out a field with a default; an answer may get a field later
    expect(at(post, "/requestBody/content/application~1json/schema/required")).toEqual(["amount"]);
    expect(at(doc, "/components/schemas/Loan/additionalProperties")).toBeUndefined();
    expect(at(doc, "/components/schemas/Amount/additionalProperties")).toBe(false);
    expect(at(post, "/responses/default/content/application~1problem+json/schema")).toEqual({
      $ref: "#/components/schemas/Problem",
    });
    const params = at(doc, "/paths/~1v1~1loans~1{loan_id}/get/parameters") as {
      name: string;
      in: string;
      required: boolean;
      description?: string;
    }[];
    expect(params.map((p) => [p.name, p.in, p.required, p.description])).toEqual([
      ["loan_id", "path", true, undefined],
      ["limit", "query", false, "How many"],
      ["after", "query", false, undefined],
    ]);
  });
  it("keeps an input and an output of one name apart, and a schema that contains itself", () => {
    const Both = z.object({ n: z.number().default(1) }).meta({ id: "Both" });
    const Holder = z.object({ both: Both }).meta({ id: "Holder" });
    interface Tree {
      name: string;
      children: Tree[];
    }
    const Tree: z.ZodType<Tree> = z.object({
      name: z.string(),
      get children() {
        return z.array(Tree);
      },
    });
    const doc = openApiOf(
      [
        { ...create, body: Holder, responses: { 200: { description: "x", body: Holder } } },
        { ...get, responses: { 200: { description: "x", body: Tree } } },
      ],
      O,
    );
    expect(dangling(doc)).toEqual([]);
    const names = Object.keys((doc.components as { schemas: object }).schemas);
    // the schema that holds the changed one changes its name too
    expect(names).toEqual(
      expect.arrayContaining(["Both", "BothInput", "Holder", "HolderInput", "GetLoanAnswer200"]),
    );
    expect(at(doc, "/components/schemas/HolderInput/properties/both/$ref")).toBe(
      "#/components/schemas/BothInput",
    );
    expect(at(doc, "/components/schemas/GetLoanAnswer200/properties/children/items/$ref")).toBe(
      "#/components/schemas/GetLoanAnswer200",
    );
  });
  it("leaves out an internal route, but not its mistakes", () => {
    const inside = { ...get, internal: true } as const;
    expect(Object.keys(openApiOf([create, inside], O).paths)).toEqual(["/v1/loans"]);
    expect(() => openApiOf([create, { ...inside, scope: "all" }], O)).toThrow(/a scope is/);
  });
  it("names a deprecated route and the day it ends", () => {
    const deprecated = {
      since: "2027-01-01",
      sunset: "2027-07-01",
      docs: "https://help.example/v2",
    };
    const doc = openApiOf([{ ...get, deprecated }], O);
    expect(at(doc, "/paths/~1v1~1loans~1{loan_id}/get")).toMatchObject({
      deprecated: true,
      "x-sunset": "2027-07-01",
    });
    expect(deprecationHeaders(deprecated)).toEqual({
      Deprecation: "@1798761600",
      Sunset: "Thu, 01 Jul 2027 00:00:00 GMT",
      Link: '<https://help.example/v2>; rel="deprecation"',
    });
  });
});

describe("the scope and shape check", () => {
  const codes = (r: Partial<RouteContract>, more: RouteContract[] = []) =>
    routeIssues([...more, { ...get, ...r } as RouteContract]).map((i) => i.code);
  it("finds nothing in good contracts, the platform's own among them", () => {
    expect(routeIssues([create, get, ...Object.values(DESCRIBING_ROUTES)])).toEqual([]);
  });
  it("names each mistake", () => {
    expect(codes({ scope: "read:loans" })).toEqual(["scope"]);
    expect(codes({ scope: { open: " " } })).toEqual(["scope"]);
    expect(codes({ scope: undefined as never })).toEqual(["scope"]);
    expect(codes({ path: "/loans/{loan_id}" })).toEqual(["path"]);
    expect(codes({ path: "/v1/loans/{id}" })).toEqual(["params"]);
    expect(codes({ operationId: "get-loan" })).toEqual(["operation_id"]);
    expect(codes({ body: Loan })).toEqual(["body"]);
    expect(codes({ responses: { 404: { description: "none" } } })).toEqual(["responses"]);
    expect(codes({ responses: { 200: { description: "x", body: z.date() } } })).toEqual(["schema"]);
    expect(
      codes({
        deprecated: { since: "2027-02-30", sunset: "2027-07-01", docs: "https://x.example" },
      }),
    ).toEqual(["deprecated"]);
    expect(codes({}, [get])).toEqual(["duplicate_route", "duplicate_operation"]);
    // the same route, whatever its parameter is called
    expect(
      codes(
        { path: "/v1/loans/{id}", params: z.object({ id: z.string() }), operationId: "two22" },
        [get],
      ),
    ).toEqual(["duplicate_route"]);
  });
});

describe("the drift check", () => {
  const doc = openApiOf([create, get], O);
  it("is empty for the committed text of the same contracts, in any order of keys", () => {
    expect(openApiDrift(doc, openApiText(doc))).toEqual([]);
    const { paths, ...rest } = JSON.parse(openApiText(doc)) as OpenApiDocument;
    expect(openApiDrift(doc, JSON.stringify({ paths, ...rest }))).toEqual([]);
  });
  it("points at what was added, removed or changed", () => {
    const next = openApiOf([{ ...create, summary: "Open one loan" }], O);
    expect(openApiDrift(next, openApiText(doc))).toEqual([
      { at: "/paths/~1v1~1loans/post/summary", what: "changed" },
      { at: "/paths/~1v1~1loans~1{loan_id}", what: "removed" },
    ]);
    expect(openApiDrift(doc, openApiText(next))).toContainEqual({
      at: "/paths/~1v1~1loans~1{loan_id}",
      what: "added",
    });
  });
});

describe("a request against its contract", () => {
  it("gives the parsed values, with their defaults", () => {
    const r = parseRequest(get, { params: { loan_id: "lon_AB12" }, query: { limit: "5" } });
    expect(r).toEqual({
      ok: true,
      input: { params: { loan_id: "lon_AB12" }, query: { limit: 5 }, body: undefined },
    });
  });
  it("names the place of each error and never repeats what was sent", () => {
    const secret = "S3CRET-value";
    const r = parseRequest(create, {
      body: { amount: { paise: secret, currency: secret }, [secret]: 1 },
      query: { [secret]: "1" },
    });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(secret);
    expect(r.ok ? [] : r.errors.map((e) => e.path)).toEqual([
      "?",
      "/amount/paise",
      "/amount/currency",
      "/",
    ]);
    const path = parseRequest(get, { params: { loan_id: "x" }, query: { limit: "500" } });
    expect(path.ok ? [] : path.errors.map((e) => e.path)).toEqual(["{loan_id}", "?limit"]);
  });
  it("refuses a missing body, and gives at most a hundred errors", () => {
    expect(parseRequest(create, {})).toMatchObject({ ok: false, errors: [{ path: "/" }] });
    const many = routeContract({ ...create, body: z.array(z.number()) });
    const r = parseRequest(many, { body: Array.from({ length: 500 }, () => "x") });
    expect(r.ok ? 0 : r.errors.length).toBe(100);
  });
});

it("the answer of /v1/meta has versions with their days, and only https addresses", () => {
  const meta = {
    product: "udofin",
    version: "1.2.0",
    region: "ap-south-1",
    api_versions: [{ version: "v1", deprecated_on: null, sunset_on: null, docs_url: null }],
    openapi_url: "https://api.example/v1/openapi.json",
    asyncapi_url: null,
  };
  expect(ApiMeta.parse(meta)).toEqual(meta);
  expect(ApiMeta.safeParse({ ...meta, openapi_url: "http://api.example" }).success).toBe(false);
  expect(ApiMeta.safeParse({ ...meta, api_versions: [] }).success).toBe(false);
});
