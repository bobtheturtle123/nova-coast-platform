// lib/legal/documents/prohibited-content.js
// ─────────────────────────────────────────────────────────────────────────────
// Content Safety & Prohibited Content policy.
//
// MODEL (owner decision, 2026-12-23): REACTIVE and CONTRACTUAL. This document
// states the prohibition and the user's acceptance of upload restrictions, and
// RESERVES the platform's right to investigate, restrict, remove and terminate.
// It does NOT promise that KyoriaOS monitors, reviews, or screens every upload,
// and it does not describe any proactive automated scanning or mandatory
// pre-delivery moderation (none is implemented). Normal photography uploads and
// deliveries are uninterrupted.
//
// Status is "draft" until the operator (LEGAL_NAME) and safety contacts are
// configured and the owner approves publication.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Resolve an entity field to display text, or a neutral fallback when the field
 * is not yet configured. Never emits a `[[...]]` placeholder token (those are a
 * build-gate failure); unresolved required fields are reported separately via
 * the registry's missingFields so a draft can still render for internal review
 * while publication stays blocked.
 */
function ref(entity, key, fallback) {
  return entity[key] || fallback;
}

export default {
  slug: "prohibited-content",
  title: "Content Safety & Prohibited Content Policy",
  version: 1,
  status: "draft",
  consentType: "registration",
  // Entity fields this document needs resolved before it may be published.
  requiredFields: ["LEGAL_NAME", "REPORT_URL", "SAFETY_EMAIL", "SUPPORT_EMAIL"],

  build(entity) {
    const operator = ref(entity, "LEGAL_NAME", "the operator of KyoriaOS");
    const reportUrl = ref(entity, "REPORT_URL", "the Report Content page in our Help Center");
    const safetyEmail = ref(entity, "SAFETY_EMAIL", "our designated safety contact");
    const supportEmail = ref(entity, "SUPPORT_EMAIL", "our support contact");

    return [
      {
        heading: "1. Prohibited throughout KyoriaOS",
        blocks: [
          {
            p: "You may not upload, create, store, request, link, embed, display, sell, or transmit pornography, sexually explicit material, advertising for sexual services, nonconsensual intimate imagery, voyeuristic material, or any sexual exploitation of a minor. This applies to real, staged, synthetic, altered, illustrated, and AI-generated material, and it applies everywhere on the platform — including private drafts, imports, links, messages, profile images, and password-protected galleries. Consent or lawful production does not make pornography acceptable here.",
          },
          {
            p: "Before submitting property photographs, check them for intimate images, exposed private photographs, and reflections in mirrors or screens, and remove or obscure such details locally. Never upload a suspected violation in order to demonstrate or report it.",
          },
        ],
      },
      {
        heading: "2. Your acceptance of upload restrictions",
        blocks: [
          {
            p: "By uploading or delivering any content through KyoriaOS, you represent that it complies with this policy and that you hold all rights and consents necessary to process and share it. These restrictions are a binding condition of your use of the platform and of every account, team member, and client you grant access.",
          },
        ],
      },
      {
        heading: "3. Report a concern or request removal",
        blocks: [
          {
            p: `Use ${reportUrl} — no account is required — or contact ${safetyEmail}. Provide a URL or listing reference and a brief description. Do not attach, download, or forward the material. Anyone may report a concern. If someone is in immediate danger, contact local emergency services.`,
          },
          {
            p: "If an intimate depiction of you was published without your consent, you or an authorized representative may request removal. Include your physical or electronic signature, information sufficient to locate the depiction, a brief good-faith statement that publication was nonconsensual with relevant context, and your contact information. Identify any representative's authority. You need not own the copyright or contact the person who uploaded it.",
          },
        ],
      },
      {
        heading: "4. What we may do",
        blocks: [
          {
            p: "We do not monitor, review, or screen every upload, and we make no promise to detect violations. We reserve the right, at our discretion, to investigate, restrict sharing of, remove, or disable content, to preserve material under restricted access, to suspend or terminate accounts, and to report unlawful activity to the appropriate authorities, where we consider it appropriate.",
          },
          {
            p: "For a valid nonconsensual-intimate-image request, we act as soon as practicable and within 48 hours, and make reasonable efforts to identify and remove known identical copies. Restricted legal preservation may continue. We cannot guarantee detection of every violation or removal of material from independent sites we do not control.",
          },
          {
            p: `For a suspected error, contact ${supportEmail} with the case reference only. We may withhold notice, reasons, access, or restoration where safety or legal considerations require it. A copyright counter-notice never overrides an independent safety restriction.`,
          },
        ],
      },
      {
        heading: "5. Operator",
        blocks: [
          {
            p: `This policy is administered by ${operator}. Capitalized terms not defined here have the meaning given in the Terms of Service.`,
          },
        ],
      },
    ];
  },
};
