import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { getTenantById } from "@/lib/tenants";
import { RECEIPT_KINDS } from "@/lib/receiptTemplate";
import { sendReceiptOnce } from "@/lib/receipts";
import { logBookingActivity } from "@/lib/activityLog";

// Authorized admins only (owner/admin) — resending a receipt emails the client.
async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "member", email: decoded.email || null };
  } catch { return null; }
}

// Infer which receipt applies from the booking's current payment state.
function inferKindAndAmount(booking) {
  if (booking.paidInFull || booking.balancePaid) {
    // If the whole order was captured in one charge, treat as a full receipt;
    // otherwise the final charge settled the balance.
    if (booking.balancePaid && !booking.paidInOneCharge) {
      const amount = booking.totalPrice != null && booking.depositAmount != null
        ? Math.max(0, booking.totalPrice - booking.depositAmount)
        : booking.totalPrice;
      return { kind: RECEIPT_KINDS.BALANCE, amountDollars: amount, idField: booking.stripeBalanceIntentId };
    }
    return { kind: RECEIPT_KINDS.FULL, amountDollars: booking.totalPrice, idField: booking.stripeDepositIntentId || booking.stripeBalanceIntentId };
  }
  if (booking.depositPaid) {
    return { kind: RECEIPT_KINDS.DEPOSIT, amountDollars: booking.depositAmount, idField: booking.stripeDepositIntentId };
  }
  return null;
}

// POST /api/dashboard/bookings/[id]/resend-receipt
// Re-sends the branded payment receipt for an already-paid booking. Bypasses the
// dedup claim (authorized resend) but preserves the deterministic receipt number.
export async function POST(req, { params }) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (ctx.role !== "owner" && ctx.role !== "admin") {
    return Response.json({ error: "Only an owner or admin can resend receipts." }, { status: 403 });
  }

  const bookingDoc = await adminDb
    .collection("tenants").doc(ctx.tenantId)
    .collection("bookings").doc(params.id)
    .get();
  if (!bookingDoc.exists) return Response.json({ error: "Booking not found" }, { status: 404 });
  const booking = { ...bookingDoc.data(), id: params.id };

  const inferred = inferKindAndAmount(booking);
  if (!inferred) {
    return Response.json({ error: "No completed payment on this booking to receipt." }, { status: 400 });
  }
  const amountPaidCents = Math.round((Number(inferred.amountDollars) || 0) * 100);
  if (amountPaidCents <= 0) {
    return Response.json({ error: "Payment amount unavailable for this booking." }, { status: 400 });
  }

  const tenant = await getTenantById(ctx.tenantId);
  if (!tenant) return Response.json({ error: "Tenant not found" }, { status: 404 });

  const chargeOrPiId = inferred.idField || params.id;
  const result = await sendReceiptOnce({
    tenantId: ctx.tenantId,
    tenant,
    booking,
    kind: inferred.kind,
    amountPaidCents,
    dedupKey: `receipt_${inferred.kind}_${chargeOrPiId}`,
    chargeOrPiId,
    resend: true, // authorized admin resend — bypasses the one-time dedup claim
  });

  if (!result.sent) {
    return Response.json({ error: `Could not resend receipt (${result.skipped || "unknown"}).` }, { status: 400 });
  }

  await logBookingActivity(ctx.tenantId, params.id, {
    type:      "receipt_resent",
    title:     `Receipt re-sent to client (${inferred.kind})`,
    channel:   "email",
    recipient: booking.clientEmail || null,
    message:   `Payment receipt (${inferred.kind}) re-sent by ${ctx.email || "admin"}.`,
  }).catch(() => {});

  return Response.json({ ok: true });
}
