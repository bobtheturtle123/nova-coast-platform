// lib/legal/documents/privacy.js
// Privacy Notice. Adapted from drafts/privacy.md. The draft's proactive
// "we may screen uploads for prohibited material" language is REMOVED and
// replaced with the reactive/contractual model (we do not screen every upload;
// we reserve the right to act on reports). No SAFETY_PROCESSING vendor is
// described because none is engaged.
import { ref } from "./_ref.js";

export default {
  slug: "privacy",
  title: "Privacy Notice",
  version: 1,
  status: "draft",
  consentType: "none",
  requiredFields: ["LEGAL_NAME", "PRIVACY_EMAIL", "SECURITY_EMAIL"],

  build(entity) {
    const operator = ref(entity, "LEGAL_NAME", "the operator of KyoriaOS");
    const privacyEmail = ref(entity, "PRIVACY_EMAIL", "our privacy contact");
    const securityEmail = ref(entity, "SECURITY_EMAIL", "our security contact");
    const dataMap = ref(entity, "DATA_MAP", "our data map, available on request");
    const dataChoices = ref(entity, "DATA_CHOICES", "described on request and in your Privacy choices");
    const regions = ref(entity, "REGIONS", "the United States and our providers’ regions");
    const retention = ref(entity, "RETENTION_SCHEDULE", "our retention schedule, available on request");
    const rights = ref(entity, "RIGHTS_METHODS", "our Privacy choices and a request to our privacy contact");

    return [
      {
        heading: "Roles and collection",
        blocks: [
          { p: `${operator} operates KyoriaOS accounts, billing, support, security, and service administration. Studios decide how to use their bookings, leads, and galleries; we process those records on their instructions. Contact the identified studio about its own practices, or ask us to route a request.` },
          { p: `From you, studios, integrations, and devices we may receive names, contact details, business roles, sign-in identifiers, orders, invoices, payment status, uploaded media, property addresses, location metadata, messages, preferences, calendar details, device identifiers, IP addresses, access events, and support correspondence. Stripe collects payment credentials through its own payment interface. See ${dataMap} for the actual categories, purposes, recipients, and retention by feature.` },
        ],
      },
      {
        heading: "Use and disclosure",
        blocks: [
          { p: 'We use these records to authenticate users, schedule work, deliver media, process subscriptions, provide requested tools, prevent misuse, resolve disputes, and meet our legal duties. We do not monitor, review, or screen every upload. We reserve the right, where we consider it appropriate, to investigate reported content, restrict access for review, remove material, and preserve material under restricted access to comply with law or respond to a report.' },
          { p: 'We disclose relevant information to authorized team members, selected recipients, connected services, and our contracted infrastructure, communication, payment, support, and enabled AI providers. Public content can reach anyone. We may also disclose information as legally required, to protect safety, or in a business transfer subject to applicable protections.' },
          { p: `Our sale, sharing, targeted-advertising, and sensitive-information practices and the related choices are ${dataChoices}. Our processing locations and relevant safeguards are ${regions}. We use reasonable safeguards but cannot guarantee perfect security. Report a suspected exposure to ${securityEmail}.` },
        ],
      },
      {
        heading: "Retention and rights",
        blocks: [
          { p: `Listing media follows the Media Storage & Retention policy. Other records follow ${retention}, including backup rotation and billing, consent, suppression, and security records. Restricted copies may remain for legal duties or claims.` },
          { p: `Depending on your jurisdiction, you may request access, correction, deletion, portability, opt-out, limitation, nondiscrimination, or appeal through ${rights}. We verify requests proportionately, accept authorized agents where required, and explain any denial. The service is intended for adults. Report suspected child data for review. We update the effective date and give prominent notice of material changes, obtaining consent where required.` },
          { p: `Questions about this notice: ${privacyEmail}.` },
        ],
      },
    ];
  },
};
