// @IPB-10-AT-01 @IPB-10-AT-02 @IPB-10-AT-03 Routes built from their contracts on a real NestJS
// application: the request is checked with the schemas that make `/v1/openapi.json`, a refusal is a
// problem with the field's place, and a handler without a contract is found (PR-FBX-47).
import "reflect-metadata";
import type { AddressInfo } from "node:net";
import {
  CanActivate,
  Controller,
  Get,
  Module,
  UnauthorizedException,
  UseGuards,
  type ExecutionContext,
  type INestApplication,
  type Type,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  openApiDrift,
  openApiOf,
  openApiText,
  routeContract,
  type OpenApiDocument,
  type RouteInput,
} from "@infrabyx/contracts/openapi";
import {
  Contract,
  ContractInput,
  contractOf,
  contractsOf,
  describingController,
} from "@infrabyx/tenancy/nest";
import { ProblemFilter } from "./problem.js";

const Paper = z.object({ id: z.string(), retain_until: z.iso.date() }).meta({ id: "Paper" });
const ROUTES = {
  create: routeContract({
    method: "POST",
    path: "/v1/documents",
    operationId: "createDocument",
    summary: "Keep a document",
    scope: "vault.documents:write",
    body: z.object({ retain_until: z.iso.date() }).strict(),
    responses: { 201: { description: "Kept", body: Paper } },
  }),
  get: routeContract({
    method: "GET",
    path: "/v1/documents/{document_id}",
    operationId: "getDocument",
    summary: "One document",
    scope: "vault.documents:read",
    params: z.object({ document_id: z.string().regex(/^doc_\d+$/) }),
    query: z.object({ copies: z.coerce.number().int().max(9).default(1) }),
    responses: { 200: { description: "The document", body: Paper } },
  }),
};

class KeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { headers } = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | undefined> }>();
    if (!headers["x-key"]) throw new UnauthorizedException();
    // the scope that the document names is the one that is asked for
    const scope = contractOf(context.getHandler())?.scope;
    return headers["x-key"] === "k" || headers["x-key"] === scope;
  }
}

@Controller()
@UseGuards(KeyGuard)
class DocumentController {
  @Contract(ROUTES.create)
  create(@ContractInput() { body }: RouteInput<typeof ROUTES.create>) {
    return { id: "doc_1", retain_until: body.retain_until };
  }
  @Contract(ROUTES.get)
  get(@ContractInput() { params, query }: RouteInput<typeof ROUTES.get>) {
    return { id: params.document_id, copies: query.copies, retain_until: "2031-03-31" };
  }
}

const openapi = { title: "Vault", version: "1.0.0" };
const describing = (sunset = false) =>
  describingController({
    routes: contractsOf([DocumentController]).routes,
    openapi,
    meta: {
      product: "vault",
      version: "1.0.0",
      region: "ap-south-1",
      api_versions: [
        {
          version: "v1",
          deprecated_on: sunset ? "2026-12-31" : null,
          sunset_on: sunset ? "2027-03-31" : null,
          docs_url: sunset ? "https://help.example/v2" : null,
        },
      ],
      openapi_url: "https://api.example/v1/openapi.json",
      asyncapi_url: null,
    },
  });

async function serve(controllers: Type<unknown>[]): Promise<[INestApplication, string]> {
  @Module({ controllers })
  class App {}
  const app = await NestFactory.create(App, { logger: false });
  app.useGlobalFilters(new ProblemFilter());
  await app.listen(0, "127.0.0.1");
  return [app, `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`];
}

