import crypto from "crypto";
import { adminDb } from "@/lib/firebase-admin";
import {
  requireAdmin,
  isOwnerEmail,
  ADMINS_COLLECTION,
  INVITES_COLLECTION,
} from "@/lib/superadmin";
import {
  CAPS,
  ROLE_LABELS,
  isAssignableRole,
  sanitizeOverrides,
  effectiveCaps,
} from "@/lib/adminRoles";
import { logAdminAction } from "@/lib/auditLog";
import { Resend } from "resend";

export const dynamic = "force-dynamic";

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const INVITE_TTL_DAYS = 14;

// GET /api/superadmin/admins
// Roster of managed administrators + pending invites. Owner-only
// (admins.manage is a reserved capability — Owner only).
export async function GET(req) {
  const gate = await requireAdmin(req, CAPS.ADMINS_MANAGE);
  if (!gate.ok) return gate.response;

  try {
    const [adminsSnap, invitesSnap] = await Promise.all([
      adminDb.collection(ADMINS_COLLECTION).limit(500).get(),
      adminDb.collection(INVITES_COLLECTION).where("status", "==", "pending").limit(500).get(),
    ]);

    const admins = adminsSnap.docs.map((d) => {
      const a = d.data() || {};
      return {
        uid:          d.id,
        email:        a.email || null,
        displayName:  a.displayName || null,
        role:         a.role || null,
        roleLabel:    ROLE_LABELS[a.role] || a.role || null,
        status:       a.status || "active",
        customPermissions: a.customPermissions || {},
        caps:         [...effectiveCaps(a.role, a.customPermissions || {})],
        invitedByEmail: a.invitedByEmail || null,
        acceptedAt:   a.acceptedAt || null,
        lastActiveAt: a.lastActiveAt || null,
        isOwner:      isOwnerEmail(a.email),
      };
    });

    const now = Date.now();
    const invites = invitesSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() || {}) }))
      .filter((i) => !i.expiresAt || new Date(i.expiresAt).getTime() > now)
      .map((i) => ({
        id:        i.id,
        email:     i.email || null,
        role:      i.role || null,
        roleLabel: ROLE_LABELS[i.role] || i.role || null,
        customPermissions: i.customPermissions || {},
        createdByEmail: i.createdByEmail || null,
        createdAt: i.createdAt || null,
        expiresAt: i.expiresAt || null,
      }));

    return Response.json({ admins, invites });
  } catch (err) {
    console.error("[superadmin/admins GET] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}

// POST /api/superadmin/admins  — invite an administrator.
// Body: { email, role, customPermissions?: { "<cap>": true|false } }
export async function POST(req) {
  const gate = await requireAdmin(req, CAPS.ADMINS_MANAGE);
  if (!gate.ok) return gate.response;

  try {
    const body = await req.json().catch(() => ({}));
    const email = String(body.email || "").trim().toLowerCase();
    const role = String(body.role || "");

    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return Response.json({ error: "A valid email is required." }, { status: 400 });
    }
    if (!isAssignableRole(role)) {
      return Response.json({ error: "Invalid role. Owner cannot be assigned." }, { status: 400 });
    }
    if (isOwnerEmail(email)) {
      return Response.json({ error: "That email is already the Platform Owner." }, { status: 409 });
    }

    // Reject if an active managed admin already exists for this email.
    const existing = await adminDb.collection(ADMINS_COLLECTION).where("email", "==", email).limit(1).get();
    if (!existing.empty && (existing.docs[0].data().status || "active") === "active") {
      return Response.json({ error: "An administrator with that email already exists." }, { status: 409 });
    }

    const customPermissions = sanitizeOverrides(body.customPermissions);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86400_000).toISOString();
    // Token is only a routing hint for the email link; authority is identity-bound
    // (Firebase-verified email match), so we store a hash, never the raw token.
    const token = crypto.randomBytes(24).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

    const inviteRef = await adminDb.collection(INVITES_COLLECTION).add({
      email,
      role,
      customPermissions,
      tokenHash,
      status:        "pending",
      expiresAt,
      createdByUid:  gate.admin.uid || null,
      createdByEmail: gate.admin.email || null,
      createdAt:     nowIso,
    });

    await logAdminAction({
      action: "admin.invite",
      actor: gate.admin,
      target: { email, role, inviteId: inviteRef.id },
      details: { customPermissions },
      req,
    });

    // Best-effort invite email. The link only routes the recipient to sign in;
    // access is granted on first authenticated hit whose email matches (see
    // materializeInvite in lib/superadmin.js). Uses the VERIFIED Resend sender.
    let emailSent = false, emailError = null;
    if (resend) {
      try {
        const fromEmail = process.env.RESEND_FROM_EMAIL || "no-reply@mail.kyoriaos.com";
        const base = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "";
        const link = `${base.replace(/\/$/, "")}/superadmin`;
        await resend.emails.send({
          from: `KyoriaOS <${fromEmail}>`,
          to: email,
          subject: "You've been invited to the KyoriaOS admin console",
          html:
            `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto">
              <h2 style="color:#0F172A">KyoriaOS administrator invitation</h2>
              <p style="color:#555">You've been granted the <strong>${ROLE_LABELS[role] || role}</strong> role on the KyoriaOS platform admin console.</p>
              <p style="color:#555">Sign in with <strong>${email}</strong> to activate your access. You'll be asked to complete a one-time email verification step each session.</p>
              ${link ? `<p style="margin:24px 0"><a href="${link}" style="background:#3486cf;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">Open the admin console</a></p>` : ""}
              <p style="color:#999;font-size:12px">This invitation expires in ${INVITE_TTL_DAYS} days. If you weren't expecting it, you can ignore this email.</p>
            </div>`,
        });
        emailSent = true;
      } catch (e) {
        emailError = e?.message || "email send failed";
        console.error("[superadmin/admins invite] email failed:", emailError);
      }
    } else {
      emailError = "Email is not configured on the server.";
    }

    return Response.json({ ok: true, inviteId: inviteRef.id, emailSent, emailError });
  } catch (err) {
    console.error("[superadmin/admins POST] Error:", err);
    return Response.json({ error: err.message }, { status: 500 });
  }
}
