// lib/legal/documents/copyright.js
// Copyright & Takedown Policy (DMCA). Adapted from drafts/copyright.md.
// IMPORTANT: the designated-agent fields (AGENT_*) are UNRESOLVED and this
// document stays a draft until a real DMCA agent is registered with the U.S.
// Copyright Office and the owner approves. No agent is invented.
import { ref } from "./_ref.js";

export default {
  slug: "copyright",
  title: "Copyright & Takedown Policy",
  version: 1,
  status: "draft",
  consentType: "none",
  requiredFields: ["AGENT_NAME", "AGENT_ADDRESS", "AGENT_PHONE", "AGENT_EMAIL", "ABUSE_EMAIL"],

  build(entity) {
    const agentName = ref(entity, "AGENT_NAME", "our designated copyright agent (to be registered)");
    const agentAddress = ref(entity, "AGENT_ADDRESS", "the agent’s registered address (to be registered)");
    const agentPhone = ref(entity, "AGENT_PHONE", "the agent’s telephone number (to be registered)");
    const agentEmail = ref(entity, "AGENT_EMAIL", "the agent’s email (to be registered)");
    const abuseEmail = ref(entity, "ABUSE_EMAIL", "our abuse contact");

    return [
      {
        heading: "Designated agent",
        blocks: [
          { p: `Send copyright notices to ${agentName}, ${agentAddress}, ${agentPhone}, ${agentEmail}. For privacy, safety, or non-copyright concerns, use ${abuseEmail} instead. Do not include unnecessary personal information. We may share notice details with the affected uploader and our advisers to handle the claim.` },
        ],
      },
      {
        heading: "Request removal",
        blocks: [
          { p: 'Provide a physical or electronic signature of the copyright owner or an authorized representative. Identify the copyrighted work, or a representative list for multiple works at a single site. Identify the disputed material and give enough information to find it, preferably exact URLs. Include your mailing address, phone, and email if available.' },
          { p: 'State your good-faith belief that the disputed use is not authorized by the owner, its agent, or the law. State that your information is accurate and, under penalty of perjury, that you are authorized to act for the owner of the exclusive right involved. Consider licenses and lawful exceptions before filing.' },
        ],
      },
      {
        heading: "Counter-notice",
        blocks: [
          { p: 'If material was removed by mistake or misidentification, send the agent your signature, the material’s identity and former location, and a statement under penalty of perjury that you have a good-faith belief the removal or disabling resulted from mistake or misidentification.' },
          { p: 'Include your name, address, and telephone number. Consent to the jurisdiction of the federal district court for your address, or, if you are outside the United States, any judicial district where the service provider may be found. Agree to accept service from the original notifier or their agent.' },
        ],
      },
      {
        heading: "Response",
        blocks: [
          { p: 'We act expeditiously on a qualifying notice and promptly notify affected users. We forward a qualifying counter-notice to the notifier. Ordinarily we restore material 10 to 14 business days after receiving a valid counter-notice, unless the agent receives notice of a filed action seeking a court order to restrain the activity. Independent lawful restrictions may still apply.' },
          { p: 'We terminate repeat infringers in appropriate circumstances and accommodate standard technical measures as required. Knowing material misrepresentations may create liability.' },
        ],
      },
    ];
  },
};
