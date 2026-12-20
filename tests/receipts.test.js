import { describe, it, expect, beforeEach, vi } from "vitest";

// ── In-memory Firestore double ──────────────────────────────────────────────
// A tiny store keyed by the receiptLog doc path so we can exercise the dedup
// claim/rollback logic in sendReceiptOnce without a real database.
const store = new Map();
let failNextSend = false;
let sendCalls = [];

function makeDocRef(path) {
  return {
    _path: path,
    async set(data, opts) {
      const prev = opts?.merge ? store.get(path) || {} : {};
      store.set(path, { ...prev, ...data });
    },
    async delete() { store.delete(path); },
  };
}

vi.mock("@/lib/firebase-admin", () => {
  const adminDb = {
    collection(c) {
      return {
        doc(d) {
          return {
            collection(c2) {
              return { doc: (d2) => makeDocRef(`${c}/${d}/${c2}/${d2}`) };
            },
          };
        },
      };
    },
    async runTransaction(fn) {
      const tx = {
        async get(ref) {
          const data = store.get(ref._path);
          return { exists: data !== undefined, data: () => data };
        },
        set(ref, data) { store.set(ref._path, data); },
      };
      return fn(tx);
    },
  };
  return { adminDb };
});

vi.mock("@/lib/tenants", () => ({
  getTenantById: vi.fn(async () => ({ id: "t1", businessName: "Acme Media", email: "owner@acme.test" })),
}));

vi.mock("@/lib/email", () => ({
  sendPaymentReceipt: vi.fn(async (args) => {
    sendCalls.push(args);
    if (failNextSend) { failNextSend = false; throw new Error("resend transport down"); }
    return { id: "email_1" };
  }),
}));

import {
  receiptNumberFor,
  buildReceiptFromBooking,
  receiptKindForType,
  sendReceiptOnce,
} from "@/lib/receipts";
import { RECEIPT_KINDS } from "@/lib/receiptTemplate";
import { sendPaymentReceipt } from "@/lib/email";

beforeEach(() => {
  store.clear();
  failNextSend = false;
  sendCalls = [];
  sendPaymentReceipt.mockClear();
});

describe("receiptNumberFor", () => {
  it("is deterministic for the same inputs", () => {
    expect(receiptNumberFor("booking-1303", "ch_8771abcd")).toBe(receiptNumberFor("booking-1303", "ch_8771abcd"));
  });
  it("derives XXXX-YYYY from trailing alphanumerics, uppercased", () => {
    expect(receiptNumberFor("booking-1303", "ch_8771")).toBe("1303-8771");
  });
  it("falls back to 0000 for empty parts", () => {
    expect(receiptNumberFor("", "")).toBe("0000-0000");
  });
});

describe("receiptKindForType", () => {
  it("maps known types", () => {
    expect(receiptKindForType("deposit")).toBe(RECEIPT_KINDS.DEPOSIT);
    expect(receiptKindForType("balance")).toBe(RECEIPT_KINDS.BALANCE);
    expect(receiptKindForType("full")).toBe(RECEIPT_KINDS.FULL);
    expect(receiptKindForType("refund")).toBe(RECEIPT_KINDS.REFUND);
  });
  it("defaults unknown types to FULL", () => {
    expect(receiptKindForType("mystery")).toBe(RECEIPT_KINDS.FULL);
  });
});

describe("buildReceiptFromBooking reconciliation", () => {
  it("subtotal − discount === order total", () => {
    const r = buildReceiptFromBooking({
      booking: { totalPrice: 1000, promoDiscount: 250, clientEmail: "c@x.test" },
      kind: RECEIPT_KINDS.FULL,
      amountPaidCents: 100000,
    });
    expect(r.subtotalCents - r.discountCents).toBe(r.orderTotalCents);
    expect(r.orderTotalCents).toBe(100000);
    expect(r.discountCents).toBe(25000);
    expect(r.feeCents).toBe(0); // fee excluded so customer amounts reconcile
  });

  it("deposit leaves an outstanding balance; full/balance settle to zero", () => {
    const dep = buildReceiptFromBooking({
      booking: { totalPrice: 1000, remainingBalance: 600, clientEmail: "c@x.test" },
      kind: RECEIPT_KINDS.DEPOSIT,
      amountPaidCents: 40000,
    });
    expect(dep.outstandingCents).toBe(60000);

    const full = buildReceiptFromBooking({
      booking: { totalPrice: 1000, remainingBalance: 600, clientEmail: "c@x.test" },
      kind: RECEIPT_KINDS.FULL,
      amountPaidCents: 100000,
    });
    expect(full.outstandingCents).toBe(0);
  });

  it("includes line-item labels from booking names", () => {
    const r = buildReceiptFromBooking({
      booking: { totalPrice: 500, packageName: "Prime", serviceNames: ["Photos"], addonNames: ["Drone"], clientEmail: "c@x.test" },
      kind: RECEIPT_KINDS.FULL,
      amountPaidCents: 50000,
    });
    const labels = r.lineItems.map((l) => l.label);
    expect(labels).toEqual(["Prime", "Photos", "Drone"]);
  });
});

