// Every component of `@infrabyx/ui/studio` rendered once by a server component (owner request
// PR-FBX-995 (a)), as a product's Studio routes mount them: the screens are async server
// components reading fake services in-process (the readers and the rich-text codec are functions,
// passed server to server). One action is a server action, which a screen may take in place of a
// URL. Synthetic and generic data.
import {
  ApprovalsScreen,
  BlockEditor,
  BrandEditScreen,
  BrandListScreen,
  ClaimsScreen,
  ConsentTextsScreen,
  ContentEditScreen,
  ContentListScreen,
  FeedbackScreen,
  Hidden,
  MediaScreen,
  PackPicker,
  PoliciesScreen,
  PolicyEditScreen,
  PreviewsScreen,
  PricingScreen,
  RedirectsScreen,
  ResourceVersionsPanel,
  StatusBadge,
  StudioPage,
  StudioSectionBox,
  TrustDocumentsScreen,
} from "@infrabyx/ui/studio";
import { uploadMedia } from "./actions.js";

export const dynamic = "force-dynamic";

const CTX = { who: "usr_editor" };
const BASE = "/studio";
const PACKS = [{ id: "brd_1", label: "Group" }];
const DAY = new Date("2026-11-30T00:00:00Z");

const ITEM = {
  id: "pag_1",
  type: "page",
  packId: "brd_1",
  locale: "en-IN",
  slug: "about",
  title: "About",
  status: "draft",
  currentRevisionId: "rev_2",
  publishedRevisionId: null,
  publishedPath: null,
  publishAt: null,
  unpublishAt: null,
  needsLegal: false,
  lastReviewedAt: DAY,
  deletedAt: null,
};
const BLOCKS = [{ type: "hero", heading: "Welcome" }];
const rev = (id, seq) => ({
  id,
  seq,
  title: "About",
  slug: "about",
  body: { template: "article", blocks: BLOCKS },
  seo: {},
  source: "editor",
  sanitiserReport: [],
  createdBy: "usr_editor",
  createdAt: DAY,
});
const CMS = {
  list: async () => [ITEM],
  get: async () => ITEM,
  revision: async (_c, id) => rev(id, id === "rev_2" ? 2 : 1),
  revisions: async () => [rev("rev_2", 2), rev("rev_1", 1)],
  redirects: async () => [
    {
      id: "rdr_1",
      from: "/old",
      to: "/new",
      status: 301,
      source: "manual",
      state: "pending",
      checkerId: null,
      legalReviewerId: null,
      hits: 0,
    },
  ],
  claims: async () => [
    {
      id: "clm_1",
      text: "A synthetic claim",
      value: "10",
      unit: "%",
      asOf: DAY,
      evidenceClass: "E0",
      kind: "figure",
      status: "proposed",
      reviewDue: DAY,
    },
  ],
};
const TRANSITIONS = {
  submit: { from: ["draft"] },
  approve: { from: ["in_review"] },
  publish_now: { from: ["approved"] },
};
const OPTIONS = {
  richText: {
    toText: (v) => (Array.isArray(v) ? v.map((p) => p.text).join("\n\n") : ""),
    fromText: (t) => t.split(/\n\s*\n/).map((text) => ({ text })),
    hint: "Paragraphs.",
  },
  specs: [
    {
      type: "hero",
      label: "Hero",
      template: { heading: "New heading" },
      fields: [
        { kind: "text", name: "heading", label: "Heading", required: true },
        { kind: "richtext", name: "body", label: "Body" },
      ],
    },
  ],
};
const BRAND_REV = {
  id: "brv_1",
  packId: "brd_1",
  body: {},
  hosts: [],
  status: "pending_approval",
  contrastGuardPassed: true,
  svgSanitised: true,
  legalReviewRequired: false,
  rollbackOf: null,
  makerId: "usr_a",
  checkerId: null,
  legalReviewerId: null,
};
const BRAND = {
  packs: async () => [
    {
      id: "brd_1",
      product: "EX",
      label: "Group",
      isDefault: true,
      status: "draft",
      publishedRevisionId: null,
      updatedAt: DAY,
    },
  ],
  revisions: async () => [BRAND_REV],
  pending: async () => [BRAND_REV],
};
const POLICY = {
  id: "pin_1",
  setId: "pol_1",
  key: "terms",
  versionLabel: "2.0",
  changeClass: "MINOR",
  title: "Terms of Use",
  body: "# Terms",
  hiSummary: null,
  summaryOfChanges: "A synthetic change",
  effectiveAt: DAY,
  privacyClass: false,
  state: "draft",
  seededPlaceholder: false,
  makerId: "usr_legal",
  checkerId: null,
  dpoId: null,
  lastReviewedAt: DAY,
};
const POLICIES = {
  setFor: async () => ({
    id: "pol_1",
    params: { grievance_officer: "A. Sample" },
    paramsVersion: 1,
    pendingParams: null,
    pendingMakerId: null,
  }),
  instances: async () => [POLICY],
  get: async () => POLICY,
  lint: async () => ({ findings: [] }),
  noticeStatus: async () => ({
    required: false,
    publishedAt: null,
    sentAt: null,
    notifiedAt: null,
    noticeDays: 30,
    effectiveFrom: null,
  }),
};
const TEXTS = {
  list: async () => [
    {
      id: "ctx_1",
      key: "consent.cookie.banner",
      version: "1.0",
      locale: "en-IN",
      region: "IN",
      body: "A synthetic consent text.",
      state: "draft",
    },
  ],
};
const CATALOGUE = async () => ({
  product: "EX",
  brand_pack_id: "brd_1",
  catalogue_version: "v1",
  catalogue_hash: "a".repeat(64),
  plans: [
    {
      plan_key: "basic",
      name: "Basic",
      features: [],
      prices: [
        {
          currency: "INR",
          amount_minor: 10000,
          period: "month",
          gst_rate_bp: 1800,
          tax_inclusive: false,
        },
      ],
      trial_days: 0,
    },
  ],
  coupons: [],
  fetched_at: "2026-11-30T00:00:00Z",
});
const RESOURCES = {
  view: async () => ({
    current: "1.0",
    versions: [{ version: "1.0", publishedAt: "2026-11-01T00:00:00Z", withdrawn: false }],
  }),
};

