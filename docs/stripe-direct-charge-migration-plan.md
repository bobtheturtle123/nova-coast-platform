# Stripe Connect Migration Plan — Destination Charges → Direct Charges (Tenant as Merchant of Record)

**Status:** PLAN FOR REVIEW. No live payment infrastructure is modified by this document.
**Author:** Claude (Opus 4.8), prepared for owner review.
**Date:** 2026-12-19

---

## 1. Goal (from owner)

Each tenant becomes the **merchant of record** for their own customer transactions; KyoriaOS is the software provider. Specifically:

1. Tenants are responsible for their own customer payments, refunds and disputes.
2. Each tenant's business name appears on customer statements and receipts.
3. KyoriaOS continues collecting applicable platform fees.
4. KyoriaOS minimizes exposure to tenant chargebacks and negative balances.
5. KyoriaOS subscription payments remain separate (always branded "KYORIAOS", on the platform account).

**Hard constraints:**
- Existing customer deposits, active bookings, outstanding balances, historical transactions, refunds and pending payouts must remain **fully functional**.
- Existing bookings continue through their **original** payment architecture; **new** bookings transition to the new architecture **after testing**.
- Do **not** require existing tenants to reconnect Stripe **unless technically necessary**.
- Do **not** modify live payment infrastructure until the owner reviews and approves this strategy.

---

## 2. Current architecture (verified from code)

- Connected accounts are **legacy v1 Express** — created in [lib/stripe.js](../lib/stripe.js) `createConnectAccount` with `type: "express"`, `business_type: "individual"`, capabilities `card_payments` + `transfers`.
- All client payments are **destination charges** on the **platform** account: `transfer_data.destination = <tenant account>` + `application_fee_amount`, **no `on_behalf_of`**, **no `statement_descriptor`** ([lib/stripe.js](../lib/stripe.js) `createConnectedPaymentIntent`, `buildConnectedSessionPaymentData`).
- Post-create routing is asserted by `verifyPiRouting` ([lib/connect.js](../lib/connect.js)), which is built entirely around `transfer_data.destination` + `application_fee_amount`.
- Webhook ([app/api/stripe/webhook/route.js](../app/api/stripe/webhook/route.js)) is a **platform** endpoint: it verifies with `STRIPE_WEBHOOK_SECRET`, reads `pi.metadata.{bookingId,tenantId,type}`, and treats `event.account` as `null` (destination charges fire on the platform). It re-verifies routing on `payment_intent.succeeded` and `checkout.session.completed` before finalizing.
- Subscriptions (platform plan, agent-pro, top-ups, domains) are plain **platform** charges — unrelated to Connect.

### Verified liability facts (Stripe docs)
- **Destination charges, with or without `on_behalf_of`:** *"Stripe debits dispute amounts and fees from your platform account."* Refunds debit the **platform** balance; the destination account keeps its transfer, "leaving the platform account to cover the negative balance from the refund."
- **`on_behalf_of` changes only presentment:** statement descriptor, settlement currency/country, fee country, statement address/phone, Checkout branding. **It does NOT move dispute/refund/negative-balance liability.**
- **Direct charges:** the charge lives on the **connected account's** balance; *"Stripe debits the disputed amount from the connected account's balance, not your platform's balance"*; refunds/chargebacks reduce the connected account's balance; the connected account's descriptor/brand shows; the platform still collects `application_fee_amount`.
- **Decisive caveat:** *"If you're using Express or Custom legacy account types, your platform is responsible for disputes and fraud,"* and direct charges *"aren't recommended for legacy v1 Express and Custom accounts."*

**Conclusion:** The liability goal is **unachievable on the current legacy v1 Express accounts** by any charge-type change. It requires a **new account model** where the connected account owns loss liability, combined with **direct charges**.

---

## 3. Target architecture

### 3.1 Account model
Create new connected accounts under the **account-controller model** (modern Connect) configured so the **connected account owns loss liability**, OR **Standard** accounts. Recommended: **controller-based accounts** with:

