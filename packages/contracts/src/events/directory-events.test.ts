// PR-OH-48 (R1-D-718): the two messages of the directory of professionals (§6.29).
import { describe, expect, it } from "vitest";
import { verhoeffValid } from "../aadhaar.js";
import {
  DIRECTORY_EVENTS,
  PROFESSIONAL_SUSPENSION_REASONS,
  directoryIdempotencyKey,
} from "./directory-events.js";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";

/** An Aadhaar-shaped test value made at run time. */
const uid = Array.from({ length: 10 }, (_, d) => `23456789012${d}`).find(verhoeffValid)!;
const entry = {
  professional_id: "pro_01JF7Q",
  version: 1,
  name: "Advocate Test Person",
  address: "Chamber 1, Test Court Complex,\nNew Delhi 110001",
  telephones: ["+911100000000"],
  email: "advocate@example.org",
  enrolment_no: "D/123/2010",
  state_bar_council: "Bar Council of Delhi",
  enrolled_on: "2010-08-01",
  qualifications: ["LL.B."],
  practice_areas: ["Recovery of debts"],
  courts: ["Debts Recovery Tribunal I, Delhi"],
  languages: ["en", "hi"],
  equator_neutral: false,
};
const closed = {
  professional_id: "pro_01JF7Q",
  suspension_seq: 1,
  reason_class: "CERTIFICATE_LAPSED",
  effective_at: "2026-12-29T10:00:00+05:30",
};
const ok = (name: keyof typeof DIRECTORY_EVENTS, data: unknown) =>
  DIRECTORY_EVENTS[name].schema.safeParse(data).success;

describe("the directory of professionals @IPB-10-AT-01", () => {
  it("takes an entry and a suspension, and gives each its key", () => {
    expect(ok("ProfessionalEmpanelled", entry)).toBe(true);
    expect(
      ok("ProfessionalEmpanelled", { ...entry, telephones: [], email: null, courts: [] }),
    ).toBe(true);
    for (const reason_class of PROFESSIONAL_SUSPENSION_REASONS)
      expect(ok("ProfessionalSuspended", { ...closed, reason_class })).toBe(true);
    expect(directoryIdempotencyKey("ProfessionalEmpanelled", entry)).toBe(
      "professional_id=pro_01JF7Q|version=1",
    );
    expect(directoryIdempotencyKey("ProfessionalSuspended", closed)).toBe(
      "professional_id=pro_01JF7Q|suspension_seq=1",
    );
    for (const [name, spec] of Object.entries(DIRECTORY_EVENTS)) {
      expect(spec.type).toBe(`in.infrabyx.directory.${name}.v1`);
      expect(spec.type).toMatch(ECOSYSTEM_TYPE_REGEX);
      expect(spec.regulated).toBe(false);
    }
  });

  it("needs every field of the entry, also an empty one", () => {
    for (const k of Object.keys(entry)) {
      const { [k as keyof typeof entry]: _gone, ...rest } = entry;
      expect(ok("ProfessionalEmpanelled", rest), k).toBe(false);
    }
  });

  it("advertises nobody: no rating, fee, badge or link has a place", () => {
    for (const extra of [
      { rating: 5 },
      { fee_paise: 100 },
      { badge: "top" },
      { success_rate: "0.9" },
      { website: "https://example.org" },
      { place_of_practice: "Delhi" },
    ])
      expect(ok("ProfessionalEmpanelled", { ...entry, ...extra })).toBe(false);
    for (const link of ["see www.example.org", "https://example.org/me"])
      for (const f of ["name", "address", "state_bar_council"])
        expect(ok("ProfessionalEmpanelled", { ...entry, [f]: link }), f).toBe(false);
  });

  it("holds no Aadhaar number, no PAN, and a telephone number only in its field", () => {
    for (const text of [`UID ${uid}`, "PAN ABCDE1234F", "call 9000000000", "me@example.org"])
      for (const f of ["address", "practice_areas"] as const)
        expect(
          ok("ProfessionalEmpanelled", { ...entry, [f]: f === "address" ? text : [text] }),
          `${f}: ${text}`,
        ).toBe(false);
  });

  it("refuses a malformed value", () => {
    for (const bad of [
      { version: 0 },
      { version: 1.5 },
      { name: "" },
      { name: "Two\nlines" },
      { telephones: ["011 0000 0000"] },
      { telephones: ["+911100000000", "+911100000000"] },
      { email: "nobody" },
      { enrolled_on: "1 August 2010" },
      { languages: ["Hindi"] },
      { professional_id: "Test Person" },
    ])
      expect(ok("ProfessionalEmpanelled", { ...entry, ...bad }), JSON.stringify(bad)).toBe(false);
  });

  it("a suspension names its class and says nothing in words", () => {
    for (const bad of [
      { reason_class: "OTHER" },
      { reason: "an order of the council" },
      { effective_at: "2026-12-29" },
      { suspension_seq: 0 },
      { name: "Test Person" },
    ])
      expect(ok("ProfessionalSuspended", { ...closed, ...bad }), JSON.stringify(bad)).toBe(false);
  });
});