describe("routes from their contracts", () => {
  let app: INestApplication;
  let base: string;
  beforeAll(async () => {
    [app, base] = await serve([DocumentController, describing()]);
  });
  afterAll(() => app.close());
  const key = { "x-key": "k" };
  const post = (body: unknown, headers: Record<string, string> = key) =>
    fetch(`${base}/v1/documents`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  it("gives the handler the parsed input", async () => {
    const made = await post({ retain_until: "2031-03-31" });
    expect([made.status, await made.json()]).toEqual([
      201,
      { id: "doc_1", retain_until: "2031-03-31" },
    ]);
    const got = await fetch(`${base}/v1/documents/doc_7?copies=3`, { headers: key });
    expect(await got.json()).toMatchObject({ id: "doc_7", copies: 3 });
  });
  it("answers a request that does not fit with a problem that names the field", async () => {
    const r = await post(
      { retain_until: "next year" },
      { ...key, traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01` },
    );
    expect(r.status).toBe(400);
    expect(r.headers.get("content-type")).toMatch(/^application\/problem\+json/);
    const problem = (await r.json()) as Record<string, unknown>;
    expect(problem).toMatchObject({
      status: 400,
      trace_id: "a".repeat(32),
      errors: [{ path: "/retain_until" }],
    });
    expect(JSON.stringify(problem)).not.toMatch(/next year|stack|select /i);
    const q = await fetch(`${base}/v1/documents/doc_7?copies=99&all=1`, { headers: key });
    expect(q.status).toBe(400);
    expect(((await q.json()) as { errors: { path: string }[] }).errors.map((e) => e.path)).toEqual([
      "?copies",
      "?",
    ]);
  });
  it("asks the guard first: a stranger learns nothing about the fields", async () => {
    expect((await post({ wrong: true }, {})).status).toBe(401);
    const reads = { "x-key": "vault.documents:read" };
    expect((await post({ wrong: true }, reads)).status).toBe(403);
    expect((await fetch(`${base}/v1/documents/doc_7`, { headers: reads })).status).toBe(200);
  });
  it("serves the document and the versions, without a key, and without itself being a gap", async () => {
    const r = await fetch(`${base}/v1/openapi.json`);
    const doc = (await r.json()) as OpenApiDocument;
    expect(Object.keys(doc.paths)).toEqual([
      "/v1/documents",
      "/v1/documents/{document_id}",
      "/v1/meta",
      "/v1/openapi.json",
    ]);
    // what is served is what the contracts say
    expect(contractsOf([DocumentController, describing()]).without).toEqual([]);
    const meta = await fetch(`${base}/v1/meta`, { headers: { "accept-version": "2" } });
    expect(await meta.json()).toMatchObject({
      product: "vault",
      api_versions: [{ version: "v1" }],
    });
    expect(meta.headers.get("deprecation")).toBeNull();
  });
  it("sends the headers of a version that ends", async () => {
    const [old, at] = await serve([describing(true)]);
    try {
      const { headers } = await fetch(`${at}/v1/meta`);
      expect(headers.get("deprecation")).toBe("@1798675200");
      expect(headers.get("sunset")).toBe("Wed, 31 Mar 2027 00:00:00 GMT");
      expect(headers.get("link")).toBe('<https://help.example/v2>; rel="deprecation"');
    } finally {
      await old.close();
    }
  });
});

describe("what CI checks", () => {
  it("a field renamed without a new snapshot is drift, and its place is shown", () => {
    const { routes } = contractsOf([DocumentController]);
    const committed = openApiText(openApiOf(routes, openapi));
    expect(openApiDrift(openApiOf(routes, openapi), committed)).toEqual([]);
    const renamed = { ...ROUTES.create, body: z.object({ keep_until: z.iso.date() }).strict() };
    const drift = openApiDrift(openApiOf([renamed, ROUTES.get], openapi), committed);
    expect(drift.map((d) => d.what)).toEqual(expect.arrayContaining(["added", "removed"]));
    expect(drift.every((d) => d.at.startsWith("/paths/~1v1~1documents/post/"))).toBe(true);
  });
  it("finds a handler without a contract, one it inherits too, and a controller with a path", () => {
    class Base {
      @Get("hidden")
      hidden() {
        return 1;
      }
    }
    @Controller()
    class Child extends Base {
      @Contract(ROUTES.get)
      get() {
        return 1;
      }
      helper() {
        return 1;
      }
    }
    @Controller("v1")
    class Placed {
      @Contract(ROUTES.create)
      create() {
        return 1;
      }
    }
    const r = contractsOf([Child, Placed]);
    expect(r.routes).toEqual([ROUTES.get]);
    expect(r.without).toEqual(["Child.hidden", expect.stringMatching(/^Placed\.create/)]);
    expect(() => Contract(ROUTES.get, { prefix: "/v2" })).toThrow(/does not begin with/);
  });
  it("does not start with a contract that is wrong", () => {
    const wrong = { ...ROUTES.get, scope: "all" };
    expect(() =>
      describingController({ routes: [wrong], openapi, meta: { product: "x" } as never }),
    ).toThrow(/a scope is/);
  });
});
