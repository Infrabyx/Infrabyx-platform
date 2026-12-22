import { describe, it } from "vitest";
import { RuleTester } from "eslint";
import ipb from "./index.mjs";

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2024, sourceType: "module" },
});

const repo = "/repo";

describe("@IPB-01-AT-04 ipb/vendor-import (IPB-01-14)", () => {
  it("allows vendor SDKs only inside packages/connectors", () => {
    tester.run("vendor-import", ipb.rules["vendor-import"], {
      valid: [
        {
          code: `import { S3 } from "@aws-sdk/client-s3";`,
          filename: `${repo}/packages/connectors/storage/s3/index.ts`,
        },
        { code: `import { z } from "zod";`, filename: `${repo}/packages/cms/src/index.ts` },
        {
          code: `import { StoragePort } from "@infrabyx/contracts";`,
          filename: `${repo}/apps/api/src/modules/cases/service.ts`,
        },
      ],
      invalid: [
        {
          code: `import { S3 } from "@aws-sdk/client-s3";`,
          filename: `${repo}/apps/api/src/modules/cases/service.ts`,
          errors: [{ messageId: "vendor", data: { spec: "@aws-sdk/client-s3" } }],
        },
        {
          code: `import { S3 } from "@aws-sdk/client-s3";`,
          filename: `${repo}/packages/cms/src/index.ts`,
          errors: [{ messageId: "vendor" }],
        },
        {
          code: `import Anthropic from "@anthropic-ai/sdk";`,
          filename: `${repo}/packages/ai/src/gateway.ts`,
          errors: [{ messageId: "vendor" }],
        },
        {
          code: `const r = require("razorpay");`,
          filename: `${repo}/apps/api/src/modules/billing/pay.ts`,
          errors: [{ messageId: "vendor" }],
        },
        {
          code: `const m = await import("openai");`,
          filename: `${repo}/packages/vidhi/src/x.ts`,
          errors: [{ messageId: "vendor" }],
        },
      ],
    });
  });
});

describe("@IPB-01-AT-05 ipb/schema-boundary (IPB-01-09)", () => {
  it("fails on cross-module schema imports", () => {
    tester.run("schema-boundary", ipb.rules["schema-boundary"], {
      valid: [
        {
          code: `import { cases } from "./schema";`,
          filename: `${repo}/apps/api/src/modules/cases/repo.ts`,
        },
        {
          code: `import { cases } from "../schema.js";`,
          filename: `${repo}/apps/api/src/modules/cases/sub/repo.ts`,
        },
        {
          code: `import { LoanService } from "../loans/loan.service";`,
          filename: `${repo}/apps/api/src/modules/cases/repo.ts`,
        },
        {
          code: `import { tenants } from "./schema/tenant";`,
          filename: `${repo}/packages/tenancy/src/index.ts`,
        },
        {
          code: `import { TenantContext } from "@infrabyx/tenancy";`,
          filename: `${repo}/packages/audit/src/index.ts`,
        },
      ],
      invalid: [
        {
          code: `import { loans } from "../loans/schema";`,
          filename: `${repo}/apps/api/src/modules/cases/repo.ts`,
          errors: [{ messageId: "cross" }],
        },
        {
          code: `import { loans } from "../loans/drizzle/loans.schema.js";`,
          filename: `${repo}/apps/api/src/modules/cases/repo.ts`,
          errors: [{ messageId: "cross" }],
        },
        {
          code: `import { tenants } from "@infrabyx/tenancy/schema";`,
          filename: `${repo}/packages/audit/src/index.ts`,
          errors: [{ messageId: "cross" }],
        },
        {
          code: `import { pages } from "../../cms/src/schema";`,
          filename: `${repo}/packages/brand/src/index.ts`,
          errors: [{ messageId: "cross" }],
        },
      ],
    });
  });
});

describe("ipb/no-process-env (IPB-01-19)", () => {
  it("allows process.env only inside packages/config", () => {
    tester.run("no-process-env", ipb.rules["no-process-env"], {
      valid: [
        {
          code: `const v = process.env.APP_ENV;`,
          filename: `${repo}/packages/config/src/loader.ts`,
        },
        {
          code: `const v = settings.get("app.env");`,
          filename: `${repo}/packages/cms/src/index.ts`,
        },
      ],
      invalid: [
        {
          code: `const v = process.env.APP_ENV;`,
          filename: `${repo}/packages/cms/src/index.ts`,
          errors: [{ messageId: "env" }],
        },
        {
          code: `const v = process["env"].APP_ENV;`,
          filename: `${repo}/packages/connectors/email/ses/index.ts`,
          errors: [{ messageId: "env" }],
        },
      ],
    });
  });
});

