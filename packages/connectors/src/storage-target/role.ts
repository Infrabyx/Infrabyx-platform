// A role of the lender in place of an access key, for `target-s3` (PR-UDF-166 (2); owner's answer
// #385 (a); R1-D-699). The lender makes the role in its own AWS account; the role trusts one role of
// the platform and asks for an external id, so that nobody else can have the platform act on this
// lender's bucket. STS gives credentials of one hour, and the S3 client asks again before they end.
//
//   * STS is asked only in India: the address is always named, so that neither an environment
//     variable nor the SDK's global address can send the call elsewhere.
//   * Errors carry fixed labels only; never the account, the role, the external id or AWS's words.
import { AssumeRoleCommand, STSClient } from "@aws-sdk/client-sts";
import { storageTargetReason, storageTargetRefusal } from "@infrabyx/contracts/ports";
import { randomBytes, toHex } from "@infrabyx/crypto";
import type { S3TargetCredentials } from "./s3.js";

const ADAPTER = "target-s3";
/** One hour: the most that AWS gives when one role takes another. */
const DURATION_SECONDS = 3_600;
const ROLE_ARN = /^arn:aws:iam::\d{12}:role\/(?!aws-service-role\/)[\w+=,.@/-]{1,512}$/;
/** 22 characters are the fewest that can hold 128 random bits. */
const EXTERNAL_ID = /^[\w+=,.@:/-]{22,1224}$/;
const SESSION_NAME = /^[\w+=,.@-]{2,64}$/;
const STS_HOST = /^(?:[a-z0-9-]+\.)?sts\.(ap-south-[12])\.(?:vpce\.)?amazonaws\.com$/;

export interface S3TargetRole {
  /** The role in the lender's account: `arn:aws:iam::<account>:role/<name>`. */
  arn: string;
  /** Made once for this target by `newStorageTargetExternalId`, and never by the lender. */
  externalId: string;
  /** What the lender sees in its own log: the product and the target's id, never a person. */
  sessionName: string;
  /** The region whose STS is asked, when it is not the bucket's own. */
  stsRegion?: string;
  /** A private address of STS in the platform's network; India only. */
  stsEndpoint?: string;
  /** The platform's own credentials. Absent: the workload's own role, as the SDK finds it. */
  platformCredentials?: S3TargetCredentials | (() => Promise<S3TargetCredentials>);
}

/**
 * The external id of one target: 256 random bits. Keep it with the target and show it to the
 * lender's administrator, who writes it into the role. It is not a secret, but it is never used for a
 * second target.
 */
export const newStorageTargetExternalId = (): string => `ipb-${toHex(randomBytes(32))}`;

const refuse = (why: string) => storageTargetRefusal(ADAPTER, "adapter_unconfigured", why);

function stsAddress(role: S3TargetRole, region: string): { region: string; endpoint: string } {
  const at = role.stsRegion ?? region;
  if (!/^ap-south-[12]$/.test(at))
    throw storageTargetRefusal(ADAPTER, "residency", "STS is asked in India only");
  const endpoint = role.stsEndpoint ?? `https://sts.${at}.amazonaws.com`;
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    throw refuse("the address of STS is not valid");
  }
  const loopback = u.protocol === "http:" && u.hostname === "127.0.0.1";
  if (!loopback && (u.protocol !== "https:" || STS_HOST.exec(u.hostname)?.[1] !== at))
    throw storageTargetRefusal(ADAPTER, "residency", "STS is asked in India only, over HTTPS");
  return { region: at, endpoint };
}

export class RoleCredentials {
  private readonly client: STSClient;

  constructor(
    private readonly role: S3TargetRole,
    bucketRegion: string,
  ) {
    if (!ROLE_ARN.test(role.arn)) throw refuse("the ARN is not one of a role");
    if (!EXTERNAL_ID.test(role.externalId))
      throw refuse("the external id is made by newStorageTargetExternalId");
    if (!SESSION_NAME.test(role.sessionName)) throw refuse("the name of the session is not valid");
    this.client = new STSClient({
      ...stsAddress(role, bucketRegion),
      ...(role.platformCredentials ? { credentials: role.platformCredentials } : {}),
    });
  }

  /** Credentials of the lender's role, for at most one hour. */
  readonly get = async (): Promise<S3TargetCredentials> => this.take(this.role.externalId);

  /**
   * True only if AWS refuses the role without the external id. A role that forgot the condition can
   * be reached through the platform by anybody who knows its ARN, so such a target is not used.
   */
  async asksForExternalId(signal?: AbortSignal): Promise<boolean> {
    try {
      await this.take(undefined, signal);
      return false;
    } catch (e) {
      if (storageTargetReason(e) === "auth_failed") return true;
      throw e;
    }
  }

  private async take(
    ExternalId: string | undefined,
    signal?: AbortSignal,
  ): Promise<S3TargetCredentials> {
    let c;
    try {
      const r = await this.client.send(
        new AssumeRoleCommand({
          RoleArn: this.role.arn,
          RoleSessionName: this.role.sessionName,
          DurationSeconds: DURATION_SECONDS,
          ...(ExternalId === undefined ? {} : { ExternalId }),
        }),
        signal ? { abortSignal: signal } : {},
      );
      c = r.Credentials;
    } catch (e) {
      const { name, $metadata } = e as Error & { $metadata?: { httpStatusCode?: number } };
      const refused = $metadata?.httpStatusCode === 403 || name === "AccessDenied";
      const reason = refused ? "auth_failed" : name === "AbortError" ? "aborted" : "unavailable";
      throw storageTargetRefusal(ADAPTER, reason, `the lender's role was not given (${reason})`);
    }
    if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken || !c.Expiration)
      throw storageTargetRefusal(ADAPTER, "unavailable", "the answer of STS is not whole");
    return {
      accessKeyId: c.AccessKeyId,
      secretAccessKey: c.SecretAccessKey,
      sessionToken: c.SessionToken,
      expiration: c.Expiration,
    };
  }
}
