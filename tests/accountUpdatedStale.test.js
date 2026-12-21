import { describe, it, expect } from "vitest";
import {
  assessConnectAccount,
  isStaleAccountEvent,
  shouldAlertAccountRestricted,
} from "@/lib/connect";

// ─────────────────────────────────────────────────────────────────────────────
// Regression tests for the account.updated stale-event bug.
//
// Symptom (production): three `connect_account_restricted` alerts fired right
// after HISTORICAL account.updated events were resent/retried, even though the
// LIVE Stripe accounts had charges_enabled: true, payouts_enabled: true,
// card_payments: active, no requirements due, disabled_reason: null.
//
// Root cause: Stripe freezes event.data.object + event.created when the event is
// first created; a resend replays the OLD (restricted) payload. The old handler
// trusted that payload for eligibility and alerted whenever it looked bad.
//
// Fix: (1) re-fetch the LIVE account and assess THAT; (2) skip stale/out-of-order
// events via event.created vs the last processed timestamp; (3) alert only on a
// genuine ok → not-ok transition. These tests lock those three rules in place.
// They import the SAME helpers the webhook handler calls (lib/connect), so a
// regression in the handler's decision logic fails here.
// ─────────────────────────────────────────────────────────────────────────────

// A fully-enabled account matching BOTH live Nova Coast Media accounts.
const LIVE_ENABLED = {
  id: "acct_LIVEENABLED",
  charges_enabled: true,
  payouts_enabled: true,
  capabilities: { card_payments: "active", transfers: "active" },
  requirements: { currently_due: [], past_due: [], disabled_reason: null },
};

// The frozen payload a resent historical "restricted" event would replay.
const STALE_RESTRICTED = {
  id: "acct_LIVEENABLED",
  charges_enabled: false,
  payouts_enabled: false,
  capabilities: { card_payments: "inactive" },
  requirements: { currently_due: ["individual.verification.document"], disabled_reason: "requirements.past_due" },
};

describe("assessConnectAccount — live status is the source of truth", () => {
  it("returns ok/connected for a fully-enabled live account (no alert condition)", () => {
    const a = assessConnectAccount(LIVE_ENABLED);
    expect(a.ok).toBe(true);
    expect(a.status).toBe("connected");
  });

  it("flags a genuinely restricted account", () => {
    const a = assessConnectAccount(STALE_RESTRICTED);
    expect(a.ok).toBe(false);
    expect(a.status).not.toBe("connected");
  });
});

describe("isStaleAccountEvent — out-of-order / replay guard", () => {
  it("skips a resent event whose created timestamp is not newer than the last processed", () => {
    expect(isStaleAccountEvent(1000, 1000)).toBe(true); // exact replay
    expect(isStaleAccountEvent(900, 1000)).toBe(true);  // out-of-order / older
  });

  it("processes a genuinely newer event", () => {
    expect(isStaleAccountEvent(1001, 1000)).toBe(false);
  });

  it("never drops the first-ever event for an account (no stored timestamp)", () => {
    expect(isStaleAccountEvent(1000, 0)).toBe(false);
    expect(isStaleAccountEvent(1000, undefined)).toBe(false);
    expect(isStaleAccountEvent(1000, null)).toBe(false);
  });

  it("treats a missing event timestamp as not-stale (fall through to live assessment)", () => {
    expect(isStaleAccountEvent(0, 1000)).toBe(false);
    expect(isStaleAccountEvent(undefined, 1000)).toBe(false);
  });
});

describe("shouldAlertAccountRestricted — alert only on genuine ok → not-ok", () => {
  const liveOk = assessConnectAccount(LIVE_ENABLED);
  const liveBad = assessConnectAccount(STALE_RESTRICTED);

  it("does NOT alert when the live account is healthy (the production false-alarm case)", () => {
    // Even if a stale restricted event arrives, the handler re-fetches live and
    // assesses THAT — a healthy account must never alert.
    expect(shouldAlertAccountRestricted(true, liveOk)).toBe(false);
  });

  it("does NOT re-alert for an already-known-bad account (dedup)", () => {
    expect(shouldAlertAccountRestricted(false, liveBad)).toBe(false);
  });

  it("alerts exactly once on a real healthy → restricted transition", () => {
    expect(shouldAlertAccountRestricted(true, liveBad)).toBe(true);
  });

  it("does not alert on a missing assessment", () => {
    expect(shouldAlertAccountRestricted(true, null)).toBe(false);
    expect(shouldAlertAccountRestricted(true, undefined)).toBe(false);
  });
});

describe("end-to-end scenario: resent historical restricted event on a live-enabled account", () => {
  it("skips as stale when the replayed event is not newer; otherwise assesses live and stays silent", () => {
    // Case A: Stripe resends the historical event — same created timestamp.
    const replayedCreated = 1700000000;
    const lastProcessed = 1700000000;
    expect(isStaleAccountEvent(replayedCreated, lastProcessed)).toBe(true);

    // Case B: a brand-new (newer) event arrives; handler re-fetches LIVE account
    // (which is enabled) and must NOT alert despite any stale restricted payload.
    const live = assessConnectAccount(LIVE_ENABLED);
    expect(isStaleAccountEvent(replayedCreated + 1, lastProcessed)).toBe(false);
    expect(shouldAlertAccountRestricted(true, live)).toBe(false);
  });
});
