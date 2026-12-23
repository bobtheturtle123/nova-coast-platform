// lib/legal/documents/billing.js
// Subscription & Refund Policy (includes cancellation). Adapted from
// drafts/billing.md. Describes the existing Settings -> Billing cancellation
// path and recurring-charge disclosure. consentType "subscription": this is
// accepted at checkout for a paid plan.
import { ref } from "./_ref.js";

export default {
  slug: "billing",
  title: "Subscription & Refund Policy",
  version: 1,
  status: "draft",
  consentType: "subscription",
  requiredFields: ["SUPPORT_EMAIL"],

  build(entity) {
    const supportEmail = ref(entity, "SUPPORT_EMAIL", "our support contact");

    return [
      {
        heading: "Price and renewal",
        blocks: [
          { p: 'The checkout summary states your plan, included quantities, billing interval, currency, applicable taxes, charges due now, first renewal date, recurring amount, and cancellation cutoff. You authorize the disclosed recurring charges to your chosen payment method until you cancel. Each term renews for the displayed interval unless canceled before renewal. Keep your billing information current.' },
          { p: 'A trial or introductory discount converts only on the terms you explicitly accept at checkout. Cancel before conversion to avoid the next charge. We send a confirmation, applicable reminders, and a cancellation link to the registered billing contact. Save your receipt.' },
        ],
      },
      {
        heading: "Cancel or change a plan",
        blocks: [
          { p: `Use Settings → Billing → Cancel subscription, or the direct link in your receipt. Cancellation stops future renewals immediately, and we confirm the end date electronically. Paid features continue through the paid period unless suspended for cause. If access fails, contact ${supportEmail} with your account details. We honor timely requests after reasonable identity verification, including any alternate method required by law.` },
          { p: 'Upgrades and extra capacity require approval of the displayed charges and effective date. Downgrades take effect at renewal. If usage exceeds the new allowance, new work may pause until usage is reduced or capacity is expanded; we will identify the affected capacity before you confirm. We provide at least 30 days’ notice before a price increase at renewal, plus any additional notice the law requires. You may cancel before it takes effect.' },
        ],
      },
      {
        heading: "Refunds and arrears",
        blocks: [
          { p: `Fees for the current term are nonrefundable, and unused time and allowances carry no cash credit, except as expressly agreed or required by law. Report duplicates, errors, or unauthorized charges to ${supportEmail} promptly. We investigate and return confirmed overpayments to the original method where available. This does not restrict your lawful bank disputes.` },
          { p: 'We may retry authorized failed payments as disclosed, request an updated method, and restrict paid functions after notice. Cancellation does not erase accrued charges. You keep access to notices, cancellation, and eligible export even if billing is restricted. You are responsible for applicable transaction taxes, excluding our net income taxes.' },
        ],
      },
    ];
  },
};
