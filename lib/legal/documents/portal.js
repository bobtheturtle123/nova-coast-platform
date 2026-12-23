// lib/legal/documents/portal.js
// Agent & Brokerage Portal Terms. Adapted from drafts/portal.md. The upload
// license grant describes reactive review of reported content (not proactive
// safety screening). consentType "client": a portal member affirmatively
// accepts per studio before protected access.
import { ref } from "./_ref.js";

export default {
  slug: "portal",
  title: "Agent & Brokerage Portal Terms",
  version: 1,
  status: "draft",
  consentType: "client",
  requiredFields: ["LEGAL_NAME", "SECURITY_EMAIL", "SUPPORT_EMAIL"],

  build(entity) {
    const operator = ref(entity, "LEGAL_NAME", "the operator of KyoriaOS");
    const securityEmail = ref(entity, "SECURITY_EMAIL", "our security contact");
    const supportEmail = ref(entity, "SUPPORT_EMAIL", "our support contact");

    return [
      {
        heading: "Your access",
        blocks: [
          { p: `By accepting these terms you agree with ${operator} to follow these Portal Terms, the Client Terms, the Acceptable Use Policy, and the Content Safety Policy, and to review the Privacy Notice. You must be an adult authorized to access the identified studio workspace. If you accept on behalf of a brokerage, you confirm your authority to bind it. Your access does not authorize access for colleagues, former team members, or another brokerage.` },
          { p: `The studio controls which orders and listings it shares. Use only your own login. Protect your credentials, enable available multifactor authentication, and report mistaken access or suspicious activity promptly to ${securityEmail}. If you see another client’s files, stop viewing them, do not copy or share them, and report the listing reference only.` },
        ],
      },
      {
        heading: "Your media license",
        blocks: [
          { p: 'The studio or applicable rights holder decides which uses are licensed. Check the license for each listing before posting to the MLS, syndicating, editing, transferring to a replacement agent, advertising after a sale, or using media to train AI. Obtain written permission for additional uses. Portal availability does not expand a license. Expired hosting alone does not revoke rights already granted separately.' },
          { p: 'A brokerage change, a revoked invitation, a studio closure, an unpaid order under the studio’s terms, or a security restriction may end your access. Save permitted files before the earlier displayed deadline, and ask the studio about copies or new permissions. You have no automatic right to studio originals, to another agent’s records, or to the studio’s export window.' },
        ],
      },
      {
        heading: "Uploads and disputes",
        blocks: [
          { p: `When uploads are enabled, you warrant your authority over what you submit and grant us a limited, nonexclusive, worldwide, royalty-free license to process it through service providers for requested delivery, security, review of reported content, and lawful retention. You remain responsible for your actions. We may restrict access for suspected abuse and review errors through ${supportEmail}.` },
          { p: 'For business portal use, to the extent lawful, we disclaim the implied warranties and exclude indirect and consequential losses, including lost commissions. Our aggregate liability for portal claims is limited to the greater of $100 or the portal fees you paid us directly in the preceding 12 months. All exceptions in Business Terms section 9 apply. These limits do not restrict mandatory rights.' },
        ],
      },
    ];
  },
};
