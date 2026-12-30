// The contract of an HTTP route, and the OpenAPI 3.1 document made from a set of them (IPB-10-02,
// IPB-10-13, IPB-10-18; Finbyx PR-FBX-47). The Zod schemas that check a request are the ones that
// describe it, so nobody writes OpenAPI by hand. Pure: no framework, no I/O. The NestJS side is in
// `@infrabyx/tenancy/nest`.
import { z } from "zod";
import { Problem, type ProblemFieldError } from "./errors.js";

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export interface RouteResponse {
  description: string;
  /** Left out: no body. */
  body?: z.ZodType;
}

export interface RouteDeprecation {
  /** The day from which it is deprecated, and the last day it answers: `2027-01-01`. */
  since: string;
  sunset: string;
  /** The page that says what to use instead. */
  docs: string;
}

export interface RouteContract {
  method: HttpMethod;
  /** `/v1/loans/{loan_id}`: version first, parameters in braces. */
  path: string;
  /** Unique in the product; the name of the call in a client library. */
  operationId: string;
  summary: string;
  description?: string;
  tags?: readonly string[];
  /**
   * `<module>.<resources>:<action>`, the resource in the plural (IPB-10-18). A route that needs none says why, as
   * `{ open: "Health check" }`; one that says neither does not compile.
   */
  scope: string | { open: string };
  /** One entry for each parameter of the path. Strings arrive: use `z.coerce` for a number. */
  params?: z.ZodObject;
  /** A name that is not listed is refused (IPB-10-06). */
  query?: z.ZodObject;
  body?: z.ZodType;
  /** By status. The problems (IPB-10-04) are added to each route. */
  responses: Readonly<Record<number, RouteResponse>>;
  /**
   * `Idempotency-Key` is asked for on POST and PATCH (IPB-10-07). False only where the call changes
   * nothing, such as a search that needs a body.
   */
  idempotencyKey?: false;
  /** The route needs `If-Match` (IPB-10-08). */
  ifMatch?: true;
  deprecated?: RouteDeprecation;
  /** Checked like every other, but left out of the published document: for the product's own pages. */
  internal?: true;
}

/** The parsed input of a route, as its handler gets it. */
export type RouteInput<R extends RouteContract> = {
  params: R["params"] extends z.ZodType ? z.output<R["params"]> : Record<string, never>;
  query: R["query"] extends z.ZodType ? z.output<R["query"]> : Record<string, never>;
  body: R["body"] extends z.ZodType ? z.output<R["body"]> : undefined;
};

/** Keeps the exact types of a contract, so that `RouteInput` knows them. */
export const routeContract = <const R extends RouteContract>(route: R): R => route;

const PATH = /^\/v[1-9]\d*(?:\/(?:[a-z0-9][a-z0-9._-]*|\{[a-z][a-z0-9_]*\}))+$/;
const SCOPE = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*:(?:read|write|delete|approve|export|admin)$/;
const OPERATION = /^[a-z][A-Za-z0-9]{2,79}$/;

export const pathParams = (path: string): string[] =>
  [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
const nameOf = (r: RouteContract) => `${r.method} ${r.path}`;
const isDay = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};

export interface RouteIssue {
  route: string;
  code:
    | "path"
    | "operation_id"
    | "duplicate_route"
    | "duplicate_operation"
    | "scope"
    | "params"
    | "body"
    | "responses"
    | "deprecated"
    | "schema";
  detail: string;
}

/**
 * What is wrong with a set of contracts; empty when nothing is. This is the `scope-coverage` check
 * too: a scope that is missing or not in the grammar is an issue, and an open route must say why.
 */
