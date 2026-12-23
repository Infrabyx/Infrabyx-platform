// The number of trusted proxies must be said above dev and test (owner, 23 Dec 2026; R1-D-541).
import { describe, expect, it } from "vitest";
import { validateEnv } from "@infrabyx/config/env";
import { siteEnvSchema, siteGuards } from "./env.ts";

const load = (o: Record<string, string>) =>
  validateEnv(siteEnvSchema, {
    source: {
      APP_BASE_URL: "https://group.example.org",
      DB_URL: "postgres://app@db.example.org:5432/group",
      NODE_ENV: "production",
      ...o,
    },
    guards: siteGuards,
  });

describe("APP_TRUSTED_PROXIES", () => {
  for (const APP_ENV of ["local", "dev", "test", "preview"])
    it(`is 1 when it is missing in ${APP_ENV}`, async () => {
      const r = await load({ APP_ENV });
      expect(r.ok && r.values.APP_TRUSTED_PROXIES).toBe(1);
    });

  for (const APP_ENV of ["staging", "demo", "pre-prod", "prod", "dr"]) {
    it(`stops the start in ${APP_ENV} when it is missing, and says what to set`, async () => {
      for (const o of [{ APP_ENV }, { APP_ENV, APP_TRUSTED_PROXIES: "" }]) {
        const r = await load(o);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        const mine = r.failures.filter((f) => f.name === "APP_TRUSTED_PROXIES");
        expect(mine.map((f) => f.reason).join("; ")).toMatch(/number of proxies.*0 when none/);
      }
    });
    it(`takes 0 in ${APP_ENV}`, async () => {
      const r = await load({ APP_ENV, APP_TRUSTED_PROXIES: "0" });
      const mine = r.ok ? [] : r.failures.filter((f) => f.name === "APP_TRUSTED_PROXIES");
      expect(mine).toEqual([]);
    });
  }
});
