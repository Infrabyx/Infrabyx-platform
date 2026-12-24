import { describe, expect, it } from "vitest";
import { mailAuth } from "./mail-auth.js";

const auth = (...values: string[]) =>
  mailAuth(
    [
      { key: "received", value: "x" },
      ...values.map((value) => ({ key: "authentication-results", value })),
    ],
    "mx.example.in",
    "sender.example",
  );
const all = (r: "pass" | "fail" | "none" | "error") => ({ spf: r, dkimAligned: r, dmarc: r });

describe("what the mail server found out about the sender", () => {
  it("reads the server's own header", () => {
    expect(
      auth(
        'mx.example.in; dkim=pass header.i=@sender.example header.s=k1 header.b="a;b=c"; spf=pass (mx.example.in: domain of a@sender.example designates 192.0.2.1 as permitted; dmarc=fail) smtp.mailfrom=a@sender.example; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=sender.example',
      ),
    ).toEqual(all("pass"));
    expect(
      auth(
        "MX.example.in 1; spf = fail smtp.mailfrom=x; dkim/1=fail header.d=sender.example; dmarc=fail",
      ),
    ).toEqual(all("fail"));
    expect(auth("mx.example.in; none")).toEqual(all("none"));
    expect(
      auth(
        "mx.example.in; spf=softfail; dkim=neutral header.d=sender.example; dmarc=bestguesspass",
      ),
    ).toEqual(all("none"));
    expect(
      auth("mx.example.in; spf=temperror; dkim=permerror header.d=sender.example; dmarc=temperror"),
    ).toEqual(all("error"));
  });

  it("is unknown, and never a pass, when somebody else has spoken or nobody has", () => {
    const forged = "mx.example.in; spf=pass; dkim=pass header.d=sender.example; dmarc=pass";
    expect(auth()).toBeNull();
    // Written by the sender: the server's own header stands above it.
    expect(auth("mx.example.in; spf=fail; dmarc=fail", forged)).toMatchObject({
      spf: "fail",
      dmarc: "fail",
    });
    expect(auth("other.example; spf=pass", forged)).toBeNull();
    for (const v of [
      "spf=pass; dmarc=pass",
      "(mx.example.in; spf=pass",
      '"mx.example.in; spf=pass',
      ") mx.example.in; spf=pass",
      "x.mx.example.in; spf=pass",
      "",
    ])
      expect(auth(v), v).toBeNull();
    expect(
      mailAuth([{ key: "authentication-results", value: forged }], undefined, "sender.example"),
    ).toBeNull();
  });

  it("counts only what is about the sender's own domain", () => {
    expect(
      auth("mx.example.in; dkim=pass header.d=mailer.example; dmarc=pass header.from=evil.example"),
    ).toEqual(all("none"));
    expect(
      auth("mx.example.in; dkim=pass header.d=mailer.example; dkim=pass header.d=sender.example"),
    ).toMatchObject({ dkimAligned: "pass" });
    expect(
      auth(
        'mx.example.in; dkim=fail reason="x dkim=pass header.d=sender.example" header.d=sender.example',
      ),
    ).toMatchObject({ dkimAligned: "fail" });
    expect(auth("mx.example.in; spf=pass; spf=fail; dmarc=pass; dmarc=none")).toMatchObject({
      spf: "error",
      dmarc: "error",
    });
  });
});
