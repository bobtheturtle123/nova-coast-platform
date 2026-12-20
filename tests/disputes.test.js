import { describe, it, expect } from "vitest";
import {
  DISPUTE_EVENT_TYPES,
  isDisputeEventType,
  disputeStatusRank,
  isTerminalDisputeStatus,
  normalizeDisputeRecord,
  shouldApplyDisputeUpdate,
  disputeNotificationPlan,
} from "@/lib/disputes";

const mkDispute = (over = {}) => ({
  id: "dp_1",
  charge: "ch_1",
  payment_intent: "pi_1",
  status: "needs_response",
  reason: "fraudulent",
  amount: 25000,
  currency: "usd",
  created: 1_700_000_000,
  evidence_details: { due_by: 1_700_500_000, has_evidence: false, submission_count: 0 },
  is_charge_refundable: true,
  livemode: false,
  ...over,
});

describe("dispute event typing", () => {
  it("recognizes exactly the five dispute events", () => {
    expect(DISPUTE_EVENT_TYPES).toHaveLength(5);
    for (const t of DISPUTE_EVENT_TYPES) expect(isDisputeEventType(t)).toBe(true);
    expect(isDisputeEventType("charge.refunded")).toBe(false);
    expect(isDisputeEventType("")).toBe(false);
    expect(isDisputeEventType(null)).toBe(false);
  });
});

describe("status rank + terminality", () => {
  it("ranks advancing states monotonically and flags terminal states", () => {
    expect(disputeStatusRank("warning_needs_response")).toBeLessThan(disputeStatusRank("needs_response"));
    expect(disputeStatusRank("needs_response")).toBeLessThan(disputeStatusRank("under_review"));
    expect(disputeStatusRank("unknown_status")).toBe(0);
    expect(isTerminalDisputeStatus("won")).toBe(true);
    expect(isTerminalDisputeStatus("lost")).toBe(true);
    expect(isTerminalDisputeStatus("warning_closed")).toBe(true);
    expect(isTerminalDisputeStatus("charge_refunded")).toBe(true);
    expect(isTerminalDisputeStatus("needs_response")).toBe(false);
  });
});

describe("normalizeDisputeRecord", () => {
  it("captures cents, reason, deadline and architecture for a DIRECT dispute", () => {
    const rec = normalizeDisputeRecord({
      dispute: mkDispute(),
      eventType: "charge.dispute.created",
      eventAccount: "acct_123",
      eventCreated: 1_700_000_050,
      bookingId: "bk_1",
      tenantId: "tn_1",
      architecture: "direct",
    });
    expect(rec.disputeId).toBe("dp_1");
    expect(rec.amountCents).toBe(25000);
    expect(rec.reason).toBe("fraudulent");
    expect(rec.chargeId).toBe("ch_1");
    expect(rec.paymentIntentId).toBe("pi_1");
    expect(rec.stripeAccountId).toBe("acct_123");
    expect(rec.architecture).toBe("direct");
    expect(rec.evidenceDueBy).toBe(new Date(1_700_500_000 * 1000).toISOString());
    expect(rec.statusRank).toBe(disputeStatusRank("needs_response"));
  });

  it("treats a null event account as a LEGACY platform dispute", () => {
    const rec = normalizeDisputeRecord({
      dispute: mkDispute(),
      eventType: "charge.dispute.created",
      eventAccount: null,
      architecture: "legacy",
    });
    expect(rec.stripeAccountId).toBeNull();
    expect(rec.architecture).toBe("legacy");
  });

  it("is Firestore-safe (no undefined values)", () => {
    const rec = normalizeDisputeRecord({ dispute: { id: "dp_x" }, eventType: "charge.dispute.updated" });
    for (const v of Object.values(rec)) expect(v).not.toBeUndefined();
  });
});

describe("shouldApplyDisputeUpdate — out-of-order + duplicate safety", () => {
  const base = normalizeDisputeRecord({ dispute: mkDispute({ status: "needs_response" }), eventType: "charge.dispute.created", eventCreated: 100 });

  it("always applies the first time", () => {
    expect(shouldApplyDisputeUpdate(null, base)).toBe(true);
  });

  it("applies a higher-rank (more advanced) status", () => {
    const advanced = normalizeDisputeRecord({ dispute: mkDispute({ status: "under_review" }), eventType: "charge.dispute.updated", eventCreated: 200 });
    expect(shouldApplyDisputeUpdate(base, advanced)).toBe(true);
  });

  it("never regresses from a terminal status to a non-terminal one", () => {
    const won = normalizeDisputeRecord({ dispute: mkDispute({ status: "won" }), eventType: "charge.dispute.closed", eventCreated: 300 });
    const lateNeedsResponse = normalizeDisputeRecord({ dispute: mkDispute({ status: "needs_response" }), eventType: "charge.dispute.updated", eventCreated: 400 });
    expect(shouldApplyDisputeUpdate(won, lateNeedsResponse)).toBe(false);
  });

  it("ignores a stale duplicate (older event, same/lower rank)", () => {
    const newer = normalizeDisputeRecord({ dispute: mkDispute({ status: "under_review" }), eventType: "charge.dispute.updated", eventCreated: 500 });
    const olderDup = normalizeDisputeRecord({ dispute: mkDispute({ status: "under_review" }), eventType: "charge.dispute.updated", eventCreated: 200 });
    expect(shouldApplyDisputeUpdate(newer, olderDup)).toBe(false);
  });
});

describe("disputeNotificationPlan — dedup + routing", () => {
  it("notifies tenant + admin on created, with a stable key", () => {
    const p = disputeNotificationPlan({ eventType: "charge.dispute.created", nextStatus: "needs_response", disputeId: "dp_1" });
    expect(p.notifyTenant).toBe(true);
    expect(p.notifyAdmin).toBe(true);
    expect(p.notifyKey).toBe("dispute_dp_1_opened");
  });

  it("notifies both on funds withdrawn / reinstated", () => {
    expect(disputeNotificationPlan({ eventType: "charge.dispute.funds_withdrawn", disputeId: "d" }).notifyTenant).toBe(true);
    expect(disputeNotificationPlan({ eventType: "charge.dispute.funds_reinstated", disputeId: "d" }).notifyTenant).toBe(true);
  });

  it("notifies tenant on closed won/lost but is admin-only for warning_closed", () => {
    expect(disputeNotificationPlan({ eventType: "charge.dispute.closed", nextStatus: "won", disputeId: "d" }).notifyTenant).toBe(true);
    expect(disputeNotificationPlan({ eventType: "charge.dispute.closed", nextStatus: "lost", disputeId: "d" }).notifyTenant).toBe(true);
    const warn = disputeNotificationPlan({ eventType: "charge.dispute.closed", nextStatus: "warning_closed", disputeId: "d" });
    expect(warn.notifyTenant).toBe(false);
    expect(warn.notifyAdmin).toBe(true);
  });

  it("stays silent on a no-op 'updated' with no meaningful status change", () => {
    const p = disputeNotificationPlan({ eventType: "charge.dispute.updated", prevStatus: "under_review", nextStatus: "under_review", disputeId: "d" });
    expect(p.notifyTenant).toBe(false);
    expect(p.notifyAdmin).toBe(false);
    expect(p.notifyKey).toBeNull();
  });

  it("gives different keys for different transitions so each notifies once", () => {
    const opened = disputeNotificationPlan({ eventType: "charge.dispute.created", disputeId: "d" }).notifyKey;
    const lost = disputeNotificationPlan({ eventType: "charge.dispute.closed", nextStatus: "lost", disputeId: "d" }).notifyKey;
    expect(opened).not.toBe(lost);
  });
});
