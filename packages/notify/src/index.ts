// @infrabyx/notify — NOTIFY fan-out to in-app, email, SMS, WhatsApp and push (PL3 plan §6): the
// notification catalogue and its lint (`infrabyx-notify-lint`), routing, quiet hours and digest,
// resend classes, the platform suppression list (C-23), marketing consent, `kill.msg.*`, sealed
// push tokens and the workflow `ApprovalNotifier`.
// Tenant notification templates behind `TemplateResolver` (`TenantTemplateStore`, PR-LDC-27).
// Inbound email replies (`NotifyService.receiveReplies`, `getReply`; PR-LDC-50, R1-D-177).
// A mailbox as an intake (`MailboxIntake`; PR-OH-38, ADR-0021).
// Staff by role (`NotifyService.notifyStaff`, `enqueueStaff`, `deliveryReceipt`; PR-UDF-052, R1-D-222).
// A legal review of message texts, and the texts registered for SMS and WhatsApp
// (`TemplateRegistrations`; PR-EQ-1011, R1-D-793).
// Migrations: `notify/0001`–`0015`, applied by `infrabyx-migrate` when this package is installed.
export const PACKAGE_NAME = "@infrabyx/notify" as const;
export * from "./catalogue.js";
export * from "./routing.js";
export * from "./service.js";
export * from "./push-store.js";
export * from "./approval-notifier.js";
export * from "./settings-notifier.js";
export * from "./export-notifier.js";
export * from "./otp-sender.js";
export * from "./template-lint.js";
export { type NoticeDescriber, type NoticeWords, noticeVariableFindings } from "./notices.js";
export * from "./template-store.js";
export {
  type TemplateReview,
  type TemplateReviewInput,
  type TemplateReviewPolicy,
} from "./template-review.js";
export * from "./template-registration.js";
export * from "./reply.js";
export * from "./mailbox.js";
export * from "./cleanup.js";
export * from "./staff.js";
