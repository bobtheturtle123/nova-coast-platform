import crypto from "crypto";
import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug, getTenantCatalog, getTenantForm } from "@/lib/tenants";
import { calculateTenantPrice, getSqftTier, getItemPrice, clampMoney, roundMoney, getPricingMode } from "@/lib/catalogUtils";
import { createTenantPaymentIntent, paymentDescription } from "@/lib/stripe";
import { sendBookingConfirmation, sendBookingCreatedNotifications } from "@/lib/email";
import { sendAgentPortalEmail } from "@/lib/sendAgentPortal";
import { sendBookingConfirmedSms } from "@/lib/sms";
import { normalizeBookingForEmail } from "@/lib/normalizeBookingForEmail";
import { formatFullAddress } from "@/lib/address";
import { resolveNewPaymentContext, paymentContextForRecord, assertNewTenantPaymentAllowed, PaymentRoutingError } from "@/lib/paymentArchitecture";
import { v4 as uuidv4 } from "uuid";
import { rateLimit } from "@/lib/rateLimit";
import { getListingLimit, getEffectivePlan } from "@/lib/plans";
import { resolvePartnerDiscount, partnerDiscountAmount } from "@/lib/partnerDiscount";
import { clientEligibility, loadPriorBookings, promoDiscountBase } from "@/lib/promo";

