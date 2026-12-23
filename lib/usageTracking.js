import { adminDb } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

function monthKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// Increment a monthly platform-wide usage counter in Firestore.
// Fire-and-forget — never blocks the request path, never throws.
export function trackPlatformUsage(field, value = 1) {
  const now = new Date();
  adminDb.collection("_platformStats").doc(monthKey(now))
    .set({ [field]: FieldValue.increment(value), updatedAt: now }, { merge: true })
    .catch(() => {});
}

// Increment a monthly PER-TENANT usage counter at
// tenants/{tenantId}/_usageStats/{YYYY-MM}. Fire-and-forget; no-op without a
// tenantId. Lets the superadmin reports attribute emails/SMS/AI/uploads/storage
// to the tenant that generated them. Never throws, never blocks.
export function trackTenantUsage(tenantId, field, value = 1) {
  if (!tenantId) return;
  const now = new Date();
  adminDb.collection("tenants").doc(String(tenantId))
    .collection("_usageStats").doc(monthKey(now))
    .set({ [field]: FieldValue.increment(value), updatedAt: now }, { merge: true })
    .catch(() => {});
}

// Record a notification attempt and its outcome, platform-wide and (when known)
// per-tenant. `channel` is "email" or "sms"; `status` is "attempted", "sent" or
// "failed". Call once with "attempted" before the send and once with the
// outcome, so the reports can tell genuine-zero from never-tracked and show
// delivery success rates. Fire-and-forget.
export function trackNotification(channel, status, tenantId = null) {
  const field = `${channel}s${status[0].toUpperCase()}${status.slice(1)}`; // emailsSent, smsFailed, …
  trackPlatformUsage(field);
  if (tenantId) trackTenantUsage(tenantId, field);
}