describe("@IPB-12-AT-03 ipb/no-direct-crypto (IPB-12-05, @IPB-12-AT-03)", () => {
  it("allows cryptography only inside packages/crypto", () => {
    tester.run("no-direct-crypto", ipb.rules["no-direct-crypto"], {
      valid: [
        {
          code: `import { createHash } from "node:crypto";`,
          filename: `${repo}/packages/crypto/src/hash.ts`,
        },
        {
          code: `import { sha256Hex } from "@infrabyx/crypto";`,
          filename: `${repo}/packages/audit/src/ledger.ts`,
        },
        {
          code: `const crypto = makeCrypto(); crypto.thing();`,
          filename: `${repo}/packages/cms/src/x.ts`,
        },
      ],
      invalid: [
        {
          code: `import { createSign } from "node:crypto";`,
          filename: `${repo}/apps/api/src/modules/cases/sign.ts`,
          errors: [{ messageId: "module" }],
        },
        {
          code: `const c = require("crypto");`,
          filename: `${repo}/packages/audit/src/x.ts`,
          errors: [{ messageId: "module" }],
        },
        {
          code: `crypto.randomUUID();`,
          filename: `${repo}/packages/seed/src/x.ts`,
          errors: [{ messageId: "global" }],
        },
        {
          code: `globalThis.crypto.subtle.digest("SHA-256", b);`,
          filename: `${repo}/packages/ui/src/x.ts`,
          errors: [{ messageId: "global" }],
        },
      ],
    });
  });
});

describe("ipb/port-data-class (IPB-01-16, PL2-D-03)", () => {
  it("refuses a caller-stated class below the port default and allows raising it", () => {
    tester.run("port-data-class", ipb.rules["port-data-class"], {
      valid: [
        {
          code: `ports.EMAIL.send(m, { dataClass: "INTERNAL" });`,
          filename: `${repo}/apps/api/a.ts`,
        },
        {
          code: `ports.STORAGE.put(k, b, meta, { dataClass: "REGULATED" });`,
          filename: `${repo}/apps/api/a.ts`,
        },
        { code: `router["PAYMENTS"].refund(spec, key);`, filename: `${repo}/apps/api/a.ts` },
        { code: `logger.info({ dataClass: "PUBLIC" });`, filename: `${repo}/apps/api/a.ts` },
      ],
      invalid: [
        {
          code: `ports.STORAGE.put(k, b, meta, { dataClass: "INTERNAL" });`,
          filename: `${repo}/apps/api/a.ts`,
          errors: [{ messageId: "lowered" }],
        },
        {
          code: `ports.PAYMENTS.createOrder(spec, key, { dataClass: "CONFIDENTIAL" });`,
          filename: `${repo}/apps/api/a.ts`,
          errors: [{ messageId: "lowered" }],
        },
      ],
    });
  });

  it("requires every field of a port payload schema to carry an annotation", () => {
    tester.run("port-data-class", ipb.rules["port-data-class"], {
      valid: [
        {
          code: `export const SmsMessage = z.object({ to: recipient(E164), vars: internal(z.array(z.string())).optional() });`,
          filename: `${repo}/packages/contracts/src/ports/sms.ts`,
        },
        {
          code: `const Other = z.object({ a: z.string() });`,
          filename: `${repo}/packages/contracts/src/ports/sms.ts`,
        },
      ],
      invalid: [
        {
          code: `export const SmsMessage = z.object({ to: recipient(E164), body: z.string() });`,
          filename: `${repo}/packages/contracts/src/ports/sms.ts`,
          errors: [{ messageId: "unannotated" }],
        },
      ],
    });
  });
});