export default function Page() {
  const common = { ctx: CTX, base: BASE };
  return (
    <main id="main">
      <StudioPage base={BASE} section="pages" title="Studio parts">
        <PackPicker packs={PACKS} packId="brd_1" action="/studio/pages" />
        <StudioSectionBox id="box" title="A section">
          <Hidden values={{ itemId: "pag_1" }} />
          <StatusBadge status="draft" />
        </StudioSectionBox>
        <BlockEditor
          itemId="pag_1"
          revisionId="rev_2"
          blocks={BLOCKS}
          action="/studio/blocks"
          options={OPTIONS}
        />
      </StudioPage>
      <ContentListScreen
        {...common}
        cms={CMS}
        section="pages"
        title="Pages"
        packs={PACKS}
        packId="brd_1"
        types={["page"]}
        actions={{ create: "/a/create" }}
      />
      <ContentEditScreen
        {...common}
        cms={CMS}
        section="pages"
        itemId="pag_1"
        transitions={TRANSITIONS}
        actions={{ save: "/a/save", workflow: "/a/wf", preview: "/a/preview" }}
        blocks={{ options: OPTIONS, action: "/a/blocks" }}
        extra={
          <ResourceVersionsPanel
            resources={RESOURCES}
            packId="brd_1"
            itemId="pag_1"
            actions={{ withdraw: "/a/withdraw" }}
          />
        }
      />
      <BrandListScreen {...common} brand={BRAND} products={["EX"]} actions={{ create: "/b/new" }} />
      <BrandEditScreen
        {...common}
        brand={BRAND}
        packId="brd_1"
        actions={{ save: "/b/save", logo: "/b/logo", workflow: "/b/wf" }}
      />
      <RedirectsScreen
        {...common}
        cms={CMS}
        packs={PACKS}
        packId="brd_1"
        actions={{ add: "/r/add", review: "/r/review", import: "/r/import" }}
      />
      <MediaScreen
        {...common}
        media={{
          list: async () => [
            {
              id: "med_1",
              kind: "image",
              mime: "image/png",
              bytes: 2048,
              altText: null,
              decorative: false,
              createdAt: DAY,
            },
          ],
        }}
        actions={{ upload: uploadMedia, describe: "/m/describe", remove: "/m/remove" }}
      />
      <ClaimsScreen
        {...common}
        cms={CMS}
        actions={{ propose: "/c/propose", assign: "/c/assign", withdraw: "/c/withdraw" }}
      />
      <ApprovalsScreen
        {...common}
        cms={CMS}
        brand={BRAND}
        packs={PACKS}
        policies={POLICIES}
        texts={{ drafts: TEXTS.list }}
      />
      <PreviewsScreen {...common} cms={CMS} packs={PACKS} actions={{ preview: "/p/preview" }} />
      <PoliciesScreen
        {...common}
        policies={POLICIES}
        packs={PACKS}
        packId="brd_1"
        templates={[{ key: "terms", title: "Terms of Use" }]}
        actions={{ createSet: "/pol/set", params: "/pol/params", draft: "/pol/draft" }}
      />
      <PolicyEditScreen
        {...common}
        policies={POLICIES}
        id="pin_1"
        actions={{ edit: "/pol/edit", workflow: "/pol/wf" }}
      />
      <ConsentTextsScreen
        {...common}
        texts={TEXTS}
        actions={{ draft: "/t/draft", approve: "/t/approve" }}
      />
      <FeedbackScreen
        {...common}
        feedback={{
          queue: async () => [
            {
              id: "fbk_1",
              type: "accessibility",
              category: "ACCESSIBILITY",
              summary: "A synthetic report",
              route: "/",
              severity: null,
              status: "received",
              ohRef: null,
              priority: "P1",
              regulatedStep: true,
              ackDueAt: DAY,
              fixDueAt: null,
              slaBreaches: [],
              submittedAt: DAY,
            },
          ],
        }}
        type="accessibility"
        open
      />
      <TrustDocumentsScreen
        {...common}
        trust={{
          rows: async () => [
            {
              vad_id: "vad_1",
              version: 1,
              title: "Security overview",
              category: "POLICY",
              visibility: "PUBLIC",
              nda_required: false,
              valid_from: "2026-01-01",
              valid_until: null,
              mirror_state: "VISIBLE",
              digest_mismatch_at: null,
              synced_at: DAY,
            },
          ],
          staleness: async () => ({ asOf: "2026-11-30T00:00:00Z", stale: false }),
        }}
      />
      <PricingScreen {...common} catalogue={CATALOGUE} cms={CMS} packs={PACKS} packId="brd_1" />
    </main>
  );
}
