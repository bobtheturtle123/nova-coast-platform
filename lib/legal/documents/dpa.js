// lib/legal/documents/dpa.js
// Data Processing Addendum. Adapted from drafts/dpa.md. The draft's
// "the studio instructs us to screen for prohibited content" clause is REMOVED
// and replaced with the reactive model (we do not screen on the studio's
// behalf; we independently reserve the right to act on reports and to meet our
// own legal duties).
import { ref } from "./_ref.js";

export default {
  slug: "dpa",
  title: "Data Processing Addendum",
  version: 1,
  status: "draft",
  consentType: "none",
  requiredFields: ["LEGAL_NAME", "PROCESSING_SCHEDULE", "SECURITY_SCHEDULE"],

  build(entity) {
    const operator = ref(entity, "LEGAL_NAME", "the operator of KyoriaOS");
    const processing = ref(entity, "PROCESSING_SCHEDULE", "our feature and vendor schedule, available on request");
    const security = ref(entity, "SECURITY_SCHEDULE", "our security schedule, available on request");

    return [
      {
        heading: "Scope and instructions",
        blocks: [
          { p: `The accepting studio is the business or controller, and ${operator} acts as service provider, contractor, or processor, as applicable, for studio-directed personal data. This Addendum forms part of the Business Terms. Each party will comply with applicable privacy law. The studio provides lawful instructions, required notices, and permissions, and determines the purposes. We separately determine the processing for our own subscription administration and our independent legal duties.` },
          { p: `For the service term and the authorized export and deletion periods, we collect, organize, store, transmit, transform, and erase client, lead, staff, property-occupant, and recipient data to manage bookings, sync requested calendars, generate requested media, host galleries, deliver files, send approved messages, record transactions, provide support, and secure those operations. Data includes contact, scheduling, property, media, message, payment-reference, activity, and access records. We do not screen uploads on the studio’s behalf; we independently handle our own mandatory reporting and preservation and may act on a report under the Content Safety Policy. The accepted feature and vendor schedule is ${processing}.` },
        ],
      },
      {
        heading: "Purpose restrictions",
        blocks: [
          { p: 'We process only on documented instructions, including your service selections, or as required by law, and we inform you of an unlawful instruction or compulsory processing where permitted. We will not sell or share covered personal information as defined by California law, use it for cross-context behavioral advertising, or retain, use, or disclose it outside the direct business relationship or the specified purposes except as legally permitted. We will not combine it with other sources except as expressly permitted by applicable law.' },
          { p: 'We provide the level of privacy protection required by applicable California law, comply with applicable CCPA obligations, and certify that we understand and will honor these restrictions. We promptly notify you if we determine we can no longer comply. You may take reasonable steps to stop and remedy unauthorized use, including suspension of transfers.' },
        ],
      },
      {
        heading: "Personnel and providers",
        blocks: [
          { p: 'We restrict access to authorized persons under confidentiality obligations. You generally authorize the providers on the linked schedule. We bind subprocessors in writing to equivalent applicable protections and remain responsible for their performance to the extent required by law.' },
        ],
      },
      {
        heading: "Changes and safeguards",
        blocks: [
          { p: 'We give 30 days’ advance notice of a new subprocessor. Object within 15 days on reasonable data-protection grounds, and we will seek a workable alternative. If it is unresolved before processing begins, either party may terminate the affected feature with a refund of unused prepaid fees for that feature. No restricted international transfer is authorized without applicable safeguards.' },
          { p: `Maintain appropriate security for your accounts, permissions, and endpoints. We maintain safeguards appropriate to the risk, including access control, tenant separation, encryption in transit and at rest, logging, and incident response, as detailed in ${security}.` },
        ],
      },
      {
        heading: "Requests and incidents",
        blocks: [
          { p: 'We promptly forward relevant individual requests to you unless prohibited, and assist with access, correction, deletion, portability, opt-outs, impact assessments, and regulator inquiries as applicable. We act on verified instructions and propagate required requests to relevant providers.' },
          { p: 'We notify you without undue delay after learning of a personal-data breach affecting your covered data, within any shorter legal deadline. We provide the available facts about timing, affected data and individuals, likely consequences, mitigations, and a contact, with updates as information develops. We assist with containment and legally required notifications. Each party retains its independent reporting duties.' },
        ],
      },
      {
        heading: "Verification and exit",
        blocks: [
          { p: 'We supply the information reasonably necessary to demonstrate compliance. You may take reasonable and appropriate monitoring steps, including annual reviews, testing, or independent assessments under confidentiality safeguards. Coordinate access to protect other tenants. Reasonable notice and ordinary business hours apply unless urgency, suspected noncompliance, or law requires otherwise.' },
          { p: 'On termination we return or delete covered data at your choice, subject to lawful retention and the export period, unless you request earlier deletion. We restrict retained copies to authorized purposes, cycle out backups on the disclosed schedule, and reapply deletion instructions after any restore. We confirm completion on reasonable request. This Addendum prevails over conflicting terms for covered processing and continues while we retain covered data.' },
        ],
      },
    ];
  },
};
