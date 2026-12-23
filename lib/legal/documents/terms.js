// lib/legal/documents/terms.js
// Business Terms of Service. Adapted from the V2 draft (drafts/terms.md) to
// KyoriaOS's actual functionality. Entity identity resolves from lib/legal/
// entity.js with neutral fallbacks; no operator is invented. consentType
// "registration": this is the primary document accepted at business signup.
import { ref } from "./_ref.js";

export default {
  slug: "terms",
  title: "Business Terms of Service",
  version: 1,
  status: "draft",
  consentType: "registration",
  requiredFields: ["LEGAL_NAME", "ADDRESS", "LEGAL_EMAIL"],

  build(entity) {
    const operator = ref(entity, "LEGAL_NAME", "the operator of KyoriaOS");
    const address = ref(entity, "ADDRESS", "its registered business address");
    const legalEmail = ref(entity, "LEGAL_EMAIL", "our legal contact");

    return [
      {
        heading: "1. Your contract",
        blocks: [
          { p: `${operator}, located at ${address}, operates KyoriaOS. "We" means that operator. "You" means the business identified at acceptance, including a sole proprietor where applicable. You must be at least 18, legally able to contract, and authorized to bind that business. Subscriptions are for business use only. Send notices to ${legalEmail}.` },
          { p: 'By selecting the agreement box and submitting registration, you accept these Terms and the linked Billing, Payments, Storage, Acceptable Use, Messaging, Content Safety, and Copyright policies. The Data Processing Addendum applies to processing we perform on your behalf. Our Privacy and Cookie notices describe our data practices. The Client Terms apply to your buyers and gallery users. The Portal Terms also apply to portal members.' },
          { p: 'A signed amendment controls any identified conflict. The Addendum controls data processing, the accepted order controls price, quantities, and term, and a specific policy controls its own subject. These Terms otherwise control. Purchase-order boilerplate has no effect.' },
        ],
      },
      {
        heading: "2. Access and responsibility",
        blocks: [
          { p: 'During your authorized term we grant you a limited, nonexclusive, nontransferable right to use enabled features for your business. Invite only authorized users. Protect your credentials, use available security controls, remove departing users, and report suspected compromise promptly. You are responsible for your instructions, your authorized users, your permission settings, and your sharing choices.' },
          { p: 'We retain our software, designs, documentation, and marks. You may not resell access, sublicense the software, circumvent metering, or copy protected elements except as the law permits. We may freely use voluntary product suggestions without payment, excluding your confidential information and your media.' },
        ],
      },
      {
        heading: "3. Platform boundaries",
        blocks: [
          { p: 'We provide software for bookings, payments, media delivery, and related workflows. The studio supplies the photography and contracts directly with its buyers. We do not supervise shoots, guarantee bookings, verify property conditions, broker real estate, or insure transactions. No agency or partnership arises merely from use of the platform.' },
        ],
      },
      {
        heading: "4. Your storefront and sales",
        blocks: [
          { p: 'Display your legal seller identity, reliable contact details, total price, refund and rescheduling rules, fulfillment terms, and media license before you accept an order. Honor your offers and all applicable tax, advertising, accessibility, MLS, drone, and consumer rules. Resolve complaints directly and preserve order records. Do not bind us to any buyer commitment.' },
          { p: 'White labeling permits approved branding while you are subscribed. You warrant authority over each logo, domain, and representation. Keep required disclosures and legal links visible. We may disconnect an unverified domain or misleading branding. You control your DNS renewals and must remove stale records when access ends.' },
        ],
      },
      {
        heading: "5. Media and rights",
        blocks: [
          { p: 'As between us, you retain the rights in your content. You grant us a worldwide, nonexclusive, royalty-free license to store, back up, transcode, resize, display, transmit, and deliver your content only to provide, secure, and support the service, to follow your sharing instructions, and to comply with law. We may sublicense those tasks to service providers under appropriate restrictions. The license ends as copies are removed, except for restricted retention permitted here.' },
          { p: 'Obtain all necessary photographer, property, talent, music, brand, privacy, and distribution permissions. Check releases and MLS restrictions before syndication. You set buyer rights. A link alone grants no ownership. Recipients may retain downloaded copies outside our control. We require separate permission for any promotional use of your media or general model training on it.' },
        ],
      },
      {
        heading: "6. Service changes and integrations",
        blocks: [
          { p: 'You authorize requested data exchanges with connected tools, and you must review their terms and revoke connections you no longer use. We may update features, limit traffic, and pause access for maintenance, security, or supplier failures. Beta tools may change or end at any time. No uptime, preservation, or response commitment applies unless signed.' },
          { p: 'If we permanently withdraw a material paid function without a comparable replacement during a prepaid term, notify us promptly. If we cannot restore it within 30 days, you may end the affected service and receive unused prepaid fees for that service. Mandatory remedies remain available.' },
        ],
      },
      {
        heading: "7. Confidentiality",
        blocks: [
          { p: 'Each party will protect the other’s nonpublic business, technical, and customer information that is reasonably understood to be confidential, using reasonable care and limiting use to this agreement. Share it only with personnel, advisers, and providers who need access and are bound to protect it, or as legally required with advance notice where lawful. This excludes information that is lawfully public, already known, independently developed, or lawfully received without restriction. These duties continue for three years after termination, and longer for protected personal data and trade secrets while they remain protected.' },
        ],
      },
      {
        heading: "8. Warranty disclaimer",
        blocks: [
          { p: 'TO THE FULLEST EXTENT PERMITTED BY LAW, THE SERVICE IS PROVIDED “AS IS” AND “AS AVAILABLE.” WE DISCLAIM THE IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, AND NONINFRINGEMENT. We do not promise error-free results, continuous access, successful delivery, conversion accuracy, or recovery of lost files. Maintain independent originals, records, and contingency plans.' },
        ],
      },
      {
        heading: "9. Limits of liability",
        blocks: [
          { p: 'TO THE FULLEST EXTENT PERMITTED BY LAW, WE AND OUR OWNERS, OFFICERS, EMPLOYEES, AND SUPPLIERS WILL NOT BE LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES, OR FOR LOST PROFITS, REVENUE, GOODWILL, DATA, OR BUSINESS INTERRUPTION, EVEN IF ADVISED OF THE POSSIBILITY.' },
          { p: 'OUR COMBINED AGGREGATE LIABILITY FOR ALL CLAIMS UNDER OR RELATED TO THIS AGREEMENT IS LIMITED TO THE KYORIAOS SERVICE FEES YOU PAID US IN THE 12 MONTHS BEFORE THE FIRST EVENT GIVING RISE TO A CLAIM, OR $100 IF GREATER. Buyer funds, taxes, and pass-through processor charges are excluded. Multiple claims do not increase this cap. These provisions apply across legal theories even if a limited remedy fails.' },
          { p: 'Nothing in this agreement excludes or limits liability for fraud, willful injury, gross negligence, violations of law to the extent they cannot be limited, or any other liability that cannot lawfully be limited. Mandatory rights and required refunds prevail. The protected persons above may enforce these protections directly.' },
        ],
      },
      {
        heading: "10. Business indemnity",
        blocks: [
          { p: 'To the extent permitted by law, you will defend and indemnify us and our officers, owners, employees, and agents against third-party claims, and resulting judgments, approved settlements, and reasonable defense costs, to the extent caused by your content, buyer transactions, messages, unlawful conduct, breach, or misuse by your authorized users. This excludes losses attributable to the protected party’s own fault.' },
          { p: 'We will promptly notify you, cooperate at your expense, and allow you to control the defense with reasonably acceptable counsel. Delay excuses your obligations only to the extent it is materially prejudicial. No settlement may impose an admission, obligation, or unreleased liability on us without our written consent. If you fail to defend after notice, we may defend and recover reasonable covered costs.' },
        ],
      },
      {
        heading: "11. Restrictions and exit",
        blocks: [
          { p: 'We may immediately restrict affected functions for a credible security, legal, payment, abuse, or excessive-usage risk. We will explain where lawful and practical and restore access when the issue is resolved. Either party may terminate for a material breach uncured 10 days after written notice, or immediately for an incurable material breach. We may decline renewal or discontinue the service on 30 days’ notice, refunding unused prepaid service if we end it early without cause. You may cancel under the Billing policy. The Storage policy governs export. Accrued payments, confidentiality, retained-data duties, ownership, disclaimers, liability limits, indemnity for prior events, and the dispute terms survive.' },
        ],
      },
      {
        heading: "12. Disputes and administration",
        blocks: [
          { p: 'California law governs, without its conflict-of-laws rules. Subject to mandatory law, both parties consent to the exclusive jurisdiction and venue of the state and federal courts in San Diego County, California. Either party may seek urgent relief where authorized. We may assign this agreement to an affiliate or a business successor that assumes our duties. Your assignment requires our written consent except where the law provides otherwise.' },
          { p: `Use your current account email for electronic notices and keep copies. We give 30 days’ advance notice of material changes, except for urgent legal or security changes on the earliest lawful notice, and we obtain renewed assent before applying material contractual changes. No change applies retroactively to accrued claims. These documents form the entire agreement. Invalid provisions are severable, and delay is not a waiver. Questions: ${legalEmail}.` },
        ],
      },
    ];
  },
};