export function routeIssues(routes: readonly RouteContract[]): RouteIssue[] {
  const out: RouteIssue[] = [];
  const paths = new Set<string>();
  const operations = new Set<string>();
  for (const r of routes) {
    const issue = (code: RouteIssue["code"], detail: string) =>
      out.push({ route: nameOf(r), code, detail });
    if (!PATH.test(r.path)) issue("path", "a path is written /v1/loans/{loan_id}");
    if (!OPERATION.test(r.operationId)) issue("operation_id", "an operationId is in camelCase");
    // Two paths that differ only in the name of a parameter are the same route.
    const key = `${r.method} ${r.path.replace(/\{[^}]+\}/g, "{}")}`;
    if (paths.has(key)) issue("duplicate_route", "another contract has this method and path");
    paths.add(key);
    if (operations.has(r.operationId))
      issue("duplicate_operation", `another contract is named ${r.operationId}`);
    operations.add(r.operationId);
    if (typeof r.scope === "string") {
      if (!SCOPE.test(r.scope))
        issue("scope", "a scope is <module>.<resource>:<read|write|delete|approve|export|admin>");
    } else if (!r.scope?.open?.trim()) issue("scope", "a route without a scope says why");
    const named = pathParams(r.path).sort();
    const given = Object.keys(r.params?.shape ?? {}).sort();
    if (named.join() !== given.join() || new Set(named).size !== named.length)
      issue("params", `the path names [${named.join(", ")}], the schema [${given.join(", ")}]`);
    if (r.body && (r.method === "GET" || r.method === "DELETE"))
      issue("body", `${r.method} has no body`);
    const statuses = Object.keys(r.responses).map(Number);
    if (!statuses.some((s) => s >= 200 && s < 400))
      issue("responses", "no answer for a call that succeeds");
    if (statuses.some((s) => !Number.isInteger(s) || s < 200 || s > 599))
      issue("responses", "a status lies between 200 and 599");
    if (r.deprecated) {
      const { since, sunset, docs } = r.deprecated;
      if (!isDay(since) || !isDay(sunset) || since >= sunset || !docs.startsWith("https://"))
        issue("deprecated", "needs two days, the sunset after the first, and an https page");
    }
    try {
      schemasOf(r, new Components());
    } catch (e) {
      issue("schema", e instanceof Error ? e.message : "a schema has no JSON form");
    }
  }
  return out;
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type JsonObject = { [k: string]: Json };
const isObject = (v: Json | undefined): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Object keys in order, arrays as they are: the same content is the same text. */
function sorted(v: Json): Json {
  if (Array.isArray(v)) return v.map(sorted);
  if (!isObject(v)) return v;
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, sorted(v[k]!)]),
  );
}
const textOf = (v: Json) => JSON.stringify(sorted(v));

/**
 * The named schemas. Zod points at `#/$defs/x`, which inside an OpenAPI document would mean the root
 * of the document, so each one moves to `#/components/schemas` and its references with it.
 */
class Components {
  readonly schemas: JsonObject = {};

  /** The name under which a schema is kept; one that differs under the same name gets a longer one. */
  private keep(names: readonly string[], schema: (name: string) => Json): string {
    for (const name of names) {
      const s = schema(name);
      const there = this.schemas[name];
      if (there === undefined || textOf(there) === textOf(s)) {
        this.schemas[name] = s;
        return name;
      }
    }
    throw new RangeError(`two different schemas are named ${names[0]}`);
  }

