import { adminDb } from "@/lib/firebase-admin";
import StaffInviteClient from "./StaffInviteClient";

export default async function StaffInvitePage({ params }) {
  const { token } = params;

  let invite   = null;
  let tenantId = null;
  let tenant   = {};

  try {
    // Targeted lookup via the token→tenant index (same path the accept route
    // uses) instead of an unbounded collectionGroup scan of every tenant's
    // invites. 2 reads regardless of platform size.
    const tokenDoc = await adminDb.collection("staffInviteTokens").doc(token).get();
    if (tokenDoc.exists) {
      tenantId = tokenDoc.data()?.tenantId || null;
      if (tenantId) {
        const inviteDoc = await adminDb
          .collection("tenants").doc(tenantId)
          .collection("staffInvites").doc(token).get();
        if (inviteDoc.exists) {
          invite = { id: inviteDoc.id, ...inviteDoc.data() };
        } else {
          tenantId = null;
        }
      }
    }
  } catch { /* Firestore error */ }

  if (!invite || !tenantId) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-8 max-w-md w-full text-center">
          <p className="text-4xl mb-4">🔗</p>
          <h1 className="text-xl font-bold text-[#0F172A] mb-2">Invite not found</h1>
          <p className="text-gray-500 text-sm">This invite link may have expired or already been used.</p>
        </div>
      </div>
    );
  }

  if (invite.accepted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-8 max-w-md w-full text-center">
          <p className="text-4xl mb-4">✅</p>
          <h1 className="text-xl font-bold text-[#0F172A] mb-2">Already accepted</h1>
          <p className="text-gray-500 text-sm">This invite has already been used. You can log in at your dashboard.</p>
        </div>
      </div>
    );
  }

  const expiresAt = invite.expiresAt?.toDate?.() || new Date(invite.expiresAt);
  if (expiresAt < new Date()) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-6">
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-8 max-w-md w-full text-center">
          <p className="text-4xl mb-4">⏰</p>
          <h1 className="text-xl font-bold text-[#0F172A] mb-2">Invite expired</h1>
          <p className="text-gray-500 text-sm">Ask your admin to send a new invite.</p>
        </div>
      </div>
    );
  }

  const tenantDoc = await adminDb.collection("tenants").doc(tenantId).get();
  tenant = tenantDoc.exists ? tenantDoc.data() : {};

  return (
    <StaffInviteClient
      token={token}
      tenantId={tenantId}
      companyName={tenant.businessName || "Your Company"}
      inviteEmail={invite.email}
      role={invite.role || "manager"}
    />
  );
}