const jsx = new RuleTester({
  languageOptions: {
    ecmaVersion: 2024,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

describe("ipb/no-click-handler-on-static (whole-block click, R1-D-483)", () => {
  it("refuses onClick on a div or span without an interactive role", () => {
    jsx.run("no-click-handler-on-static", ipb.rules["no-click-handler-on-static"], {
      valid: [
        `<button type="button" onClick={go}>Open</button>`,
        `<a href="/x" onClick={track}>Open</a>`,
        `<div role="button" tabIndex={0} onClick={go}>Open</div>`,
        `<div role={role} onClick={go} />`,
        `<label onClick={go}>Name</label>`,
        `<Card onClick={go} />`,
        `<div className="ibx-block">text</div>`,
        `<ul role="menu" onKeyDown={move}><li role="none"><a role="menuitem" href="/x">X</a></li></ul>`,
        `<div onKeyDown={move}>x</div>`,
      ],
      invalid: [
        { code: `<div onClick={go}>Open</div>`, errors: [{ messageId: "static" }] },
        { code: `<span onMouseDown={go}>x</span>`, errors: [{ messageId: "static" }] },
        { code: `<li role="listitem" onClick={go}>x</li>`, errors: [{ messageId: "static" }] },
        { code: `<tr onClick={() => open(id)}><td>x</td></tr>`, errors: [{ messageId: "static" }] },
      ],
    });
  });
});

describe("ipb/no-nested-interactive (whole-block click, R1-D-483)", () => {
  it("refuses interactive elements inside a link, a button or a stretched block", () => {
    jsx.run("no-nested-interactive", ipb.rules["no-nested-interactive"], {
      valid: [
        `<a href="/x"><span>Loan</span> <strong>12</strong></a>`,
        `<article className="ibx-block"><h3><a className="ibx-block__link" href="/x">Loan</a></h3><p>Due</p><div className="ibx-block__actions"><button type="button">Approve</button></div></article>`,
        `<ClickableCard href="/x" title="Loan" actions={<Button>Approve</Button>}><p>Due today</p></ClickableCard>`,
        `<label><input type="checkbox" /> Remember</label>`,
        `<a href="/x"><input type="hidden" name="a" value="b" /></a>`,
        `<ul>{items.map((i) => <li key={i.id}><a href={i.href}>{i.label}</a></li>)}</ul>`,
        `<select name="s"><option value="a">A</option></select>`,
        `<div role="region" tabIndex={0}><table><tbody><tr><td><a href="/x">X</a></td></tr></tbody></table></div>`,
        `<div role="grid" onKeyDown={move}><div role="row"><div role="gridcell"><a href="/x">X</a></div></div></div>`,
      ],
      invalid: [
        {
          code: `<a href="/x">Loan <button type="button">Approve</button></a>`,
          errors: [{ messageId: "nested", data: { inner: "button", outer: "a" } }],
        },
        {
          code: `<a className="ibx-block__link" href="/x"><span><a href="/y">Borrower</a></span></a>`,
          errors: [{ messageId: "nested" }],
        },
        {
          code: `<ClickableCard href="/x" title="Loan"><Button>Approve</Button></ClickableCard>`,
          errors: [{ messageId: "nested", data: { inner: "Button", outer: "ClickableCard" } }],
        },
        {
          code: `<Tile href="/x">{open ? <a href="/y">More</a> : null}</Tile>`,
          errors: [{ messageId: "nested" }],
        },
        {
          code: `<button type="button"><div onClick={go}>x</div></button>`,
          errors: [{ messageId: "nested" }],
        },
        {
          code: `<a href="/x"><ul>{rows.map((r) => <li><a href={r.href}>{r.label}</a></li>)}</ul></a>`,
          errors: [{ messageId: "nested" }],
        },
      ],
    });
  });
});

describe("ipb/block-needs-target (whole-block click, R1-D-483)", () => {
  it("refuses a ClickableCard, Tile or ListRow without its link or action", () => {
    jsx.run("block-needs-target", ipb.rules["block-needs-target"], {
      valid: [
        `<ClickableCard href="/x" title="Loan" />`,
        `<Tile action={{ name: "select", value: "1" }} title="Due" value="3" />`,
        `<Tile disabledReason="No access" title="Due" value="3" />`,
        `<ListRow onClick={open} title="Loan" />`,
        `<ListRow {...row} />`,
        `<ui.Tile href="/x" title="Due" value="3" />`,
        `<Card title="x" />`,
      ],
      invalid: [
        { code: `<ClickableCard title="Loan" />`, errors: [{ messageId: "target" }] },
        { code: `<Tile title="Due" value="3" />`, errors: [{ messageId: "target" }] },
        { code: `<ui.ListRow title="Loan" />`, errors: [{ messageId: "target" }] },
      ],
    });
  });
});

describe("ipb/no-native-date-input (R1-D-530)", () => {
  it("refuses a native date or date-time input, and a Field of that type", () => {
    jsx.run("no-native-date-input", ipb.rules["no-native-date-input"], {
      valid: [
        `<BusinessDatePicker id="d" label="Date" />`,
        `<input type="text" />`,
        `<input type="time" />`,
        `<input type="hidden" name="date" value="2026-12-22" />`,
        `<input type={kind} />`,
        `<input {...props} />`,
        `<Field id="a" label="Amount" type="number" />`,
        `<Calendar type="date" />`,
        { code: `<Field type="date" />`, options: [{ components: ["TextField"] }] },
      ],
      invalid: [
        {
          code: `<input type="date" />`,
          errors: [{ messageId: "native", data: { name: "input", type: "date" } }],
        },
        {
          code: `<input type="datetime-local" name="at" />`,
          errors: [{ messageId: "native", data: { name: "input", type: "datetime-local" } }],
        },
        { code: `<input type={"DATE"} />`, errors: [{ messageId: "native" }] },
        { code: "<input type={`date`} />", errors: [{ messageId: "native" }] },
        { code: `<Field id="d" label="Due" type="date" />`, errors: [{ messageId: "native" }] },
        { code: `<ui.Field type="datetime-local" />`, errors: [{ messageId: "native" }] },
        {
          code: `<TextField type="date" />`,
          options: [{ components: ["TextField"] }],
          errors: [{ messageId: "native", data: { name: "TextField", type: "date" } }],
        },
      ],
    });
  });
});
