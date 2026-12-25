// Can the platform's own people still get in? (Owner answer #342; R1-D-578.) Break-glass and staff
// elevation ask for a hardware passkey, so a deployment where too few people hold one is locked out,
// and learns it in an emergency. This says so beforehand: at start-up in the log, and in the admin area.
import { IpbError } from "@infrabyx/contracts/errors";
import type { KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";
import { PLATFORM_TENANT_ID } from "./context.js";

/** Keys read longer ago than this, in hours, are called out as old. */
export const STAFF_KEYS_STALE_HOURS = 24;

/** The warnings in plain words, for the log and the admin area. */
export const STAFF_ACCESS_WARNINGS = {
  keys_never_read: {
    en: "The passkeys of platform staff have never been read, so nobody knows who could use emergency access. Run the staff key job.",
    hi: "प्लेटफ़ॉर्म कर्मचारियों की पासकी कभी पढ़ी नहीं गई है, इसलिए पता नहीं कि आपातकालीन पहुँच का उपयोग कौन कर सकता है। कर्मचारी पासकी जॉब चलाएँ।",
  },
  keys_stale: {
    en: "The passkeys of platform staff were last read more than 24 hours ago. Check the staff key job.",
    hi: "प्लेटफ़ॉर्म कर्मचारियों की पासकी 24 घंटे से अधिक पहले पढ़ी गई थी। कर्मचारी पासकी जॉब की जाँच करें।",
  },
  keys_unread: {
    en: "The passkeys of some platform staff could not be read yet, so they count as people without one. If this stays, check their accounts at the identity provider.",
    hi: "कुछ प्लेटफ़ॉर्म कर्मचारियों की पासकी अभी पढ़ी नहीं जा सकी, इसलिए उन्हें बिना पासकी वाला माना गया है। यदि यह बना रहे तो पहचान प्रदाता पर उनके खाते जाँचें।",
  },
  key_events_off: {
    en: "The identity provider's record of passkeys added and removed is not read, so a key that is added and removed again within the hour goes unnoticed. Turn these events on for the staff realm.",
    hi: "पासकी जोड़ने और हटाने का पहचान प्रदाता का रिकॉर्ड पढ़ा नहीं जा रहा है, इसलिए एक घंटे के भीतर जोड़ी और फिर हटाई गई पासकी का पता नहीं चलेगा। कर्मचारी रियल्म के लिए ये इवेंट चालू करें।",
  },
  no_passkey: {
    en: "Nobody on the platform staff holds a hardware passkey. Emergency access and staff elevation cannot be used.",
    hi: "प्लेटफ़ॉर्म के किसी कर्मचारी के पास हार्डवेयर पासकी नहीं है। आपातकालीन पहुँच और अस्थायी कर्मचारी पहुँच का उपयोग नहीं हो सकता।",
  },
  break_glass: {
    en: "Emergency access cannot be used. It needs a platform administrator with a hardware passkey, and a second administrator or a security officer with their own.",
    hi: "आपातकालीन पहुँच का उपयोग नहीं हो सकता। इसके लिए हार्डवेयर पासकी वाला एक प्लेटफ़ॉर्म प्रशासक, और अपनी पासकी वाला दूसरा प्रशासक या सुरक्षा अधिकारी चाहिए।",
  },
  elevation: {
    en: "Staff elevation cannot be used by everyone who may need it. It needs two platform administrators, each with a hardware passkey.",
    hi: "अस्थायी कर्मचारी पहुँच का उपयोग हर ज़रूरतमंद व्यक्ति नहीं कर सकता। इसके लिए दो प्लेटफ़ॉर्म प्रशासक चाहिए, दोनों के पास अपनी हार्डवेयर पासकी हो।",
  },
  no_dpo: {
    en: "The platform has no data protection officer, so nobody is told when emergency access is approved, and staff elevation is refused.",
    hi: "प्लेटफ़ॉर्म का कोई डेटा संरक्षण अधिकारी नहीं है, इसलिए आपातकालीन पहुँच स्वीकृत होने पर किसी को सूचना नहीं मिलती और अस्थायी कर्मचारी पहुँच अस्वीकार होती है।",
  },
} as const;

export type StaffAccessWarning = keyof typeof STAFF_ACCESS_WARNINGS;

export interface StaffAccessReadiness {
  /** Active members of the platform tenant with each role, and those of them who hold a passkey. */
  administrators: { people: number; withPasskey: number };
  securityOfficers: { people: number; withPasskey: number };
  dataProtectionOfficers: number;
  /** Active staff whose keys were never read. */
  unread: number;
  /** The oldest read among active staff; null when somebody was never read. */
  keysReadAt: Date | null;
  /** In the order to show them; empty when all is well. */
  warnings: StaffAccessWarning[];
}

interface Counts {
  staff: number;
  staff_keys: number;
  admins: number;
  admin_keys: number;
  officers: number;
  officer_keys: number;
  approver_keys: number;
  dpos: number;
  never_read: number;
  oldest: Date | null;
  stale: boolean;
  events_off: boolean;
}

/**
 * Reads the platform's own tables only, never the identity provider: quick enough for start-up. It
 * depends on `StaffKeys.sync` having run. Platform context; it writes nothing and refuses nothing.
 */
export async function staffAccessReadiness(
  kernel: Pick<MutationKernel, "read">,
  ctx: KernelContext,
): Promise<StaffAccessReadiness> {
  if (ctx.scope !== "platform" || ctx.tenantId !== PLATFORM_TENANT_ID)
    throw new IpbError("IPB-SEC-005", { detail: "readiness is read in the platform context" });
  const c = await kernel.read(ctx, async (tx) => {
    const r = await tx.query<Counts>(
      `with staff as (
         select m.roles, r.last_read_at, r.events_from,
                exists (select 1 from tenancy.staff_key k
                         where k.user_id = u.id and k.kind = 'passkey' and k.removed_at is null) as holds
           from tenancy.membership m
           join tenancy."user" u on u.id = m.user_id and u.status = 'active' and u.type = 'user'
           left join tenancy.staff_key_read r on r.user_id = u.id
          where m.tenant_id = $1 and cardinality(m.roles) > 0)
       select count(*)::int as staff,
              count(*) filter (where holds)::int as staff_keys,
              count(*) filter (where 'PLT_SUPER_ADMIN' = any(roles))::int as admins,
              count(*) filter (where 'PLT_SUPER_ADMIN' = any(roles) and holds)::int as admin_keys,
              count(*) filter (where 'PLT_SECURITY_OFFICER' = any(roles))::int as officers,
              count(*) filter (where 'PLT_SECURITY_OFFICER' = any(roles) and holds)::int as officer_keys,
              count(*) filter (where roles && array['PLT_SUPER_ADMIN', 'PLT_SECURITY_OFFICER'] and holds)::int
                as approver_keys,
              count(*) filter (where 'PLT_DPO' = any(roles))::int as dpos,
              count(*) filter (where last_read_at is null)::int as never_read,
              min(last_read_at) as oldest,
              coalesce(min(last_read_at) < now() - make_interval(hours => $2), false) as stale,
              coalesce(bool_or(last_read_at is not null
                               and (events_from is null
                                    or events_from < last_read_at - interval '1 hour')), false) as events_off
         from staff`,
      [PLATFORM_TENANT_ID, STAFF_KEYS_STALE_HOURS],
    );
    return r.rows[0] as Counts;
  });
  const warnings: StaffAccessWarning[] = [];
  if (c.staff === 0 || c.never_read === c.staff) warnings.push("keys_never_read");
  else {
    if (c.stale) warnings.push("keys_stale");
    if (c.never_read > 0) warnings.push("keys_unread");
    if (c.events_off) warnings.push("key_events_off");
    if (c.staff_keys === 0) warnings.push("no_passkey");
    else {
      // One administrator with a key asks; another person who may approve needs a key as well.
      if (c.admin_keys < 1 || c.approver_keys < 2) warnings.push("break_glass");
      if (c.admin_keys < 2) warnings.push("elevation");
    }
  }
  if (c.dpos === 0) warnings.push("no_dpo");
  return {
    administrators: { people: c.admins, withPasskey: c.admin_keys },
    securityOfficers: { people: c.officers, withPasskey: c.officer_keys },
    dataProtectionOfficers: c.dpos,
    unread: c.never_read,
    keysReadAt: c.never_read > 0 ? null : c.oldest,
    warnings,
  };
}

/**
 * For start-up: logs each warning in English and returns them. It never stops the application: a
 * check that cannot be made is itself logged. Call it after the database is ready.
 */
export async function warnStaffAccess(
  kernel: Pick<MutationKernel, "read">,
  ctx: KernelContext,
  log: (message: string, meta: { warning: string }) => void,
): Promise<StaffAccessWarning[]> {
  try {
    const { warnings } = await staffAccessReadiness(kernel, ctx);
    for (const w of warnings) log(STAFF_ACCESS_WARNINGS[w].en, { warning: `staff_access.${w}` });
    return warnings;
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    log("Whether platform staff can use emergency access could not be checked.", {
      warning: `staff_access.unchecked${typeof code === "string" ? `:${code}` : ""}`,
    });
    return [];
  }
}
