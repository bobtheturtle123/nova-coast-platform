// ─────────────────────────────────────────────────────────────────────────────
// STRIPE DISPUTE (CHARGEBACK) HANDLING  (pure logic — unit-tested directly)
// ─────────────────────────────────────────────────────────────────────────────
//
// Applies to BOTH architectures:
//   • LEGACY destination charges → dispute lives on the PLATFORM account
//     (event.account is null). KyoriaOS is the merchant of record, so the
//     platform balance is debited and the platform must respond.
//   • DIRECT charges → dispute lives on the TENANT's connected account
//     (event.account = acct_…). The tenant is merchant of record and responds
//     from their own full Stripe Dashboard; the platform only records + alerts.
//
// This module NEVER accepts a dispute, submits evidence, or moves money. It
// normalizes the event into a Firestore-safe record and decides, idempotently,
// whether a given event should update the stored dispute (out-of-order safe) and
// who should be notified (duplicate-notification safe). All I/O is done by the
// webhook; everything here is pure.

export const DISPUTE_EVENT_TYPES = Object.freeze([
  "charge.dispute.created",
  "charge.dispute.updated",
  "charge.dispute.closed",
  "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated",
]);

export function isDisputeEventType(type) {
  return DISPUTE_EVENT_TYPES.includes(String(type || ""));
}

// Monotonic rank so a later-but-out-of-order event can't regress a dispute that
// already reached a more-advanced/terminal state. Higher = more advanced.
const STATUS_RANK = {
  warning_needs_response: 10,
  warning_under_review:   20,
  needs_response:         30,
  under_review:           40,
  warning_closed:         90,  // terminal (inquiry closed)
  charge_refunded:        95,  // terminal (merchant refunded instead of contesting)
  won:                    100, // terminal
  lost:                   100, // terminal
};

export function disputeStatusRank(status) {
  return STATUS_RANK[String(status || "")] ?? 0;
}

export function isTerminalDisputeStatus(status) {
  return disputeStatusRank(status) >= 90;
}

// Milliseconds for a Stripe timestamp (seconds) or a Date/number; null-safe.
function toMillis(v) {
  if (v == null) return 0;
  if (typeof v === "number") return v < 1e12 ? v * 1000 : v; // seconds vs ms
  if (v instanceof Date) return v.getTime();
  const n = Number(v);
  return Number.isFinite(n) ? (n < 1e12 ? n * 1000 : n) : 0;
}

/**
 * Build a Firestore-safe dispute record from a dispute object + its event and
 * the resolved booking/tenant/account context. Amounts are in CENTS.
 */
export function normalizeDisputeRecord({ dispute, eventType, eventAccount = null, eventCreated = null, booking = null, tenantId = null, bookingId = null, architecture = "legacy" } = {}) {
  const d = dispute || {};
  const evidence = d.evidence_details || {};
  return {
    disputeId:        d.id || null,
    chargeId:         typeof d.charge === "string" ? d.charge : (d.charge?.id || null),
    paymentIntentId:  typeof d.payment_intent === "string" ? d.payment_intent : (d.payment_intent?.id || null),
    status:           d.status || "needs_response",
    reason:           d.reason || null,
    amountCents:      Math.round(Number(d.amount) || 0),
    currency:         d.currency || "usd",
    // Seconds-since-epoch (Stripe) → ISO string for a human deadline.
    evidenceDueByMs:  evidence.due_by ? toMillis(evidence.due_by) : null,
    evidenceDueBy:    evidence.due_by ? new Date(toMillis(evidence.due_by)).toISOString() : null,
    hasEvidence:      evidence.has_evidence === true,
    submissionCount:  Number(evidence.submission_count) || 0,
    isChargeRefundable: d.is_charge_refundable === true,
    bookingId:        bookingId || booking?.id || null,
    tenantId:         tenantId || null,
    // acct_… the dispute lives on (DIRECT). Null = platform (LEGACY).
    stripeAccountId:  eventAccount || null,
    architecture:     architecture === "direct" ? "direct" : "legacy",
    livemode:         d.livemode === true,
    lastEventType:    eventType || null,
    lastEventAtMs:    toMillis(eventCreated) || Date.now(),
    disputeCreatedMs: toMillis(d.created),
    statusRank:       disputeStatusRank(d.status),
  };
}