describe("sendReceiptOnce dedup", () => {
  const booking = { id: "bk1", totalPrice: 1000, clientName: "Dana", clientEmail: "dana@x.test" };

  it("sends once, then skips a duplicate with the same dedupKey", async () => {
    const a = await sendReceiptOnce({ tenantId: "t1", booking, kind: RECEIPT_KINDS.FULL, amountPaidCents: 100000, dedupKey: "receipt_full_pi_1", chargeOrPiId: "ch_1" });
    const b = await sendReceiptOnce({ tenantId: "t1", booking, kind: RECEIPT_KINDS.FULL, amountPaidCents: 100000, dedupKey: "receipt_full_pi_1", chargeOrPiId: "ch_1" });
    expect(a.sent).toBe(true);
    expect(b.sent).toBe(false);
    expect(b.skipped).toBe("duplicate");
    expect(sendPaymentReceipt).toHaveBeenCalledTimes(1);
  });

  it("skips when there is no recipient email", async () => {
    const r = await sendReceiptOnce({ tenantId: "t1", booking: { id: "bk2", totalPrice: 100 }, kind: RECEIPT_KINDS.FULL, amountPaidCents: 10000, dedupKey: "receipt_full_pi_2", chargeOrPiId: "ch_2" });
    expect(r.sent).toBe(false);
    expect(r.skipped).toBe("no-recipient");
  });

  it("skips zero/negative amounts", async () => {
    const r = await sendReceiptOnce({ tenantId: "t1", booking, kind: RECEIPT_KINDS.FULL, amountPaidCents: 0, dedupKey: "receipt_full_pi_3", chargeOrPiId: "ch_3" });
    expect(r.sent).toBe(false);
    expect(r.skipped).toBe("zero-amount");
  });

  it("rolls back the claim when the send fails, so a retry can succeed", async () => {
    failNextSend = true;
    const first = await sendReceiptOnce({ tenantId: "t1", booking, kind: RECEIPT_KINDS.FULL, amountPaidCents: 100000, dedupKey: "receipt_full_pi_4", chargeOrPiId: "ch_4" });
    expect(first.sent).toBe(false);
    expect(first.skipped).toBe("send-failed");
    // Retry — the claim was rolled back, so this one should send.
    const retry = await sendReceiptOnce({ tenantId: "t1", booking, kind: RECEIPT_KINDS.FULL, amountPaidCents: 100000, dedupKey: "receipt_full_pi_4", chargeOrPiId: "ch_4" });
    expect(retry.sent).toBe(true);
  });

  it("resend:true bypasses the dedup claim", async () => {
    await sendReceiptOnce({ tenantId: "t1", booking, kind: RECEIPT_KINDS.FULL, amountPaidCents: 100000, dedupKey: "receipt_full_pi_5", chargeOrPiId: "ch_5" });
    const resent = await sendReceiptOnce({ tenantId: "t1", booking, kind: RECEIPT_KINDS.FULL, amountPaidCents: 100000, dedupKey: "receipt_full_pi_5", chargeOrPiId: "ch_5", resend: true });
    expect(resent.sent).toBe(true);
    expect(sendPaymentReceipt).toHaveBeenCalledTimes(2);
  });

  it("rejects bad args", async () => {
    const r = await sendReceiptOnce({ tenantId: "", booking, kind: RECEIPT_KINDS.FULL, amountPaidCents: 100, dedupKey: "x" });
    expect(r.sent).toBe(false);
    expect(r.skipped).toBe("bad-args");
  });
});
