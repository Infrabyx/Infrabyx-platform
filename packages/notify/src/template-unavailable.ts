import { PortError } from "@infrabyx/contracts/errors";
import type { ResolvedTemplate } from "@infrabyx/contracts/ports";

/**
 * A tenant's active SMS or WhatsApp selection that is no longer registered: the delivery fails closed
 * exactly as for a resolver's `null`, and the version's owner is known, so that they can be told.
 */
export class TemplateUnavailable extends PortError {
  constructor(
    channel: "sms" | "whatsapp",
    classId: string,
    readonly source: ResolvedTemplate["source"],
  ) {
    super("IPB-PORT-001", channel.toUpperCase(), {
      adapter: "notify",
      detail: `the ${channel} template of ${classId} is no longer registered for this tenant`,
      meta: { reason: "template_missing", definite: true },
    });
  }
}