- `controller.losses.payments = "stripe"` — Stripe collects payment losses (disputes/refunds/negative balance) from the **connected account**, not the platform.
- `controller.fees.payer = "account"` (or `"application"` if KyoriaOS wants to pay Stripe fees and recover via the application fee — decision point §7).
- `controller.stripe_dashboard.type = "express"` — keep the lightweight Express-style dashboard UX for tenants (preserves current onboarding feel) while still being a loss-owning account. (`"full"` = Standard-style dashboard; decision point §7.)
- `controller.requirement_collection = "stripe"` — Stripe handles KYC collection (current Express behavior).
- Capabilities: `card_payments`, `transfers`.

This keeps the tenant onboarding experience close to today's Express flow while flipping loss liability to the tenant — the key difference from the legacy `type: "express"` accounts.

> Account `type`/`controller` properties are **immutable after creation**. Legacy Express accounts therefore **cannot be converted in place**. This is the one place where "reconnect unless technically necessary" is triggered: moving an existing tenant to the new liability model is technically a **new account** + KYC. Handled in §5 (existing tenants stay as-is; opt-in re-onboarding only).

### 3.2 Charge flow (new bookings on new-model tenants)
- Create the PaymentIntent / Checkout Session **on the connected account** (`stripeAccount: <connectedAccountId>` option / `Stripe-Account` header), with `application_fee_amount = <platform fee>`. **No** `transfer_data`, **no** `on_behalf_of` (not needed — the charge is natively on the connected account).
- Funds settle on the **connected account** balance; `application_fee_amount` transfers to the **platform**.
- Statement descriptor + receipt = connected account's verified business name (dynamic per tenant, no hardcoding).
- Refunds issued as the connected account (`Stripe-Account` header), debited from the connected balance; `refund_application_fee` decided per policy (§7).

### 3.3 Subscriptions — unchanged
Platform subscription / agent-pro / top-up / domain charges stay on the platform account and keep the "KYORIAOS" descriptor. No change.

---

## 4. Dual-architecture coexistence (the core safety design)

Every booking records the architecture it was created under; the webhook and all payment actions branch on it. **Nothing about existing bookings changes.**

### 4.1 New fields
- **Tenant:** `connectModel: "express_v1" | "direct_v2"` (default `"express_v1"` for all existing tenants). Set `"direct_v2"` only when a tenant has completed onboarding/opt-in into a new-model account.
- **Booking:** `paymentArchitecture: "destination_v1" | "direct_v2"`, stamped at booking-creation time from the tenant's `connectModel`. Immutable for the life of the booking.
- **Tenant (optional, for migrated tenants):** keep `stripeConnectAccountId` (legacy) until all its open balances settle; add `stripeConnectAccountIdV2` for the new account during any transition window, so in-flight legacy bookings still refund/settle against the legacy account.

### 4.2 Branching rules
- **Charge creation:** `paymentArchitecture === "direct_v2"` → direct charge on connected account; else → existing destination-charge path (unchanged code).
- **Webhook:** route by `event.account`:
  - `event.account == null` → platform event → existing destination-charge handler (unchanged) + subscriptions.
  - `event.account == <a tenant's v2 account>` → new direct-charge handler (map account→tenant, read `pi.metadata` for bookingId, verify `application_fee_amount` present and `event.account === tenant.stripeConnectAccountIdV2`).
- **Refunds / balance / invoice / reminder / reconcile:** each reads the booking's `paymentArchitecture` and acts on the correct account.

### 4.3 Guarantee for existing data
- All existing bookings are `destination_v1` (by default/backfill) → they keep using the existing, untouched destination-charge code and the legacy Express account. Deposits, balances, refunds, pending payouts, historical transactions: **unaffected**.
- A tenant that never opts into `direct_v2` continues exactly as today, forever. No forced reconnect.

---

## 5. Existing-tenant handling

- **Default:** existing tenants remain `express_v1`. All their bookings (old and new) keep using destination charges on their legacy account. Zero disruption, no reconnect. (This fully satisfies "do not require reconnect unless technically necessary" — it is never necessary unless the tenant *wants* the new liability model.)
- **Opt-in migration (only if a tenant wants to become merchant of record):** because account type is immutable, this requires onboarding a **new** `direct_v2` account for that tenant (new KYC). During the window: legacy account stays attached for in-flight `destination_v1` bookings (refunds/payouts complete there); new bookings use the new account. Once the legacy account has no open balances/payouts, it can be detached. This is surfaced as an explicit tenant choice, never automatic.
- **New tenants (after launch):** onboard straight into `direct_v2`. Cleanest path; most value.

