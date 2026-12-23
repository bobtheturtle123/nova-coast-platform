// lib/legal/documents/messaging.js
// Messaging & SMS Policy. Adapted from drafts/messaging.md. This is the policy
// page served at /sms-consent; the per-channel SMS consent checkboxes
// themselves are defined in the acceptance layer (service/marketing).
import { ref } from "./_ref.js";

export default {
  slug: "messaging",
  title: "Messaging & SMS Policy",
  version: 1,
  status: "draft",
  consentType: "none",
  requiredFields: ["SUPPORT_EMAIL"],

  build(entity) {
    const supportEmail = ref(entity, "SUPPORT_EMAIL", "our support contact");

    return [
      {
        heading: "Studio obligations",
        blocks: [
          { p: 'Use only approved sender identities and campaigns. Obtain and document permission for the specific sender, number, channel, and purpose before sending. Keep service messages separate from advertising. Obtain prior express written consent for automated marketing texts through a separate, optional, affirmative action. Never condition a purchase on marketing consent, import purchased lists, or reuse opt-in records for another brand.' },
          { p: 'Record the exact disclosure, sender, form version, recipient, date, time, source, and affirmative action. Honor applicable consent, do-not-call, quiet-hour, registration, frequency, identification, and carrier rules. Where location or consent is uncertain, withhold the message. Do not add promotions to service alerts.' },
        ],
      },
      {
        heading: "Recipient terms",
        blocks: [
          { p: 'If you opt in, the sender shown on the form may text you about the selected program. Frequency varies with bookings or the disclosed campaign limit. Message and data rates may apply. Consent is optional. Reply STOP to stop or HELP for help, or contact the sender shown in the form. Carriers may delay or fail to deliver messages. Use your order page or contact the studio for urgent changes.' },
          { p: 'We honor a reasonable revocation request by any supported channel. After opting out, you may receive a single lawful, non-promotional confirmation. New texts require valid renewed permission. We do not transfer mobile opt-in information to other businesses for their own marketing. Service providers may process it to deliver and document requested communications.' },
        ],
      },
      {
        heading: "Email and sending",
        blocks: [
          { p: 'Use accurate sender details and subject lines, identify advertising as required, provide a valid physical postal address, and include a working unsubscribe method for commercial email. Honor opt-outs promptly and maintain suppression lists. Necessary account and security notices may continue without advertising.' },
          { p: `We may block unregistered or risky traffic and pause paid sending at approved limits. Charges follow the accepted rate schedule, including disclosed segment and carrier charges. Failed delivery may still incur provider costs. Contact ${supportEmail} for abuse or access questions.` },
        ],
      },
    ];
  },
};
