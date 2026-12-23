// lib/legal/documents/client.js
// Client & Gallery Terms. Adapted from drafts/client.md. consentType "client":
// accepted by a buyer/gallery user before a paid action or protected download.
import { ref } from "./_ref.js";

export default {
  slug: "client",
  title: "Client & Gallery Terms",
  version: 1,
  status: "draft",
  consentType: "client",
  requiredFields: ["LEGAL_NAME", "SUPPORT_EMAIL"],

  build(entity) {
    const operator = ref(entity, "LEGAL_NAME", "the operator of KyoriaOS");
    const supportEmail = ref(entity, "SUPPORT_EMAIL", "our support contact");

    return [
      {
        heading: "Who provides your order",
        blocks: [
          { p: `The studio named on your booking, purchase, or gallery page is your seller and your service contact. ${operator} provides the KyoriaOS software. By affirmatively accepting these terms you agree to these platform rules. Your separate agreement with the studio controls the shoot, price, cancellation, delivery, refunds, and permitted uses of the media — review it before placing an order, and contact the studio for changes or issues with the work.` },
        ],
      },
      {
        heading: "Bookings and payments",
        blocks: [
          { p: 'Provide accurate details and confirm your authority to arrange property access and to share submitted materials. Do not submit alarm codes or payment credentials in free text. By confirming payment you authorize the displayed seller charge for the stated amount. Payment processing may involve Stripe. Save your confirmation. Nothing here restricts your lawful refund, dispute, or consumer rights.' },
        ],
      },
      {
        heading: "Media access",
        blocks: [
          { p: 'Use files only within the studio’s express license. Receiving a link, paying an invoice, or downloading a file does not by itself transfer copyright or grant unrestricted reuse. Obtain permission before sublicensing, altering, redistributing, or using media for a new listing. Respect privacy, passwords, expiration dates, and download controls. Do not scrape or circumvent access limits.' },
          { p: 'Download and independently save authorized copies before the displayed expiration. Links can be revoked and files may expire. Floor plans, generated descriptions, virtual staging, and other illustrations may be approximate — verify material facts independently before relying on them.' },
        ],
      },
      {
        heading: "Your information and concerns",
        blocks: [
          { p: `The studio handles your booking and lead information under its own notice. Read the KyoriaOS Privacy Notice for our processing. Marketing is optional. Contact the studio for order records, and ${supportEmail} for platform help. Report unauthorized media through the Copyright Policy. We may restrict unsafe or unauthorized use. All users must follow the linked Content Safety Policy, and portal members also accept the Portal Terms. These rules preserve all mandatory rights and do not impose the studio’s business indemnity on you.` },
        ],
      },
    ];
  },
};
