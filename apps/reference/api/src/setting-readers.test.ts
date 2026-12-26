// A wrapper round the settings must not lose `explain` without a word (LawDocsComply PR-LDC-89;
// R1-D-679): every settings type that a package takes names it, so an editor and a type that lists
// what the wrapper needs both show it.
import { expect, it } from "vitest";
import type { SettingsReader as AiSettings } from "@infrabyx/ai";
import type { SettingsReader as CmsSettings } from "@infrabyx/cms";
import type { RightsRequestsOptions } from "@infrabyx/consent";
import type { SettingSource } from "@infrabyx/contracts/setting-read";
import type { SettingsReader as FeedbackSettings } from "@infrabyx/feedback";
import type { NotifySettings } from "@infrabyx/notify";
import type { SettingsReader as TrustSettings } from "@infrabyx/trust";
import type { SettingsReader as WorkflowSettings } from "@infrabyx/workflow";

type Named<T> = "explain" extends keyof NonNullable<T> ? true : "explain is missing";

// The type check fails where a package stops naming it.
const named: {
  ai: Named<AiSettings>;
  cms: Named<CmsSettings>;
  consent: Named<RightsRequestsOptions["settings"]>;
  contracts: Named<SettingSource>;
  feedback: Named<FeedbackSettings>;
  notify: Named<NotifySettings>;
  trust: Named<TrustSettings>;
  workflow: Named<WorkflowSettings>;
} = {
  ai: true,
  cms: true,
  consent: true,
  contracts: true,
  feedback: true,
  notify: true,
  trust: true,
  workflow: true,
};

it("PR-LDC-89: every settings type that a package takes names explain", () => {
  expect(Object.values(named).every((n) => n === true)).toBe(true);
});
