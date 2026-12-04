import { adminDb } from "@/lib/firebase-admin";
import { getTenantBySlug } from "@/lib/tenants";
import { cookies } from "next/headers";
import AgentTokenPersist from "@/components/AgentTokenPersist";
import AgentSessionCheck from "@/components/AgentSessionCheck";
import LeadsSection from "@/components/agent/LeadsSection";

export const metadata = { robots: { index: false, follow: false } };

export default async function AgentLeadsPage({ params, searchParams }) {
  const { slug }    = params;
  const cookieStore = cookies();
  const token       = cookieStore.get(`agt_${slug}`)?.value || searchParams?.token;

  const tenant = await getTenantBySlug(slug);
  if (!tenant) return <ErrorScreen message="Business not found." />;
  if (!token)  return <AgentSessionCheck slug={slug} />;

  const agentsSnap = await adminDb
    .collection("tenants").doc(tenant.id)
    .collection("agents")
    .where("accessToken", "==", token)
    .limit(1)
    .get();
  if (agentsSnap.empty) {
    return <ErrorScreen message="This access link is invalid or has expired." />;
  }
  const agent = agentsSnap.docs[0].data();

  // This agent's bookings (same union the hub uses), then their inquiries.
  const emailVariants = [...new Set([agent.email, agent.email?.toLowerCase()])].filter(Boolean);
  const bookingsRef = adminDb.collection("tenants").doc(tenant.id).collection("bookings");
  const [primarySnap, additionalSnap] = await Promise.all([
    bookingsRef.where("clientEmail", "in", emailVariants).get(),
    agent.email
      ? bookingsRef.where("clientEmails", "array-contains", agent.email.toLowerCase()).get()
      : Promise.resolve({ docs: [] }),
  ]);
  const byId = new Map();
  for (const d of [...primarySnap.docs, ...additionalSnap.docs]) byId.set(d.id, d);
  const addrById = new Map([...byId.values()].map((d) => {
    const data = d.data();
    return [d.id, data.fullAddress || data.address || "Property"];
  }));
  const bookingIds = [...byId.keys()];

  let leads = [];
  if (bookingIds.length > 0) {
    const chunks = [];
    for (let i = 0; i < bookingIds.length; i += 30) chunks.push(bookingIds.slice(i, i + 30));
    const snaps = await Promise.all(
      chunks.map((ids) =>
        adminDb.collection("tenants").doc(tenant.id).collection("propertyInquiries")
          .where("bookingId", "in", ids).get()
      )
    );
    leads = snaps
      .flatMap((s) => s.docs)
      .map((d) => {
        const x = d.data();
        return {
          id:        d.id,
          bookingId: x.bookingId || null,
          address:   x.address || addrById.get(x.bookingId) || "",
          name:      x.name || "",
          email:     x.email || "",
          phone:     x.phone || "",
          message:   x.message || "",
          read:      !!x.read,
          createdAt: x.createdAt?.toDate?.()?.toISOString?.() ?? null,
        };
      })
      .sort((a, b) => {
        if (!!a.read !== !!b.read) return a.read ? 1 : -1;
        return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
      });
  }

  const total  = leads.length;
  const unread = leads.filter((l) => !l.read).length;
  const primary = tenant.branding?.primaryColor || "#337dd0";

  return (
    <>
      <div className="head">
        <div>
          <h1>Leads</h1>
          <div className="muted">Buyer inquiries from your property websites</div>
        </div>
      </div>

      <div className="grid2" style={{ marginBottom: 18 }}>
        <div className="panel pad" style={{ margin: 0 }}>
          <div className="caption">Total leads</div>
          <div className="amount" style={{ fontSize: 25 }}>{total}</div>
        </div>
        <div className="panel pad" style={{ margin: 0 }}>
          <div className="caption">New inquiries</div>
          <div className="amount" style={{ fontSize: 25 }}>{unread}</div>
        </div>
      </div>

      <LeadsSection slug={slug} token={token} leads={leads} primary={primary} embedded />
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
