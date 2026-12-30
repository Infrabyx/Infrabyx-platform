// The NestJS side of the route contracts (IPB-10-02, IPB-10-13; Finbyx PR-FBX-47). `@Contract(route)`
// is the only place that says a route's method and path; the request is checked with the schemas that
// make the OpenAPI document, after the guards and before the handler.
import {
  BadRequestException,
  Controller,
  RequestMapping,
  RequestMethod,
  SetMetadata,
  UseInterceptors,
  applyDecorators,
  createParamDecorator,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
  type Type,
} from "@nestjs/common";
import type { Observable } from "rxjs";
import type { ProblemFieldError } from "@infrabyx/contracts/errors";
import {
  ApiMeta,
  DESCRIBING_ROUTES,
  deprecationHeaders,
  openApiOf,
  parseRequest,
  type OpenApiOptions,
  type RouteContract,
  type RouteInput,
  type RouteRequest,
} from "@infrabyx/contracts/openapi";

const CONTRACT = "infrabyx:route-contract";
// Nest's own keys for what `@Get("x")` and `@Controller("y")` write (`@nestjs/common/constants`).
const NEST_PATH = "path";
const NEST_METHOD = "method";

interface ContractRequest extends RouteRequest {
  contractInput?: unknown;
}
interface HeaderResponse {
  setHeader(name: string, value: string): unknown;
}

/** The field errors of a refused request, for the product's problem filter (IPB-10-04 `errors[]`). */
export function requestErrorsOf(err: unknown): ProblemFieldError[] | undefined {
  if (!(err instanceof BadRequestException)) return undefined;
  const body = err.getResponse() as { errors?: unknown };
  return Array.isArray(body.errors) ? (body.errors as ProblemFieldError[]) : undefined;
}

/** Checks the request; 400 with the fields when it does not fit. Put on the route by `@Contract`. */
export class RouteContractInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const route = contractOf(context.getHandler());
    if (!route) return next.handle();
    const http = context.switchToHttp();
    if (route.deprecated)
      for (const [k, v] of Object.entries(deprecationHeaders(route.deprecated)))
        http.getResponse<HeaderResponse>().setHeader(k, v);
    const req = http.getRequest<ContractRequest>();
    const parsed = parseRequest(route, req);
    if (!parsed.ok)
      throw new BadRequestException({
        message: "The request does not match its contract",
        errors: parsed.errors,
      });
    req.contractInput = parsed.input;
    return next.handle();
  }
}

/**
 * The contract of a handler: `contractOf(context.getHandler())`. The product's guard reads the scope
 * from it, so that the scope in the document is the one that is asked for.
 */
export const contractOf = (handler: object): RouteContract | undefined =>
  Reflect.getMetadata(CONTRACT, handler) as RouteContract | undefined;

/**
 * Puts a handler on the method and path of its contract. The controller itself has no path:
 * `@Controller()`. `prefix`: the application's own global prefix, when it has one (`/v1`).
 */
export function Contract(route: RouteContract, o: { prefix?: string } = {}): MethodDecorator {
  const prefix = o.prefix ?? "";
  if (prefix && !route.path.startsWith(`${prefix}/`))
    throw new RangeError(`${route.path} does not begin with ${prefix}`);
  return applyDecorators(
    RequestMapping({
      method: RequestMethod[route.method],
      path: route.path.slice(prefix.length).replace(/\{([^}]+)\}/g, ":$1"),
    }),
    SetMetadata(CONTRACT, route),
    UseInterceptors(RouteContractInterceptor),
  );
}

/**
 * The checked input: `create(@ContractInput() input: RouteInput<typeof createLoan>)`. The values of the
 * request itself are what the client sent, unchecked.
 */
export const ContractInput = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const input = context.switchToHttp().getRequest<ContractRequest>().contractInput;
  if (input === undefined) throw new TypeError("@ContractInput needs @Contract on the handler");
  return input as RouteInput<RouteContract>;
});

/**
 * The contracts of a set of controllers, and the handlers that have none. Give it every controller of
 * the application, so that a route without a contract cannot hide; `without` is empty then, or the
 * check fails.
 */
export function contractsOf(controllers: readonly Type<unknown>[]): {
  routes: RouteContract[];
  without: string[];
} {
  const routes: RouteContract[] = [];
  const without: string[] = [];
  for (const c of controllers) {
    // A handler may stand on a class that the controller extends; its own comes first.
    const seen = new Set<string>();
    for (
      let p = c.prototype as object | null;
      p && p !== Object.prototype;
      p = Object.getPrototypeOf(p) as object | null
    )
      for (const name of Object.getOwnPropertyNames(p)) {
        const handler = Object.getOwnPropertyDescriptor(p, name)?.value as unknown;
        if (name === "constructor" || typeof handler !== "function" || seen.has(name)) continue;
        seen.add(name);
        if (Reflect.getMetadata(NEST_METHOD, handler) === undefined) continue;
        const route = contractOf(handler);
        const at = Reflect.getMetadata(NEST_PATH, c) as string | string[] | undefined;
        if (!route) without.push(`${c.name}.${name}`);
        else if (at && at !== "/")
          without.push(`${c.name}.${name} (the controller has a path of its own)`);
        else routes.push(route);
      }
  }
  return { routes, without };
}

/**
 * The controller of `GET /v1/openapi.json` and `GET /v1/meta` (IPB-10-13), both public: leave them out
 * of the product's guard. It makes the document once, when the class is made, and refuses to start
 * with a wrong contract.
 */
export function describingController(o: {
  routes: readonly RouteContract[];
  openapi: OpenApiOptions;
  meta: ApiMeta;
  /** The application's own global prefix, as for `@Contract`. */
  prefix?: string;
}): Type<unknown> {
  const at = o.prefix === undefined ? {} : { prefix: o.prefix };
  const document = openApiOf([...o.routes, ...Object.values(DESCRIBING_ROUTES)], o.openapi);
  const meta = ApiMeta.parse(o.meta);
  const v1 = meta.api_versions.find((v) => v.version === "v1");
  const old =
    v1?.deprecated_on && v1.sunset_on && v1.docs_url
      ? { since: v1.deprecated_on, sunset: v1.sunset_on, docs: v1.docs_url }
      : undefined;
  const route = <R extends RouteContract>(r: R): RouteContract =>
    old ? { ...r, deprecated: old } : r;

  class DescribingController {
    openapi(): unknown {
      return document;
    }
    meta(): ApiMeta {
      return meta;
    }
  }
  // The decorators as functions: this package is built without decorator syntax.
  Controller()(DescribingController);
  for (const name of ["openapi", "meta"] as const) {
    const handler = Object.getOwnPropertyDescriptor(DescribingController.prototype, name)!;
    Contract(route(DESCRIBING_ROUTES[name]), at)(DescribingController.prototype, name, handler);
  }
  return DescribingController;
}