  add(schema: z.ZodType, io: "input" | "output", hint: string): Json {
    const { $schema: _version, ...raw } = z.toJSONSchema(schema, {
      io,
      target: "draft-2020-12",
      // An answer may get a field later (IPB-10): only a strict schema closes the door.
      override: ({ zodSchema, jsonSchema }) => {
        const def = zodSchema._zod.def as { type: string; catchall?: unknown };
        if (io === "output" && def.type === "object" && def.catchall === undefined)
          delete jsonSchema.additionalProperties;
      },
    }) as unknown as JsonObject;
    const { $defs, ...root } = raw;
    const defs = isObject($defs) ? $defs : {};
    const side = io === "input" ? "Input" : "Output";
    const names = new Map<string, string>();
    // References among the schemas of one call need all the names first.
    const final = (def: string) =>
      names.get(def) ?? (/^__schema\d+$/.test(def) ? `${hint}_${def.slice(8)}` : def);
    const moved = (v: Json, self: string): Json => {
      if (Array.isArray(v)) return v.map((x) => moved(x, self));
      if (!isObject(v)) return v;
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => {
          if (k !== "$ref" || typeof x !== "string") return [k, moved(x, self)];
          if (x === "#") return [k, `#/components/schemas/${self}`];
          return [
            k,
            x.replace(/^#\/\$defs\/(.+)$/, (_m, d: string) => `#/components/schemas/${final(d)}`),
          ];
        }),
      );
    };
    // First every name that is taken by something else, then the schemas with the names that hold.
    // A new name changes the schemas that point at it, so this goes on until nothing moves.
    for (let again = true; again;) {
      again = false;
      for (const def of Object.keys(defs)) {
        const there = names.has(def) ? undefined : this.schemas[final(def)];
        if (there === undefined || textOf(there) === textOf(moved(defs[def]!, final(def))))
          continue;
        names.set(def, `${final(def)}${side}`);
        again = true;
      }
    }
    for (const def of Object.keys(defs)) this.keep([final(def)], (name) => moved(defs[def]!, name));
    if (!JSON.stringify(root).includes('"$ref":"#"')) return moved(root, hint);
    return { $ref: `#/components/schemas/${this.keep([hint], (name) => moved(root, name))}` };
  }
}

const PROBLEM = "Problem";
const pascal = (s: string) => s[0]!.toUpperCase() + s.slice(1);

