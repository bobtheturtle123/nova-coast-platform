import { adminDb, adminAuth } from "@/lib/firebase-admin";
import { galleryCoverUrl } from "@/lib/galleryCover";
import { resolveQcScope } from "@/lib/qcScope";

async function getCtx(req) {
  const auth = req.headers.get("Authorization")?.replace("Bearer ", "");
  if (!auth) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(auth);
    if (!decoded.tenantId) return null;
    return { tenantId: decoded.tenantId, role: decoded.role || "owner", memberId: decoded.memberId || null, uid: decoded.uid, email: decoded.email };
  } catch { return null; }
}

// Listings are private business data. Owners/admins/managers and custom
// dashboard members keep access; ONLY photographers are blocked unless the
// tenant explicitly grants them canViewListings. (Narrow, so we never break
// legitimate staff/schedule access.)
async function canReadListings(ctx) {
  if (ctx.role !== "photographer") return true;
  if (!ctx.memberId) return false;
  try {
    const m = await adminDb.collection("tenants").doc(ctx.tenantId).collection("team").doc(ctx.memberId).get();
    return !!m.data()?.permissions?.canViewListings;
  } catch { return false; }
}

function serialize(data) {
  const out = { ...data };
  for (const key of Object.keys(out)) {
    if (out[key]?.toDate) out[key] = out[key].toDate().toISOString();
    else if (out[key]?.seconds) out[key] = new Date(out[key].seconds * 1000).toISOString();
  }
  return out;
}

export async function GET(req) {
  const ctx = await getCtx(req);
  if (!ctx) return Response.json({ error: "Unauthorized" }, { status: 401 });

  // QC isolation: a restricted QC only ever sees listings assigned to them.
  const qc = await resolveQcScope(ctx);

  // A flagged QC always keeps listings access (even a photographer-role QC with
  // no canViewListings perm) — isolation below limits them to their own.
  if (!qc.isQc && !(await canReadListings(ctx))) {
    return Response.json({ error: "Forbidden", listings: [] }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const PAGE_SIZE  = Math.min(parseInt(searchParams.get("limit") || "50", 10), 200);
  const afterParam = searchParams.get("after"); // ISO string of last doc's createdAt (cursor)

  // Several raw bookings get filtered out below (pending_payment, hidden,
  // isListing === false, QC isolation). If we only fetched PAGE_SIZE raw docs
  // the visible page would come up short (e.g. 6 of 8). So OVER-FETCH a wider
  // window, filter, then slice to exactly PAGE_SIZE visible listings.
  const OVERFETCH = Math.min(PAGE_SIZE * 5, 200);

  const toIso = (v) =>
    v ? (v.toDate ? v.toDate().toISOString() : new Date(v).toISOString()) : null;

  const tenantRef = adminDb.collection("tenants").doc(ctx.tenantId);

  // Build the paginated bookings query over the wider OVERFETCH window.
  let bookingsQuery = tenantRef
    .collection("bookings")
    .orderBy("createdAt", "desc")
    .limit(OVERFETCH);

  if (afterParam) {
    bookingsQuery = bookingsQuery.startAfter(new Date(afterParam));
  }

  // Run bookings query and a gallery fetch in parallel.
  const [bookingSnap, gallerySnap] = await Promise.all([
    bookingsQuery.get(),
    tenantRef.collection("galleries").orderBy("createdAt", "desc").limit(PAGE_SIZE + 50).get(),
  ]);

  // Once the raw window returns fewer than OVERFETCH docs, there are no more
  // bookings left to scan — the listing set is fully exhausted.
  const rawExhausted = bookingSnap.docs.length < OVERFETCH;

  // Visible listings = raw docs that survive the filters, newest first.
  const visibleDocs = bookingSnap.docs.filter((doc) => {
    const d = doc.data();
    if (d.status === "pending_payment") return false;
    if (d.hidden) return false;                      // hidden = archived
    if (d.isListing === false) return false;         // excluded when auto-convert is off
    if (qc.restrict && d.qcId !== qc.memberId) return false; // QC isolation
    return true;
  });

  // Slice to exactly PAGE_SIZE visible listings for this page.
  const docs = visibleDocs.slice(0, PAGE_SIZE);

  // Pagination: more pages exist if we have more visible docs than this page,
  // OR we exhausted the OVERFETCH window without filling the page but more raw
  // bookings remain to scan. The cursor is the createdAt the next page starts
  // after: the last VISIBLE doc we return when the page is full, otherwise the
  // last RAW doc scanned (so the next fetch keeps walking past the filtered-out
  // tail instead of re-scanning it).
  let hasMore = false;
  let cursorSource = null;
  if (visibleDocs.length > PAGE_SIZE) {
    hasMore = true;
    cursorSource = docs[docs.length - 1]?.data().createdAt;
  } else if (!rawExhausted) {
    hasMore = true;
    const lastRaw = bookingSnap.docs[bookingSnap.docs.length - 1];
    cursorSource = lastRaw?.data().createdAt;
  }
  const nextCursor = toIso(cursorSource);

  // Build gallery map by bookingId
  const galleryMap = {};
  for (const doc of gallerySnap.docs) {
    const g = doc.data();
    if (g.bookingId) {
      galleryMap[g.bookingId] = {
        id:          doc.id,
        coverUrl:    galleryCoverUrl(g),
        mediaCount:  g.media?.length || 0,
        unlocked:    g.unlocked || false,
        delivered:   g.delivered || false,
        accessToken: g.accessToken || null,
      };
    }
  }

  // Normalize a date value (Timestamp ISO or plain string) to YYYY-MM-DD
  function toDateStr(val) {
    if (!val) return null;
    if (typeof val === "string") return val.length > 10 ? val.slice(0, 10) : val;
    return null;
  }

  const listings = docs
    .map((doc) => {
      const b = serialize(doc.data());
      return {
        id:           doc.id,
        clientName:   b.clientName   || "",
        clientEmail:  b.clientEmail  || "",
        clientPhone:  b.clientPhone  || "",
        address:      b.address      || "",
        fullAddress:  b.fullAddress  || b.address || "",
        city:         b.city         || "",
        state:        b.state        || "",
        squareFootage:b.squareFootage|| "",
        propertyType: b.propertyType || "",
        status:          b.status          || "pending_payment",
        workflowStatus:  b.workflowStatus  || null,
        shootDate:       toDateStr(b.shootDate) || toDateStr(b.preferredDate) || null,
        preferredDate:   toDateStr(b.preferredDate) || null,
        totalPrice:       b.totalPrice       || 0,
        depositAmount:    b.depositAmount    || 0,
        remainingBalance: b.remainingBalance || 0,
        depositPaid:  b.depositPaid  || false,
        balancePaid:  b.balancePaid  || false,
        paidInFull:   b.paidInFull   || false,
        packageId:   b.packageId  || null,
        serviceIds:  b.serviceIds || [],
        addonIds:    b.addonIds   || [],
        createdAt:   b.createdAt  || null,
        galleryId:   b.galleryId  || null,
        gallery:     galleryMap[doc.id] || null,
        zoneId:            b.zoneId            || null,
        photographerId:    b.photographerId    || null,
        photographerEmail: b.photographerEmail || null,
        photographerName:  b.photographerName  || null,
        preferredTime:     b.preferredTime     || null,
        shootTime:         b.shootTime         || null,
        editingStartedAt:  b.editingStartedAt  || null,
        deliveredAt:       b.deliveredAt       || null,
        source:            b.source            || null,
        hidden:            b.hidden            || false,
      };
    });

  return Response.json({ listings, hasMore, nextCursor });
}
