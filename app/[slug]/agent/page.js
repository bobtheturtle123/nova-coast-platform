import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { cookies } from "next/headers";
import AgentTokenPersist from "@/components/AgentTokenPersist";
import AgentSessionCheck from "@/components/AgentSessionCheck";
import AgentListingsView from "@/components/agent/AgentListingsView";

export default async function AgentPortalPage({ params, searchParams }) {
  const { slug }    = params;
  const cookieStore = cookies();
  const token       = cookieStore.get(`agt_${slug}`)?.value || searchParams?.token;

  const tenant = await getTenantBySlug(slug);
  if (!tenant) return <ErrorScreen message="Business not found." />;
  if (!token)  return <AgentSessionCheck slug={slug} />;

  // Look up agent by access token
  const agentsSnap = await adminDb
    .collection("tenants").doc(tenant.id)
    .collection("agents")
    .where("accessToken", "==", token)
    .limit(1)
    .get();

  if (agentsSnap.empty) {
    return <ErrorScreen message="This access link is invalid or has expired. Contact your media provider to resend your portal link." />;
  }
  const agent = agentsSnap.docs[0].data();

  // Bookings — primary-client email (legacy + lowercase) AND the denormalized
  // clientEmails array (agent is an ADDITIONAL agent). Two queries merged by id.
  const emailVariants = [...new Set([agent.email, agent.email?.toLowerCase()])].filter(Boolean);
  const bookingsRef = adminDb.collection("tenants").doc(tenant.id).collection("bookings");
  const [primarySnap, additionalSnap] = await Promise.all([
    bookingsRef.where("clientEmail", "in", emailVariants).get(),
    agent.email
      ? bookingsRef.where("clientEmails", "array-contains", agent.email.toLowerCase()).get()
      : Promise.resolve({ docs: [] }),
  ]);
  const bookingDocsById = new Map();
  for (const d of [...primarySnap.docs, ...additionalSnap.docs]) bookingDocsById.set(d.id, d);

  const bookings = [...bookingDocsById.values()]
    .sort((a, b) => (b.data().createdAt?.toMillis?.() ?? 0) - (a.data().createdAt?.toMillis?.() ?? 0))
    .map((d) => {
      const data = d.data();
      return {
        id:        d.id,
        address:   data.fullAddress || data.address || "Property",
        shootDate: data.shootDate ? data.shootDate.toDate?.()?.toISOString?.() ?? data.shootDate : null,
        galleryId: data.galleryId || null,
      };
    });

  // Gallery delivered-flag + cover image for each booking.
  const galleryIds = bookings.filter((b) => b.galleryId).map((b) => b.galleryId);
  const galleries  = {};
  if (galleryIds.length > 0) {
    await Promise.all(
      galleryIds.map(async (gid) => {
        const gDoc = await adminDb.collection("tenants").doc(tenant.id).collection("galleries").doc(gid).get();
        if (gDoc.exists) {
          const g = gDoc.data();
          const photos = (g.media || []).filter((m) => !m.fileType?.startsWith("video/"));
          // Explicit cover (coverKey) wins when it still points at a real photo;
          // otherwise fall back to any stored coverUrl, then the first photo.
          const coverFromKey = g.coverKey ? (g.media || []).find((m) => m.key === g.coverKey && m.url)?.url : null;
          galleries[gid] = { delivered: g.delivered || false, coverUrl: coverFromKey || g.coverUrl || photos[0]?.url || null };
        }
      })
    );
  }

  const listings = bookings.map((b) => {
    const gal = b.galleryId ? galleries[b.galleryId] : null;
    return {
      id:        b.id,
      address:   b.address,
      shootDate: b.shootDate,
      delivered: !!gal?.delivered,
      coverUrl:  gal?.coverUrl || null,
      href:      `/${slug}/agent/${b.id}`,
    };
  });

  return (
    <>
      <AgentListingsView listings={listings} slug={slug} />
      <AgentTokenPersist slug={slug} token={token} />
    </>
  );
}

function ErrorScreen({ message }) {
  return (
    <div className="empty" style={{ padding: "60px 16px" }}>
      <div className="toolicon">
        <svg width="22" height="22" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.6"><rect x="5" y="11" width="14" height="10" rx="2" /><path strokeLinecap="round" d="M8 11V7a4 4 0 118 0v4" /></svg>
      </div>
      <h3>Access required</h3>
      <div className="caption">{message}</div>
    </div>
  );
}
