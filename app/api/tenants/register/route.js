import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { createTenant, toSlug, isSlugTaken } from "@/lib/tenants";
import { sendWelcomeEmail } from "@/lib/email";
import { rateLimit } from "@/lib/rateLimit";
import { generateReferralCode, getTenantByReferralCode, createReferralRecord } from "@/lib/referral";
import { isSuperAdminEmail } from "@/lib/plans";
import { actionRequiresAcceptance, recordActionAcceptance, clientIpFrom } from "@/lib/legal/consentBundle";

export async function POST(req) {
  try {
    // Identify the account from the verified ID token — never trust uid/email
    // supplied in the request body (that let a caller provision for any account).
    const authHeader = req.headers.get("authorization") || "";
    const rawToken   = authHeader.replace("Bearer ", "").trim();
    if (!rawToken) return Response.json({ error: "Unauthorized" }, { status: 401 });

    let decoded;
    try {
      decoded = await adminAuth.verifyIdToken(rawToken);
    } catch {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const uid   = decoded.uid;
    const email = decoded.email;

    const { ownerName = "", businessName, phone = "", accessCode = "", acceptedLegal = false } = await req.json();

    if (!uid || !email || !businessName) {
      return Response.json({ error: "Missing required fields" }, { status: 400 });
    }

    // Legal acceptance gate — enforced ONLY once the registration documents are
    // actually published. While they are drafts (operator undecided) this is a
    // no-op, so preview signup is never blocked. When in force, the client must
    // affirmatively tick the agreement checkbox.
    if (actionRequiresAcceptance("registration") && !acceptedLegal) {
      return Response.json(
        { error: "You must accept the Terms of Service and related policies to continue.", code: "legal-acceptance-required" },
        { status: 400 }
      );
    }

    // Registrations per IP per hour — prevents account spam. Owner/super-admin
    // emails are exempt so they can freely create + test accounts.
    if (!isSuperAdminEmail(email)) {
      const rl = await rateLimit(req, "tenant-register", 8, 3600);
      if (rl.limited) {
        return Response.json({ error: "Too many registration attempts. Please try again later." }, { status: 429 });
      }
    }

    // Idempotency: if this account already owns a tenant, return it instead of
    // creating a duplicate (handles retries / double-submits / replays).
    if (decoded.tenantId) {
      return Response.json({ tenantId: decoded.tenantId, existing: true });
    }
    const existingSnap = await adminDb.collection("tenants").where("ownerUid", "==", uid).limit(1).get();
    if (!existingSnap.empty) {
      return Response.json({ tenantId: existingSnap.docs[0].id, slug: existingSnap.docs[0].data().slug || null, existing: true });
    }

    // Resolve trial length — check access code against env var
    // Format: SIGNUP_ACCESS_CODES=FRIENDS2025:60,BETA2025:30  (code:days)
    // or simply FRIENDS2025,BETA2025  (defaults to 60 days)
    let trialDays = 3;
    if (accessCode) {
      const rawCodes = (process.env.SIGNUP_ACCESS_CODES || "").split(",").map((s) => s.trim()).filter(Boolean);
      const upper = accessCode.toUpperCase();
      for (const entry of rawCodes) {
        const [code, days] = entry.split(":");
        if (code.toUpperCase() === upper) {
          trialDays = days ? parseInt(days, 10) : 60;
          break;
        }
      }
    }

    // Generate slug
    let slug = toSlug(businessName);
    let attempt = 0;
    while (await isSlugTaken(slug)) {
      attempt++;
      slug = `${toSlug(businessName)}-${attempt}`;
    }

    // Referral attribution — read cookie set by /ref/[code]
    const refCode    = req.cookies.get("platform_ref")?.value || null;
    const referrer   = refCode ? await getTenantByReferralCode(refCode).catch(() => null) : null;
    const referredBy = referrer?.id || null;

    // Generate this new tenant's own referral code
    const referralCode = generateReferralCode(businessName);

    // Create tenant + seed subcollections + set custom claims
    const tenantId = await createTenant({ uid, email, ownerName, businessName, slug, phone, referralCode, referredBy, trialDays });

    // Record referral relationship (status: pending until first payment).
    // This MUST be awaited — on serverless the function can freeze right after
    // the response, dropping a fire-and-forget write. If the pending referral
    // record is never created, the referrer would never receive their credit.
    if (referredBy && referredBy !== tenantId) {
      try {
        await createReferralRecord({ referrerId: referredBy, refereeId: tenantId, refereeEmail: email });
      } catch (err) {
        console.error("Failed to create referral record:", err?.message);
      }
    }

    // Record immutable legal-acceptance evidence for this registration, bound to
    // the exact {slug,version,hash} of each published registration document.
    // Best-effort: dormant while docs are draft and fail-closed without the
    // signing secret; it must never fail account creation that already succeeded.
    if (acceptedLegal) {
      try {
        await recordActionAcceptance({
          tenantId,
          subjectId: uid,
          action: "registration",
          ip: clientIpFrom(req),
          userAgent: req.headers.get("user-agent") || null,
          method: "checkbox",
        });
      } catch (err) {
        console.error("Legal acceptance (registration) record failed:", err?.message);
      }
    }

    // Send welcome email (non-blocking)
    sendWelcomeEmail({ email, businessName, slug }).catch(console.error);

    return Response.json({ tenantId, slug });
  } catch (err) {
    console.error("Tenant register error:", err);
    return Response.json({ error: err.message || "Registration failed" }, { status: 500 });
  }
}
