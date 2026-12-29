// The NestJS application (IPB-D-05; PL6 plan §8.1): one module with the API's controllers, the
// services under one injection token, the problem filter, and the security headers of a JSON API.
// A zstd-coded request body is refused 415 before Nest's body parser or any guard (CVE-2026-124851,
// LDC-68; R1-D-294).
// `createApp` takes built services, so tests boot the same application on their own database.
import "reflect-metadata";
import { Module, type DynamicModule, type INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { apiSecurityHeaders } from "@infrabyx/config/security-headers";
import { refuseZstdBodies } from "@infrabyx/connectors/content-coding";
import type { Services } from "./services.js";
import { AuthController } from "./http/auth.controller.js";
import { GateController, PublicGateController } from "./http/gate.controller.js";
import { HealthController } from "./http/health.controller.js";
import { HelloController } from "./http/hello.controller.js";
import { ProblemFilter } from "./http/problem.js";
import { SERVICES } from "./http/tokens.js";

@Module({})
export class AppModule {
  static forServices(services: Services): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        HelloController,
        PublicGateController,
        GateController,
      ],
      providers: [{ provide: SERVICES, useValue: services }],
    };
  }
}

export async function createApp(services: Services): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule.forServices(services), {
    logger: ["error", "warn"],
    bodyParser: true,
  });
  // The headers come first of all, so that a refusal carries them too (IPB-10-11).
  app.use(apiSecurityHeaders({ hsts: "host" }));
  // Then, before any parser: `app.use` registers at once, and Nest adds its body parsers later, at
  // `init`, so this runs before body-parser could decode the body (`app.test.ts` proves the order).
  app.use(refuseZstdBodies);
  app.useGlobalFilters(new ProblemFilter());
  const http = app.getHttpAdapter().getInstance() as { disable?: (s: string) => void };
  http.disable?.("x-powered-by");
  app.enableShutdownHooks();
  return app;
}