export async function POST(req, { params }) {
  // 5 booking attempts per IP per hour
  const rl = await rateLimit(req, `booking-create:${params.slug}`, 5, 3600);
  if (rl.limited) {
    return Response.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  try {
    const tenant = await getTenantBySlug(params.slug);
    if (!tenant) return Response.json({ error: "Business not found" }, { status: 404 });

    // Check subscription allows new bookings
    if (tenant.subscriptionStatus === "canceled") {
      return Response.json({ error: "This booking page is currently unavailable." }, { status: 403 });
    }

    // Enforce plan listing limit — silently soft-block at plan cap
    const listingLimit = getListingLimit(
      getEffectivePlan(tenant),
      tenant.addonListings || 0
    );
    // Count only completed bookings (not abandoned pending_payment or cancelled)
    const statusCountPromises = ["requested", "confirmed", "completed", "in_progress", "editing", "delivered"].map((s) =>
      adminDb.collection("tenants").doc(tenant.id).collection("bookings")
        .where("status", "==", s).count().get()
    );
    const statusCounts = await Promise.all(statusCountPromises);
    const activeSnap = { data: () => ({ count: statusCounts.reduce((sum, s) => sum + (s.data().count || 0), 0) }) };
    if ((activeSnap.data().count || 0) >= listingLimit) {
      return Response.json({ error: "This booking page is temporarily unavailable." }, { status: 503 });
    }

    const body = await req.json();
    const {
      packageIds: rawPkgIds, packageId: rawPkgId, serviceIds, addonIds, retainerIds,
      itemOptions: rawItemOptions,
      address, city, state, zip, squareFootage, propertyType, notes, apn,
      preferredDate, preferredTime, preferredTimeSpecific, twilightTime,
      clientName, clientEmail, clientPhone, smsConsent,
      travelFee, tipAmount: rawTip, payFull, customFields,
      photographerId: preferredPhotographerId,
      contractSignerName,
      agreementAccepted, agreementUserAgent,
      unit, promoCode: rawPromoCode, promoId: rawPromoId,
      formSlug: rawFormSlug,
    } = body;

    // Sanitize the selected quantity options: { [itemId]: optionIndex }. Only
    // keep non-negative integer indices — the price is always recomputed from
    // the catalog's own quantityOptions, so a bad index just falls back to 0.
    const itemOptions = (rawItemOptions && typeof rawItemOptions === "object" && !Array.isArray(rawItemOptions))
      ? Object.fromEntries(
          Object.entries(rawItemOptions)
            .filter(([k, v]) => typeof k === "string" && Number.isInteger(Number(v)) && Number(v) >= 0)
            .map(([k, v]) => [k, Number(v)])
            .slice(0, 100)
        )
      : {};

    // Normalize: accept either packageIds array or legacy packageId string
    const packageIds = Array.isArray(rawPkgIds) && rawPkgIds.length > 0
      ? rawPkgIds
      : (rawPkgId ? [rawPkgId] : []);
    const packageId = packageIds[0] ?? null; // backward-compat field

    if (!clientName || !clientEmail) {
      return Response.json({ error: "Missing client information" }, { status: 400 });
    }

    // Enforce the optional maximum-size cap server-side (defense in depth).
    const cap = tenant.pricingConfig?.cap;
    if (cap?.enabled && Number(cap.max) > 0 && Number(squareFootage) > Number(cap.max)) {
      return Response.json({ error: `Online bookings above ${Number(cap.max).toLocaleString()} are not available. Please contact us for a custom quote.` }, { status: 400 });
    }

    // Re-calculate server-side to prevent tampering (pass squareFootage for tier pricing).
    // Clamp client-supplied money — negative/NaN values must never lower the price.
    const safeTravelFee = clampMoney(travelFee);
    const catalog = await getTenantCatalog(tenant.id);

    // Require the property-size gate value server-side (defense in depth). When the
    // tenant prices by size/photos/custom tiers AND the cart contains an item whose
    // price actually depends on the tier, a missing/zero size would silently fall
    // back to the base price — underpricing the job. Flat pricing (no gate) and
    // flat-priced-only carts are exempt so nothing that doesn't need a size is blocked.
    if (getPricingMode(catalog.pricingConfig) !== "flat") {
      const sqftVal = Number(squareFootage);
      const selectedIds = new Set([...packageIds, ...(serviceIds || []), ...(addonIds || [])]);
      const cartHasTierPricedItem = [
        ...(catalog.packages || []), ...(catalog.services || []), ...(catalog.addons || []),
      ].some((it) => selectedIds.has(it.id) && it.priceTiers && typeof it.priceTiers === "object" && Object.keys(it.priceTiers).length > 0);
      if (cartHasTierPricedItem && (!Number.isFinite(sqftVal) || sqftVal <= 0)) {
        return Response.json({ error: "Property size is required to price this booking. Please enter the property size and try again." }, { status: 400 });
      }
    }

    const pricing = calculateTenantPrice(packageIds, serviceIds, addonIds, safeTravelFee, catalog, squareFootage || 0, itemOptions);
    const tip = clampMoney(rawTip);

    // Priced cart line items — used to scope a product-restricted promo to a
    // single package/service/add-on. Prices come from the same tier + options
    // the subtotal was computed with, so a "100% off <product>" code zeroes out
    // exactly that one item.
    const cartItems = [
      ...packageIds.map((id) => ({ type: "package", id, amount: getItemPrice((catalog.packages || []).find((p) => p.id === id), pricing.tier, itemOptions?.[id]) })),
      ...(serviceIds || []).map((id) => ({ type: "service", id, amount: getItemPrice((catalog.services || []).find((s) => s.id === id), pricing.tier, itemOptions?.[id]) })),
      ...(addonIds || []).map((id) => ({ type: "addon", id, amount: getItemPrice((catalog.addons || []).find((a) => a.id === id), pricing.tier, itemOptions?.[id]) })),
    ].filter((it) => it.id && Number.isFinite(it.amount));

    // ── Booking form (optional) ───────────────────────────────────────────────
    // When the booking came through a named form, load it to record its identity,
    // validate its required custom fields, and apply its payment mode. Falls back
    // to the tenant defaults for the normal /book flow.
    const bookingForm = rawFormSlug ? await getTenantForm(tenant.id, String(rawFormSlug)) : null;
    if (bookingForm) {
      const answers = (customFields && typeof customFields === "object") ? customFields : {};
      const missing = (bookingForm.customFields || [])
        .filter((f) => f.required)
        .filter((f) => !String(answers[f.id] ?? "").trim())
        .map((f) => f.label);
      if (missing.length) {
        return Response.json({ error: `Please complete: ${missing.join(", ")}` }, { status: 400 });
      }
    }

    // ── Re-validate promo code server-side (never trust client discount) ──────
    let promoDiscount = 0;
    let appliedPromo  = null; // { id, code }
    let promoRejection = null;
    if (rawPromoCode || rawPromoId) {
      try {
        const normalized = String(rawPromoCode || "").trim().toUpperCase();
        const snap = rawPromoId
          ? await adminDb.collection("tenants").doc(tenant.id).collection("promoCodes").doc(rawPromoId).get().then((d) => d.exists ? [{ id: d.id, data: () => d.data() }] : [])
          : (await adminDb.collection("tenants").doc(tenant.id).collection("promoCodes").where("code", "==", normalized).limit(1).get()).docs;
        const doc = snap[0];
        if (doc) {
          const promo = doc.data();
          const expired = promo.expiresAt && (() => { const e = new Date(promo.expiresAt?.toDate?.() || promo.expiresAt); return isNaN(e) || e < new Date(); })();
          const limitHit = promo.usageLimit > 0 && (promo.usageCount || 0) >= promo.usageLimit;
          const belowMin = promo.minOrder > 0 && pricing.subtotal < promo.minOrder;
          // Client-history restrictions (first-time only / existing clients
          // only) are hard rules: reject the booking rather than silently
          // charging full price, so the client can remove the code.
          if (promo.active && (promo.firstTimeOnly || promo.returningOnly)) {
            const prior = await loadPriorBookings(adminDb.collection("tenants").doc(tenant.id), clientEmail);
            const elig = clientEligibility(promo, prior || []);
            if (!elig.ok) promoRejection = elig.error;
          }
          // Product-scoped codes discount only the matching line item; reject
          // when the required product isn't in this order.
          const scope = promoDiscountBase(promo, pricing.subtotal, cartItems);
          if (promo.active && !scope.ok && !promoRejection) promoRejection = scope.error;
          if (promo.active && !expired && !limitHit && !belowMin && !promoRejection) {
            const base = scope.base;
            promoDiscount = promo.type === "flat"
              ? Math.min(promo.value, base)
              : Math.min(base, Math.round((base * promo.value) / 100 * 100) / 100);
            appliedPromo = { id: doc.id, code: promo.code };
          }
        }
      } catch (e) { console.error("[booking/create] promo validation failed:", e?.message); }
      if (promoRejection) {
        return Response.json({ error: `${promoRejection}. Remove the code to continue.` }, { status: 400 });
      }
    }

    // ── Partner pricing ───────────────────────────────────────────────────────
    // Resolved from the booking email, never from the client payload. Partner
    // pricing and a promo code do NOT stack — the better of the two wins.
    const partner = await resolvePartnerDiscount(tenant.id, clientEmail);
    const partnerDiscount = partnerDiscountAmount(partner, pricing.subtotal);
    let appliedPartner = null;
    if (partnerDiscount > promoDiscount) {
      appliedPartner = { percent: partner.percent, label: partner.label, sourceAgentId: partner.sourceAgentId };
      promoDiscount = 0;
      appliedPromo  = null;
    }
    const totalDiscount = Math.max(promoDiscount, partnerDiscount);

    // Apply discount to the total. Deposit can't exceed the discounted total.
    const effectiveTotal = Math.max(0, pricing.subtotal - totalDiscount);
    // Percentage deposits are calculated against the DISCOUNTED eligible total,
    // not the pre-promo subtotal. pricing.deposit was computed on the raw
    // subtotal (e.g. 50% of $600 = $300); recompute it here so a 50% deposit on
    // a $350 post-promo total is $175, not $300. Fixed deposits are capped at
    // the amount actually owed.
    const depCfg = tenant.bookingConfig?.deposit || {};
    const effDeposit = depCfg.type === "fixed"
      ? Math.min(Number(depCfg.value) || 0, effectiveTotal)
      : Math.min(roundMoney((effectiveTotal * (depCfg.value ?? 50)) / 100), effectiveTotal);

    // Determine payment type and amount.
    //  - Deposit type "none" = pay in full at booking.
    //  - A deposit that works out to $0 (e.g. 0% deposit) is NOT pay-in-full:
    //    it collects nothing now and the full balance is due later. Using
    //    effDeposit === 0 here was the bug that marked $0 bookings "paid in full".
    // A booking form can override the payment mode:
    //   "full"    → charge the full total now
    //   "none"    → collect nothing now (booking is a request; balance due later)
    //   "deposit" → collect the form's deposit percent of the total now
    // With no form, fall back to the tenant's deposit configuration.
    const formPayMode = bookingForm?.payment?.mode || null;
    let isFullPayment, depositNow;
    if (formPayMode === "full") {
      isFullPayment = true;
      depositNow    = effDeposit;
    } else if (formPayMode === "none") {
      isFullPayment = false;
      depositNow    = 0;
    } else if (formPayMode === "deposit") {
      isFullPayment = false;
      const pct     = Math.min(100, Math.max(0, Number(bookingForm.payment?.depositPercent) || 50));
      // Keep cents: a 50% deposit on $265 is $132.50, never rounded to $133.
      depositNow    = Math.min(roundMoney((effectiveTotal * pct) / 100), effectiveTotal);
    } else {
      const depositType = tenant.bookingConfig?.deposit?.type;
      if (depositType === "later") {
        // Explicit "no upfront payment" default — collect nothing now.
        isFullPayment = false;
        depositNow    = 0;
      } else {
        // "full" (explicit) and legacy "none" both mean pay-in-full at booking.
        isFullPayment = payFull || depositType === "none" || depositType === "full";
        depositNow    = effDeposit;
      }
    }
    const chargeAmount  = isFullPayment
      ? effectiveTotal + tip
      : depositNow + tip;
    const paymentType   = isFullPayment ? "full" : "deposit";

    // Stripe's minimum charge is $0.50. When the amount due now is below that —
    // e.g. a promo makes the booking free, or the total is a few cents — we
    // can't create a payment intent. Treat it as a no-charge booking so the
    // agent can still complete it instead of hitting "Invalid pricing data".
    const STRIPE_MIN = 0.5;
    const isFreeBooking = chargeAmount < STRIPE_MIN;

    const bookingId    = uuidv4();
    const chargeCents  = Math.round(chargeAmount * 100);
    // Canonical, de-duplicated address (Issue #6) — avoids "City, City" when the
    // typed street line already contains the city, and folds in the unit.
    const fullAddress  = formatFullAddress({ address, unit, city, state, zip });

    // Create payment intent — ALWAYS routed to the tenant's verified Connect
    // account. There is no platform-account fallback: if the tenant can't
    // safely receive funds, the payment fails closed (free bookings collect
    // no money, so they proceed without a payment intent).
    const tenantPlanId = getEffectivePlan(tenant);

    // Resolve the payment architecture for this NEW booking from the tenant's
    // current migration state (LEGACY destination charge on the platform, or
    // DIRECT charge on the tenant's own connected account). This is recorded on
    // the booking so every later payment/refund against it routes identically,
    // even after the tenant migrates (spec §5).
    const paymentCtx = resolveNewPaymentContext(tenant);
    const paymentCtxRecord = paymentContextForRecord(paymentCtx);

    let paymentIntent = null;
    if (!isFreeBooking) {
      // Fail CLOSED before any PaymentIntent: a NEW paying tenant must not
      // silently route to a platform-funded legacy destination charge. Only
      // grandfathered/fee-exempt tenants (e.g. Nova Coast) may take legacy.
      try {
        assertNewTenantPaymentAllowed(tenant, undefined, paymentCtx);
      } catch (e) {
        if (e instanceof PaymentRoutingError) {
          console.error(`[booking/create] payment routing blocked — tenant=${tenant.id} code=${e.code} arch=${paymentCtx.architecture}`);
          const { customerPaymentBlockedResponse } = await import("@/lib/connect");
          return customerPaymentBlockedResponse();
        }
        throw e;
      }
      let connectedAccountId;
      try {
        if (paymentCtx.architecture === "direct") {
          const { requireTenantDirectAccount } = await import("@/lib/connect");
          connectedAccountId = await requireTenantDirectAccount(tenant);
        } else {
          // Legacy destination charge — fail-closed Connect validation.
          const { requireTenantPaymentAccount } = await import("@/lib/connect");
          connectedAccountId = await requireTenantPaymentAccount(tenant);
        }
      } catch (e) {
        console.error(`[booking/create] payment blocked — tenant=${tenant.id} arch=${paymentCtx.architecture} reason=${e?.reason || e?.message}`);
        const { customerPaymentBlockedResponse } = await import("@/lib/connect");
        return customerPaymentBlockedResponse();
      }
      paymentIntent = await createTenantPaymentIntent({
        architecture:       paymentCtx.architecture,
        amountCents:        chargeCents,
        connectedAccountId,
        metadata: { bookingId, type: paymentType, tenantId: tenant.id, clientName, clientEmail, tipCents: Math.max(0, Math.round((Number(tip) || 0) * 100)) },
        description: paymentDescription(paymentType === "full" ? "full" : "deposit", {
          businessName: tenant.businessName,
          address: [address, city].filter(Boolean).join(", "),
        }),
        receiptEmail: clientEmail,
        planId:  tenantPlanId,
        idempotencyKey: `book_${bookingId}_${paymentType}_${chargeCents}`,
      });
    }

    // For a free booking, the amount due now is considered paid (nothing owed).
    // If the full total is also ~free, the whole booking is paid in full.
    const fullyFree = isFreeBooking && (isFullPayment || effectiveTotal < STRIPE_MIN);
    const remainingBalance = isFullPayment
      ? 0
      : Math.max(0, effectiveTotal - depositNow);

    // Resolve suggested photographer pay from product pay rates
    const sqftTier = getSqftTier(squareFootage || 0, catalog.pricingConfig);
    function getItemPayRate(item) {
      if (!item) return null;
      if (item.payRateTiers && sqftTier && item.payRateTiers[sqftTier] != null) return item.payRateTiers[sqftTier];
      if (item.payRate != null) return item.payRate;
      return null;
    }
    let suggestedShooterPay = null;
    if (packageIds.length > 0) {
      const total = packageIds.reduce((sum, pid) => {
        const pkg = (catalog.packages || []).find((p) => p.id === pid);
        const r = getItemPayRate(pkg);
        return sum + (r != null ? r : 0);
      }, 0);
      if (total > 0) suggestedShooterPay = total;
    } else if ((serviceIds || []).length > 0) {
      const total = (serviceIds || []).reduce((sum, sid) => {
        const svc = (catalog.services || []).find((s) => s.id === sid);
        const r = getItemPayRate(svc);
        return sum + (r != null ? r : 0);
      }, 0);
      if (total > 0) suggestedShooterPay = total;
    }

    // Snapshot the chosen quantity option for each selected item so studio-facing
    // views / emails can show "3 Photos — $100" without re-deriving from indices.
    const itemOptionLabels = {};
    const allCatalogItems = [...(catalog.packages || []), ...(catalog.services || []), ...(catalog.addons || [])];
    for (const [itemId, idx] of Object.entries(itemOptions)) {
      const it = allCatalogItems.find((x) => x.id === itemId);
      const opt = it?.quantityOptions?.[idx];
      if (opt) itemOptionLabels[itemId] = opt.label;
    }

    // Service agreement acceptance. Checkout now uses a single "I agree" checkbox
    // (no typed name/signature). Acceptance is true when the client checked the
    // box AND the tenant actually has an agreement enabled. We snapshot the exact
    // text and derive a stable version hash from it, plus capture IP, timestamp,
    // and the browser's user-agent so the order keeps a full acceptance record.
    // Legacy typed-name signing (contractSignerName) is still honored if present.
    let agreementText   = catalog.bookingConfig?.serviceAgreement?.text || null;
    let agreementOn      = catalog.bookingConfig?.serviceAgreement?.enabled === true;
    // A booking form can supply its own agreement, suppress it, or inherit the
    // tenant's ("tenant" = leave as resolved above).
    if (bookingForm) {
      const agMode = bookingForm.agreement?.mode || "tenant";
      if (agMode === "none") { agreementOn = false; agreementText = null; }
      else if (agMode === "custom") { agreementOn = true; agreementText = bookingForm.agreement?.text || null; }
    }
    const acceptedViaCheck = agreementOn && agreementAccepted === true;
    const accepted         = acceptedViaCheck || !!contractSignerName;
    const acceptanceIp     = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || null;
    const agreementVersion = (accepted && agreementText)
      ? crypto.createHash("sha1").update(agreementText).digest("hex").slice(0, 12)
      : null;
    const acceptedAt       = accepted ? new Date() : null;
    // Full acceptance record kept with the order for later reference.
    const contractAcceptance = accepted ? {
      clientName:       clientName || null,
      clientEmail:      clientEmail || null,
      acceptedAt,
      agreementVersion,
      bookingId,
      ip:               acceptanceIp,
      userAgent:        agreementUserAgent || null,
      method:           acceptedViaCheck ? "checkbox" : "typed-signature",
      agreementText,
    } : null;

    // Save booking to tenant subcollection
    const bookingData = {
        id:            bookingId,
        tenantId:      tenant.id,
        // Free bookings skip payment entirely → go straight to "requested".
        status:        isFreeBooking ? "requested" : "pending_payment",
        createdAt:     new Date(),

        clientName, clientEmail, clientPhone,
        smsConsent:    !!smsConsent,
        smsConsentAt:  smsConsent ? new Date() : null,
        address, unit: unit || null, city, state, zip, fullAddress,
        squareFootage: squareFootage ? Number(squareFootage) : null,
        propertyType:  propertyType || "residential",
        notes:         notes || "",
        apn:           apn || "",

        packageId:  packageId  || null,
        packageIds: packageIds || [],
        serviceIds: serviceIds || [],
        addonIds:   addonIds  || [],
        retainerIds: Array.isArray(retainerIds) ? retainerIds.slice(0, 20) : [],
        // Quantity fixed-price selections: index map + readable labels snapshot.
        itemOptions,
        itemOptionLabels,

        basePrice:        pricing.base,
        addonPrice:       pricing.addonTotal,
        travelFee:        safeTravelFee,
        tipAmount:        tip,
        // Discounted figures — promo is applied to the price actually charged.
        promoCode:        appliedPromo?.code || null,
        promoId:          appliedPromo?.id   || null,
        promoDiscount,
        // Partner pricing (mutually exclusive with a promo — best one wins).
        partnerDiscount:        appliedPartner ? partnerDiscount : 0,
        partnerDiscountPercent: appliedPartner?.percent || null,
        partnerDiscountLabel:   appliedPartner?.label   || null,
        partnerAgentId:         appliedPartner?.sourceAgentId || null,
        totalPrice:       effectiveTotal,
        depositAmount:    isFullPayment ? effectiveTotal : depositNow,
        remainingBalance,
        // Which booking form (if any) produced this order — historical record.
        formSlug:         bookingForm?.slug || null,
        formName:         bookingForm?.name || null,
        // Free bookings have nothing to collect now → mark the due portion paid.
        depositPaid:      isFreeBooking,
        balancePaid:      isFreeBooking ? fullyFree : false, // else set true by webhook
        paidInFull:       isFreeBooking ? fullyFree : false, // else set true by webhook
        isFreeBooking,

        stripePaymentIntentId: paymentIntent?.id || null,
        // Payment architecture context (spec §5) — self-describing forever so a
        // balance/invoice/refund on this booking always routes like its deposit,
        // even after the tenant migrates to direct charges.
        paymentArchitecture:   paymentCtxRecord.paymentArchitecture,
        stripeAccountId:       paymentCtxRecord.stripeAccountId,
        chargeAccountMode:     paymentCtxRecord.chargeAccountMode,

        preferredDate:         preferredDate || null,
        preferredTime:         preferredTime || "morning",
        preferredTimeSpecific: preferredTimeSpecific || null,
        twilightTime:          twilightTime  || null,
        customFields:          customFields  || {},
        photographerId:        preferredPhotographerId || null,
        suggestedShooterPay:   suggestedShooterPay,
        shootDate:             null,
        galleryId:             null,
        galleryUnlocked:       false,

        // Service agreement — legacy fields kept populated so the order card and
        // the downloadable signed copy keep working. The client "signs" by
        // accepting the checkbox; we record the client's own name as the signer.
        contractSigned:            accepted,
        contractSignerName:        accepted ? (contractSignerName || clientName || null) : null,
        contractSignedAt:          acceptedAt,
        contractSignerIp:          accepted ? acceptanceIp : null,
        contractText:              accepted ? agreementText : null,
        contractCounterSigned:     accepted,
        contractCounterSignedAt:   acceptedAt,
        contractCounterSignedBy:   accepted ? (tenant.businessName || "Business") : null,
        // New acceptance metadata + full record.
        contractAgreementVersion:  agreementVersion,
        contractUserAgent:         accepted ? (agreementUserAgent || null) : null,
        contractAcceptanceMethod:  accepted ? (acceptedViaCheck ? "checkbox" : "typed-signature") : null,
        contractAcceptance:        contractAcceptance,
    };
    await adminDb
      .collection("tenants")
      .doc(tenant.id)
      .collection("bookings")
      .doc(bookingId)
      .set(bookingData);

    // Increment promo usage now that the booking exists (only if a valid promo applied).
    if (appliedPromo?.id) {
      adminDb.collection("tenants").doc(tenant.id).collection("promoCodes").doc(appliedPromo.id)
        .update({ usageCount: (await import("firebase-admin/firestore")).FieldValue.increment(1) })
        .catch((e) => console.error("[booking/create] promo usage increment failed:", e?.message));
    }

    // Upsert agent record (keyed by email so repeat clients accumulate history)
    const agentId = Buffer.from(clientEmail.toLowerCase()).toString("base64").replace(/[^a-zA-Z0-9]/g, "").slice(0, 32);
    const agentRef = adminDb.collection("tenants").doc(tenant.id).collection("agents").doc(agentId);
    const agentDoc = await agentRef.get();
    if (agentDoc.exists) {
      await agentRef.update({
        totalOrders: (agentDoc.data().totalOrders || 0) + 1,
        totalSpent:  (agentDoc.data().totalSpent  || 0) + pricing.subtotal,
        lastOrderAt: new Date(),
        // Update name/phone if changed
        name:  clientName,
        phone: clientPhone,
      });
    } else {
      await agentRef.set({
        id:          agentId,
        name:        clientName,
        email:       clientEmail,
        phone:       clientPhone,
        totalOrders: 1,
        totalSpent:  pricing.subtotal,
        firstOrderAt: new Date(),
        lastOrderAt:  new Date(),
      });
    }

    // Paid orders notify opted-in team members from the Stripe webhook (on
    // payment). Free / zero-charge bookings (amount due now < Stripe's $0.50
    // minimum) skip payment entirely and NEVER reach the webhook, so they must
    // send the full set of create-time notifications HERE — otherwise the
    // client gets no confirmation email and the tenant/agent gets no
    // booking-created email (root cause of the #522A52B6 "no confirmation"
    // report). Paid bookings continue to defer these to the webhook on payment.
    if (isFreeBooking) {
      // Resolve service/package/add-on names + a clean address so the emails
      // render complete details (Issues #3 + #6), not blank "Services" rows.
      const notifyBooking = normalizeBookingForEmail(bookingData, catalog, bookingForm?.customFields || null);
      (async () => {
        // 1 — Client confirmation + owner/admin booking email (the critical
        // missing piece). sendBookingCreatedNotifications awaits the provider,
        // so a failure is logged and never silently marked "sent".
        try {
          await sendBookingCreatedNotifications({
            booking: notifyBooking,
            tenant,
            adminEmail: tenant.email || null,
          });
          console.log(`[booking/create] free-booking confirmation emails sent bookingId=${bookingId}`);
        } catch (e) {
          console.error(`[booking/create] free-booking confirmation emails FAILED bookingId=${bookingId}:`, e?.message || e);
        }
        // 2 — Agent-portal email (best-effort).
        sendAgentPortalEmail({ tenantId: tenant.id, booking: notifyBooking, tenant, reason: "booking" })
          .catch((e) => console.error("[booking/create] agent portal email FAILED:", e?.message || e));
        // 3 — Confirmation SMS (best-effort; respects consent internally).
        sendBookingConfirmedSms({ booking: notifyBooking, tenant })
          .catch((e) => console.error("[booking/create] confirmation SMS FAILED:", e?.message || e));
        // 4 — Opted-in team members.
        try {
          const { notifyTeamOfNewBooking } = await import("@/lib/notifyTeam");
          await notifyTeamOfNewBooking(tenant.id, notifyBooking, tenant);
        } catch (e) { console.error("[booking/create] team notify failed:", e?.message); }
        // 5 — In-app dashboard bell for the owner/team.
        try {
          const { notifyTenant } = await import("@/lib/notify");
          await notifyTenant(tenant.id, {
            type: "booking",
            title: "New booking",
            body: `${clientName || "A client"} — ${fullAddress || "new property"}`,
            link: `/dashboard/bookings/${bookingId}`,
          });
        } catch (e) { console.error("[booking/create] dashboard notify failed:", e?.message); }
      })();
    }

    // Fire Zapier webhook (fire-and-forget).
    await (async () => {
      try {
        const { dispatchZapier, bookingWebhookData } = await import("@/lib/zapier");
        await dispatchZapier(tenant, "booking.created", bookingWebhookData({
          id: bookingId, clientName, clientEmail, clientPhone,
          fullAddress, status: isFreeBooking ? "requested" : "pending_payment",
          totalPrice: effectiveTotal, depositPaid: isFreeBooking, paidInFull: fullyFree,
          remainingBalance, shootDate: null, preferredDate, preferredTime,
          source: "online",
          subtotal: pricing.subtotal, netTotal: effectiveTotal,
          promoCode: appliedPromo?.code || null, promoDiscount,
          partnerDiscount: appliedPartner ? partnerDiscount : 0,
          packageIds, serviceIds, addonIds,
        }));
      } catch {}
    })();

    return Response.json({
      bookingId,
      clientSecret: paymentIntent?.client_secret || null,
      free: isFreeBooking,
      // Server-authoritative amount actually being charged now (cents). The
      // client uses this to reconcile the deferred PaymentElement amount before
      // confirming, so Stripe never rejects on an amount mismatch.
      amountDue: isFreeBooking ? 0 : chargeCents,
      paymentType,
    });
  } catch (err) {
    console.error("Create booking error:", err);
    return Response.json({ error: "Failed to create booking. Please try again." }, { status: 500 });
  }
}
