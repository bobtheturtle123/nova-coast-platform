// lib/legal/documents/cookies.js
// Cookie & Tracking Notice. Adapted from drafts/cookies.md.
import { ref } from "./_ref.js";

export default {
  slug: "cookies",
  title: "Cookie & Tracking Notice",
  version: 1,
  status: "draft",
  consentType: "none",
  requiredFields: ["PRIVACY_EMAIL"],

  build(entity) {
    const privacyEmail = ref(entity, "PRIVACY_EMAIL", "our privacy contact");
    const cookieRegister = ref(entity, "COOKIE_REGISTER", "our cookie register, available from the footer");
    const dnt = ref(entity, "DNT_RESPONSE", "to treat a recognized opt-out preference signal as a valid request where required");
    const crossSite = ref(entity, "CROSS_SITE", "described in our cookie register");

    return [
      {
        heading: "Browser storage",
        blocks: [
          { p: 'KyoriaOS and embedded providers may use cookies, local storage, and similar technologies. Necessary tools keep sessions secure, prevent fraud, remember your privacy choices, and support requested checkout; blocking them can interrupt login or payment.' },
          { p: `Optional tools, when enabled and permitted, may remember preferences, measure usage, or support marketing. Review ${cookieRegister} for each tool’s name, operator, purpose, category, duration, data recipients, and cross-site behavior. The register covers custom domains, public galleries, embedded players, and checkout as applicable.` },
        ],
      },
      {
        heading: "Your controls",
        blocks: [
          { p: 'Open Privacy choices in the footer to accept, reject, or adjust optional categories. You may change your choice later. Withdrawing permission stops future optional activity within our control. Clear existing browser storage through your browser settings. Your selection may need to be repeated across browsers or custom domains.' },
          { p: `We apply recognized opt-out preference signals such as Global Privacy Control wherever required. Our response to legacy Do Not Track signals is ${dnt}. Third-party collection over time and across websites is ${crossSite}. When you activate an external integration, its provider may apply its own notice.` },
        ],
      },
      {
        heading: "Studio sites",
        blocks: [
          { p: `Studios must disclose their own tags and embeds, obtain required permissions, and provide applicable opt-outs; they may not circumvent our preference controls. Ask the studio identified on the page about its separate practices. Contact ${privacyEmail} about KyoriaOS tracking or a missing choice.` },
        ],
      },
    ];
  },
};