---

## 6. Code touch-points (to be implemented ONLY after approval)

| Area | File(s) | Change |
|---|---|---|
| Account creation | [lib/stripe.js](../lib/stripe.js) `createConnectAccount` | Add new-model account creation (controller props) behind a flag; keep legacy path for existing accounts. |
| Charge creation | [lib/stripe.js](../lib/stripe.js) | New `createDirectChargePaymentIntent` / direct-charge Checkout Session builder using `stripeAccount` + `application_fee_amount`, no `transfer_data`. |
| Routing verification | [lib/connect.js](../lib/connect.js) `verifyPiRouting` | Add a direct-charge verifier (charge on expected connected account, fee present); keep destination verifier for v1. |
| Booking creation | [app/api/[slug]/bookings/create/route.js](../app/api/[slug]/bookings/create/route.js) | Stamp `paymentArchitecture`; branch charge path. |
| Deposit / balance / invoice / reminder links | `app/api/dashboard/bookings/[id]/{send-deposit,send-invoice,send-reminder}/route.js`, `app/api/[slug]/payment/create-balance-intent/route.js`, `app/api/payment/create-balance-intent/route.js` | Branch by `paymentArchitecture`. |
| Webhook | [app/api/stripe/webhook/route.js](../app/api/stripe/webhook/route.js) | Register endpoint for **Connect** events; route by `event.account`; new direct-charge finalizer; subscriptions + v1 unchanged. |
| Refunds / reconciliation | `app/api/superadmin/reconcile-payments/route.js`, refund flows, [lib/paymentActivity.js](../lib/paymentActivity.js) | Branch by architecture; direct-charge refunds via `Stripe-Account`. |
| Payment verification fallbacks | `app/api/bookings/verify-payment/route.js`, `app/api/payment/verify-session/route.js` | Branch by architecture. |
| Tests | [tests/connect.test.js](../tests/connect.test.js), new tests | Cover both architectures. |

Subscriptions (`app/api/billing/*`, domain) are **out of scope** — they stay on the platform.

---

## 7. Open decisions for the owner

1. **Dashboard type for new accounts:** `express`-style (keep today's light UX) vs `full`/Standard (tenant gets full Stripe dashboard). Recommend `express`-style to preserve UX.
2. **Who pays Stripe processing fees:** connected account (`controller.fees.payer = "account"`) vs platform pays and recovers via a larger application fee. Recommend connected pays (simplest; aligns liability with the merchant of record).
3. **Application-fee refunds:** on a customer refund, does KyoriaOS refund its platform fee too (`refund_application_fee`)? Recommend no by default (fee earned at time of service), but confirm.
4. **Negative-balance backstop:** confirm `debit_negative_balances` behavior and whether KyoriaOS wants any residual backstop. With loss liability on the connected account, platform exposure is minimized by design.
5. **Existing-tenant migration offer:** do we build the opt-in re-onboarding UI now, or launch new-model for new tenants first and add opt-in later? Recommend new tenants first.

---

## 8. Rollout & testing (gated, reversible)

1. Build behind a feature flag + per-tenant `connectModel`; default everyone to `express_v1` (no behavior change).
2. **Test mode first:** create a `direct_v2` test connected account; run a full booking → deposit → balance → refund → payout cycle; verify: tenant descriptor on statement, dispute routed to connected account, refund debits connected balance, `application_fee_amount` lands on platform, webhook routes by `event.account`.
3. Preview deploy; owner verifies on a sandbox tenant.
4. Enable `direct_v2` for **new** tenants only.
5. (Later, optional) ship existing-tenant opt-in re-onboarding.
6. **Never** retroactively change existing `destination_v1` bookings.

---

## 9. Explicit non-goals / safety

- No change to live payment infrastructure until owner approval.
- No change to existing bookings, deposits, balances, refunds, payouts, historical transactions.
- No forced tenant reconnect (only opt-in, only when a tenant wants merchant-of-record status).
- No change to KyoriaOS subscription billing.
- `on_behalf_of` is explicitly rejected as a solution (it does not transfer liability).
