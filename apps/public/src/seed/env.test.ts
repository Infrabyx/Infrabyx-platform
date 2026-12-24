// Offices are optional in the public-site seed (LawDocs PR-LD-04).
import { describe, expect, it } from "vitest";
import { offices } from "./content.ts";
import { groupSeedEnvSchema } from "./env.ts";

describe("the seeded offices", () => {
  it("leaves out an office set to none, and seeds no office when all are", () => {
    const one = groupSeedEnvSchema.parse({ SEED_GROUP_OFFICE_NOIDA: "none" });
    expect(offices(one).map((o) => o.city)).toEqual(["Delhi", "Jaipur"]);
    const none = groupSeedEnvSchema.parse({
      SEED_GROUP_OFFICE_DELHI: "none",
      SEED_GROUP_OFFICE_NOIDA: "none",
      SEED_GROUP_OFFICE_JAIPUR: "none",
      SEED_GROUP_REGISTERED_OFFICE: "To be confirmed",
    });
    expect(offices(none)).toEqual([]);
  });
  it("still refuses an address without a PIN", () => {
    expect(groupSeedEnvSchema.safeParse({ SEED_GROUP_OFFICE_DELHI: "Somewhere" }).success).toBe(
      false,
    );
  });
});
