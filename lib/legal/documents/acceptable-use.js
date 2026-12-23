// lib/legal/documents/acceptable-use.js
// Acceptable Use & AI Policy. Adapted from drafts/acceptable-use.md. Reporting
// and enforcement language is reactive (investigate/preserve/remove/terminate
// as permitted) — no proactive screening is promised.
import { ref } from "./_ref.js";

export default {
  slug: "acceptable-use",
  title: "Acceptable Use & AI Policy",
  version: 1,
  status: "draft",
  consentType: "registration",
  requiredFields: ["ABUSE_EMAIL"],

  build(entity) {
    const abuseEmail = ref(entity, "ABUSE_EMAIL", "our abuse contact");

    return [
      {
        heading: "Protect the platform",
        blocks: [
          { p: 'Do not access another workspace without permission, probe systems without authorization, disrupt the service, spread malware, scrape restricted data, evade quotas, create disposable accounts to obtain credits, or use galleries as unrelated bulk hosting. Do not share credentials, misrepresent your identity, or use our name to imply an endorsement.' },
        ],
      },
      {
        heading: "Protect people and property",
        blocks: [
          { p: 'We prohibit pornography and sexually explicit material in all areas, including private uploads. Follow the Content Safety Policy. Do not upload or distribute unlawful, exploitative, infringing, deceptive, discriminatory, or harassing material. Do not publish lockbox codes, alarm details, private records, payment credentials, or sensitive location information. Check photos, documents, reflections, and embedded metadata before sharing. Use access controls suitable for each property. Public links may be forwarded or indexed.' },
          { p: 'Obtain authority for lead collection and distribution. Do not use protected characteristics or their proxies to discriminate in housing advertising or services. Do not fabricate listings, reviews, buyer interest, property features, offers, or financial performance.' },
        ],
      },
      {
        heading: "AI and virtual staging",
        blocks: [
          { p: 'Enable optional AI processing only when you have rights to the inputs and authority to send them to the disclosed providers. Do not submit secrets, sensitive personal data, or unauthorized likenesses. Review every output before release. Verify dimensions, fixtures, property condition, claims, pricing, attribution, and licensing. Label material alterations and virtual staging as required, and retain your originals.' },
          { p: 'Generated results may be inaccurate, may resemble others’ results, and may not be available for exclusive ownership. We claim no additional ownership of your output. Do not use AI through this service to make housing-eligibility, credit, or other consequential decisions. We may meter or suspend generation when an approved allowance runs out.' },
        ],
      },
      {
        heading: "Reporting",
        blocks: [
          { p: `Send the relevant URL, workspace, time, and supporting information to ${abuseEmail}. As permitted by the Business Terms, we may investigate, preserve evidence, limit access, remove material, or terminate accounts. To request review of a decision, provide the decision reference and your relevant authorization. Do not resend harmful content.` },
        ],
      },
    ];
  },
};
