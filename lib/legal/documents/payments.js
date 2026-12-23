// lib/legal/documents/payments.js
// Payment Processing Terms (studio -> buyer sales). Adapted from
// drafts/payments.md. Describes the existing Stripe Connect model: supported
// client payments use direct charges on the studio's connected account. No
// billing/payment code is changed by this document.
import { ref } from "./_ref.js";

export default {
  slug: "payments",
  title: "Payment Processing Terms",
  version: 1,
  status: "draft",
  consentType: "registration",
  requiredFields: ["LEGAL_NAME"],

  build(entity) {
    const operator = ref(entity, "LEGAL_NAME", "the operator of KyoriaOS");

    return [
      {
        heading: "Separate transactions",
        blocks: [
          { p: `Your KyoriaOS subscription with ${operator} is separate from your sales to your clients. For studio sales you are the seller: you set prices, supply the work, issue receipts, account for taxes, and handle refunds, complaints, fraud, and chargebacks. Client funds do not count as your subscription payment.` },
          { p: 'Where enabled, you connect your own Stripe account and accept Stripe’s applicable agreements, including the Stripe Connected Account Agreement at https://stripe.com/connect-account/legal. You authorize us to submit transaction information and permitted payment, refund, and dispute instructions to Stripe on your behalf. Keep your verification and bank details accurate.' },
        ],
      },
      {
        heading: "Charges, fees, and shortfalls",
        blocks: [
          { p: 'Supported client payments use direct charges on the studio account. Stripe controls processing, verification, reserves, payout timing, and restrictions under its agreements. We do not promise payment approval, payout timing, or protection against reversals.' },
          { p: 'You bear the processing charges, dispute fees, refunds, and other seller costs assigned to you in the accepted fee schedule and the processor terms. Any KyoriaOS application fee and its refund treatment are shown before activation. We have no obligation to advance client refunds or to cover a studio shortfall.' },
          { p: 'If we incur documented out-of-pocket payment losses directly caused by your breach, fraud, or failure to fund a seller obligation, you will reimburse us to the extent lawful within 15 days of an itemized invoice. Contest errors promptly with evidence; undisputed amounts remain payable. This clause gives us no independent right to debit your bank account, and it does not change Stripe’s rights against either party.' },
        ],
      },
      {
        heading: "Payment integrity",
        blocks: [
          { p: 'Keep proof of customer authority, delivery, communications, and your applicable refund terms. Respond before processor deadlines and fund your own balance. We may disable new payments for suspected abuse, unsupported account settings, or missing verification; existing disputes and refunds still require attention through authorized channels. Do not transmit card numbers, security codes, or banking credentials through forms, media, or support messages.' },
        ],
      },
    ];
  },
};