function schemasOf(r: RouteContract, c: Components): JsonObject {
  const id = pascal(r.operationId);
  const parameters: Json[] = [];
  const from = (o: z.ZodObject | undefined, where: "path" | "query") => {
    if (!o) return;
    for (const [name, schema] of Object.entries(o.shape as Record<string, z.ZodType>)) {
      const s = c.add(schema, "input", `${id}${pascal(where)}${pascal(name)}`);
      const { description, ...rest } = isObject(s) ? s : { description: undefined };
      parameters.push({
        name,
        in: where,
        required: where === "path" || !schema.safeParse(undefined).success,
        ...(typeof description === "string" ? { description } : {}),
        schema: isObject(s) ? rest : s,
      });
    }
  };
  from(r.params, "path");
  from(r.query, "query");
  if ((r.method === "POST" || r.method === "PATCH") && r.idempotencyKey !== false)
    parameters.push({
      name: "Idempotency-Key",
      in: "header",
      required: true,
      description: "A UUIDv7. The same key with the same request gives the first answer again.",
      schema: { type: "string", format: "uuid" },
    });
  if (r.ifMatch)
    parameters.push({
      name: "If-Match",
      in: "header",
      required: true,
      description: "The ETag of the version that you change.",
      schema: { type: "string" },
    });
  const responses: JsonObject = {};
  for (const [status, a] of Object.entries(r.responses))
    responses[status] = {
      description: a.description,
      ...(a.body
        ? {
            content: {
              "application/json": { schema: c.add(a.body, "output", `${id}Answer${status}`) },
            },
          }
        : {}),
    };
  c.add(z.object({ p: Problem.meta({ id: PROBLEM }) }), "output", PROBLEM);
  responses.default = {
    description: "A problem (RFC 9457)",
    content: {
      "application/problem+json": { schema: { $ref: `#/components/schemas/${PROBLEM}` } },
    },
  };
  return {
    operationId: r.operationId,
    summary: r.summary,
    ...(r.description ? { description: r.description } : {}),
    ...(r.tags?.length ? { tags: [...r.tags] } : {}),
    ...(r.deprecated ? { deprecated: true, "x-sunset": r.deprecated.sunset } : {}),
    ...(typeof r.scope === "string" ? { "x-required-scope": r.scope } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...(r.body
      ? {
          requestBody: {
            required: !r.body.safeParse(undefined).success,
            content: { "application/json": { schema: c.add(r.body, "input", `${id}Body`) } },
          },
        }
      : {}),
    responses,
  };
}

export interface OpenApiOptions {
  title: string;
  /** The product's own version of the interface, `1.4.0`; not that of the packages. */
  version: string;
  description?: string;
  servers?: readonly { url: string; description?: string }[];
  /** Where a machine client gets its token (IPB-10-14 (a)). Without it only the bearer key is named. */
  tokenUrl?: string;
}

export type OpenApiDocument = JsonObject & { openapi: "3.1.1"; paths: JsonObject };

/**
 * The document, from the contracts alone. It throws on any `routeIssues`: a document that hides a
 * mistake is worse than none. Routes marked `internal` are checked and left out.
 */
export function openApiOf(routes: readonly RouteContract[], o: OpenApiOptions): OpenApiDocument {
  const issues = routeIssues(routes);
  if (issues.length > 0)
    throw new RangeError(
      `the contracts are wrong: ${issues.map((i) => `${i.route}: ${i.detail}`).join("; ")}`,
    );
  const c = new Components();
  const paths: JsonObject = {};
  const scopes: JsonObject = {};
  const open = routes.filter((r) => !r.internal);
  const at = (r: RouteContract) => `${r.path} ${HTTP_METHODS.indexOf(r.method)}`;
  for (const r of [...open].sort((a, b) => (at(a) < at(b) ? -1 : 1))) {
    const operation = schemasOf(r, c);
    if (typeof r.scope === "string") {
      scopes[r.scope] = "";
      operation.security = [{ bearer: [r.scope] }, ...(o.tokenUrl ? [{ oauth2: [r.scope] }] : [])];
    } else operation.security = [];
    paths[r.path] = { ...(paths[r.path] as JsonObject), [r.method.toLowerCase()]: operation };
  }
  return {
    openapi: "3.1.1",
    info: {
      title: o.title,
      version: o.version,
      ...(o.description ? { description: o.description } : {}),
    },
    ...(o.servers?.length ? { servers: o.servers.map((s) => ({ ...s })) } : {}),
    paths,
    components: {
      schemas: sorted(c.schemas) as JsonObject,
      securitySchemes: {
        bearer: { type: "http", scheme: "bearer", description: "An API key or an access token." },
        ...(o.tokenUrl
          ? {
              oauth2: {
                type: "oauth2",
                flows: {
                  clientCredentials: {
                    tokenUrl: o.tokenUrl,
                    scopes: sorted(scopes) as JsonObject,
                  },
                },
              },
            }
          : {}),
      },
    },
  };
}

/** The text to commit: two spaces, a line end, the same for the same contracts. */
export const openApiText = (doc: OpenApiDocument): string => `${JSON.stringify(doc, null, 2)}\n`;

const pointer = (k: string) => k.replace(/~/g, "~0").replace(/\//g, "~1");

/**
 * The `openapi-drift` check: where the document of the code and the committed one differ, as JSON
 * pointers. Empty when they are equal. The order of keys does not count.
 */
export function openApiDrift(
  code: OpenApiDocument,
  committed: string,
): { at: string; what: "added" | "removed" | "changed" }[] {
  const out: { at: string; what: "added" | "removed" | "changed" }[] = [];
  const walk = (a: Json, b: Json, at: string) => {
    if (isObject(a) && isObject(b)) {
      for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
        const next = `${at}/${pointer(k)}`;
        if (!Object.hasOwn(b, k)) out.push({ at: next, what: "added" });
        else if (!Object.hasOwn(a, k)) out.push({ at: next, what: "removed" });
        else walk(a[k]!, b[k]!, next);
      }
    } else if (textOf(a) !== textOf(b)) out.push({ at: at || "/", what: "changed" });
  };
  walk(JSON.parse(JSON.stringify(code)) as Json, JSON.parse(committed) as Json, "");
  return out;
}

export interface RouteRequest {
  params?: unknown;
  query?: unknown;
  body?: unknown;
}

const MAX_ERRORS = 100;

/**
 * Checks a request against its contract. Each error names its place: `/amount/currency` in the body,
 * `?limit` in the query, `{loan_id}` in the path. The words never repeat what was sent.
 */
export function parseRequest<R extends RouteContract>(
  route: R,
  req: RouteRequest,
): { ok: true; input: RouteInput<R> } | { ok: false; errors: ProblemFieldError[] } {
  const errors: ProblemFieldError[] = [];
  const read = (
    schema: z.ZodType | undefined,
    value: unknown,
    place: (path: readonly PropertyKey[]) => string,
  ): unknown => {
    if (!schema) return undefined;
    const r = schema.safeParse(value);
    if (r.success) return r.data;
    for (const i of r.error.issues)
      errors.push({
        path: place(i.path),
        code: i.code,
        // The names of unknown fields are the sender's own words.
        message: i.code === "unrecognized_keys" ? "a field that is not known" : i.message,
      });
    return undefined;
  };
  const names = (o: unknown) => (typeof o === "object" && o !== null ? Object.keys(o) : []);
  const params = read(route.params, req.params ?? {}, (p) => `{${String(p[0] ?? "")}}`);
  const query = read(
    route.query,
    { ...((req.query as object | undefined) ?? {}) },
    (p) => `?${String(p[0] ?? "")}`,
  );
  const known = new Set(Object.keys(route.query?.shape ?? {}));
  if (names(req.query).some((k) => !known.has(k)))
    errors.push({
      path: "?",
      code: "unrecognized_keys",
      message: `a parameter that is not known; known are: ${[...known].sort().join(", ") || "none"}`,
    });
  const body = read(route.body, req.body, (p) =>
    p.length === 0 ? "/" : `/${p.map((k) => pointer(String(k))).join("/")}`,
  );
  if (errors.length > 0) return { ok: false, errors: errors.slice(0, MAX_ERRORS) };
  return {
    ok: true,
    input: { params: params ?? {}, query: query ?? {}, body } as RouteInput<R>,
  };
}

/** The headers of a deprecated route or version (IPB-10-01; RFC 9745, RFC 8594). */
export function deprecationHeaders(d: RouteDeprecation): Record<string, string> {
  return {
    Deprecation: `@${Date.parse(`${d.since}T00:00:00Z`) / 1000}`,
    Sunset: new Date(`${d.sunset}T00:00:00Z`).toUTCString(),
    Link: `<${d.docs}>; rel="deprecation"`,
  };
}

const Day = z.string().refine(isDay, "a day is written 2027-03-31");
const Https = z
  .string()
  .max(500)
  .regex(/^https:\/\/\S+$/, "an https address");

/** What `GET /v1/meta` answers (IPB-10-13). */
export const ApiMeta = z.object({
  product: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
  version: z.string().min(1).max(100),
  /** The region in which the service runs, `ap-south-1`. */
  region: z.string().min(2).max(50),
  api_versions: z
    .array(
      z.object({
        version: z.string().regex(/^v[1-9]\d*$/),
        deprecated_on: Day.nullable(),
        sunset_on: Day.nullable(),
        docs_url: Https.nullable(),
      }),
    )
    .min(1),
  openapi_url: Https,
  /** Null while the product publishes no events. */
  asyncapi_url: Https.nullable(),
});
export type ApiMeta = z.infer<typeof ApiMeta>;

/** The contracts of the two routes that describe the rest: `/v1/openapi.json` and `/v1/meta`. */
export const DESCRIBING_ROUTES = Object.freeze({
  openapi: routeContract({
    method: "GET",
    path: "/v1/openapi.json",
    operationId: "getOpenapi",
    summary: "This document",
    scope: { open: "The description of the interface is public" },
    responses: { 200: { description: "The OpenAPI document", body: z.looseObject({}) } },
  }),
  meta: routeContract({
    method: "GET",
    path: "/v1/meta",
    operationId: "getMeta",
    summary: "The versions of the interface",
    scope: { open: "The versions of the interface are public" },
    responses: { 200: { description: "The versions", body: ApiMeta } },
  }),
});