/**
 * Out-of-order / duplicate protection. Given the currently-stored record (or
 * null) and an incoming normalized record, decide whether to apply the update.
 *   • Always apply the first time we see the dispute.
 *   • Never regress FROM a terminal status TO a non-terminal one.
 *   • Otherwise apply when the incoming event is newer (by event time) or has a
 *     higher status rank. Equal/older + same-or-lower rank → ignore (duplicate
 *     or stale re-delivery).
 */
export function shouldApplyDisputeUpdate(existing, incoming) {
  if (!existing) return true;
  if (!incoming) return false;
  if (isTerminalDisputeStatus(existing.status) && !isTerminalDisputeStatus(incoming.status)) {
    return false; // stale pre-terminal event arriving after closure
  }
  if (incoming.statusRank > existing.statusRank) return true;
  if (incoming.lastEventAtMs > existing.lastEventAtMs) return true;
  return false;
}

/**
 * Decide who to notify for a transition, and produce a stable notification key
 * so a retry / duplicate delivery of the same meaningful event never re-notifies.
 * Returns { notifyTenant, notifyAdmin, severity, kind, notifyKey, summary }.
 *
 * We deliberately notify on a small set of MEANINGFUL transitions only:
 *   • opened (created)          → tenant + admin (action may be required)
 *   • funds_withdrawn           → tenant + admin (money held)
 *   • funds_reinstated          → tenant + admin (money returned)
 *   • closed won / lost         → tenant + admin (outcome)
 * Plain "updated" with no status/stage change → no notification.
 */
export function disputeNotificationPlan({ eventType, prevStatus = null, nextStatus, disputeId }) {
  const base = { notifyTenant: false, notifyAdmin: false, severity: "info", kind: null, notifyKey: null, summary: "" };
  const key = (suffix) => `dispute_${disputeId}_${suffix}`;

  switch (eventType) {
    case "charge.dispute.created":
      return { notifyTenant: true, notifyAdmin: true, severity: "warning", kind: "opened",
        notifyKey: key("opened"), summary: "A payment was disputed (chargeback opened)." };

    case "charge.dispute.funds_withdrawn":
      return { notifyTenant: true, notifyAdmin: true, severity: "warning", kind: "funds_withdrawn",
        notifyKey: key("funds_withdrawn"), summary: "Disputed funds were withdrawn pending resolution." };

    case "charge.dispute.funds_reinstated":
      return { notifyTenant: true, notifyAdmin: true, severity: "info", kind: "funds_reinstated",
        notifyKey: key("funds_reinstated"), summary: "Previously-withdrawn disputed funds were reinstated." };

    case "charge.dispute.closed": {
      const won = nextStatus === "won";
      const lost = nextStatus === "lost";
      if (!won && !lost) {
        // closed as warning_closed / charge_refunded — low-noise, admin only.
        return { notifyTenant: false, notifyAdmin: true, severity: "info", kind: "closed_other",
          notifyKey: key(`closed_${nextStatus || "other"}`), summary: `Dispute closed (${nextStatus || "resolved"}).` };
      }
      return { notifyTenant: true, notifyAdmin: true, severity: won ? "info" : "warning",
        kind: won ? "closed_won" : "closed_lost", notifyKey: key(`closed_${nextStatus}`),
        summary: won ? "Dispute resolved in your favor (won)." : "Dispute was lost — the charge was reversed." };
    }

    case "charge.dispute.updated":
    default: {
      // Only notify if the status genuinely advanced to a response/review stage
      // we haven't announced; otherwise stay silent (prevents update-spam).
      if (nextStatus && nextStatus !== prevStatus && (nextStatus === "needs_response" || nextStatus === "under_review")) {
        return { notifyTenant: false, notifyAdmin: true, severity: "info", kind: "status_changed",
          notifyKey: key(`status_${nextStatus}`), summary: `Dispute status changed to ${nextStatus}.` };
      }
      return base;
    }
  }
}
