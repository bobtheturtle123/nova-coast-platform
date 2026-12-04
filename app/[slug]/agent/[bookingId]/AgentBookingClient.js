"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useBookingStore } from "@/store/bookingStore";
import { getAppUrl } from "@/lib/appUrl";
import { formatLocalDate } from "@/lib/dateUtils";
import { formatPrice } from "@/lib/catalogUtils";

const PrintStudio = dynamic(() => import("@/components/marketing/PrintStudio"), { ssr: false });
import BrochureImagePicker from "@/components/brochure/BrochureImagePicker";
import ListingEditor from "@/components/agent/ListingEditor";

const roundTo2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const REVISION_STATUS = {
  pending:      { label: "Pending",      bg: "#fef3c7", fg: "#92610a" },
  acknowledged: { label: "Acknowledged", bg: "#dbeafe", fg: "#1d4ed8" },
  resolved:     { label: "Resolved",     bg: "#dcfce7", fg: "#15803d" },
  cancelled:    { label: "Cancelled",    bg: "#f1f3f5", fg: "#64748b" },
};

// Human label for the listing status stored on the property website.
const STATUS_LABEL = {
  coming_soon:          "Coming Soon",
  for_sale:             "For Sale",
  active_under_contract:"Active Under Contract",
  pending:              "Pending",
  sold:                 "Sold",
  for_rent:             "For Rent",
  leased:               "Leased",
  off_market:           "Off Market",
};
function statusText(raw) {
  if (!raw) return null;
  return STATUS_LABEL[String(raw).toLowerCase()] || raw;
}

export default function AgentBookingClient({ booking, invoice, gallery, branding, slug, token, allowRevisions, revisions: initialRevisions }) {
  const router         = useRouter();
  const preloadReorder = useBookingStore((s) => s.preloadReorder);
  const [tab,      setTab]      = useState("overview");
  const [copied,   setCopied]   = useState(null);
  const [preview,  setPreview]  = useState(null); // lightbox image url
  const [marketingView, setMarketingView] = useState("hub"); // hub | website | brochure
  const [revisions,    setRevisions]    = useState(initialRevisions || []);
  const [revMsg,       setRevMsg]       = useState("");
  const [revSending,   setRevSending]   = useState(false);
  const [revText,      setRevText]      = useState("");
  const [revImages,    setRevImages]    = useState([]); // selected image urls to flag
  const [brochureKeys,   setBrochureKeys]   = useState(booking.propertyWebsite?.brochureImageKeys || []);
  const [savingBrochure, setSavingBrochure] = useState(false);
  const [brochureMsg,    setBrochureMsg]    = useState("");

  async function saveBrochurePhotos() {
    setSavingBrochure(true);
    setBrochureMsg("");
    try {
      const res = await fetch(`/api/${slug}/agent/brochure`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ token, bookingId: booking.id, brochureImageKeys: brochureKeys }),
      });
      const data = await res.json();
      if (data.ok) {
        setBrochureKeys(data.brochureImageKeys || []);
        setBrochureMsg("Brochure photos saved.");
      } else {
        setBrochureMsg(data.error || "Failed to save.");
      }
    } catch { setBrochureMsg("Something went wrong."); }
    finally { setSavingBrochure(false); }
  }

  const [pw, setPw]    = useState(booking.propertyWebsite || {});
  const listingUrl     = `${getAppUrl()}/${slug}/property/${booking.id}`;
  const unbrandedUrl   = `${listingUrl}?unbranded=1`;
  const brochureUrl    = `/${slug}/property/${booking.id}/brochure`;
  const galleryUrl  = gallery?.accessToken ? `/${slug}/gallery/${gallery.accessToken}` : null;
  const qrUrl       = `https://api.qrserver.com/v1/create-qr-code/?data=${encodeURIComponent(listingUrl)}&size=200x200&color=${branding.primary.replace("#", "")}&bgcolor=FFFFFF`;

  const websiteLive = pw?.published && gallery?.showPropertyWebsiteLink !== false;
  const delivered   = !!gallery?.delivered;
  const listingStatus = statusText(pw?.status);

  // Social-share targets for the branded property website.
  const shareLinks = useMemo(() => {
    const u = encodeURIComponent(listingUrl);
    const t = encodeURIComponent(`${booking.address}`);
    return [
      { key: "facebook", label: "Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${u}` },
      { key: "x",        label: "X",        href: `https://twitter.com/intent/tweet?url=${u}&text=${t}` },
      { key: "linkedin", label: "LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${u}` },
      { key: "email",    label: "Email",    href: `mailto:?subject=${t}&body=${u}` },
    ];
  }, [listingUrl, booking.address]);

  // Photos for the print studio / brochure previews. Lead with the agent's
  // hand-picked brochure photos (in their chosen order), then append the rest
  // of the gallery, then fall back to a property-website hero image.
  const studioPhotos = useMemo(() => {
    const imgs = gallery?.images || [];
    const byKey = new Map(imgs.filter((m) => m.key).map((m) => [m.key, m.url]));
    const picked = (brochureKeys || []).map((k) => byKey.get(k)).filter(Boolean);
    const pickedSet = new Set(picked);
    const rest = imgs.map((m) => m.url).filter((u) => u && !pickedSet.has(u));
    const all = [...picked, ...rest];
    if (all.length) return all;
    return [pw?.heroImageUrl, pw?.heroImage].filter(Boolean);
  }, [gallery, brochureKeys, pw]);

  const coverUrl = gallery?.coverUrl || pw?.heroImageUrl || pw?.heroImage || null;

  async function submitRevision() {
    if (!revText.trim()) return;
    setRevSending(true);
    try {
      const mediaItems = revImages.map((url) => {
        const img = (gallery?.images || []).find((x) => x.url === url);
        return { url, name: img?.name || "" };
      });
      const res = await fetch(`/api/${slug}/agent/revision-request`, {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ token, bookingId: booking.id, message: revText, mediaItems }),
      });
      const data = await res.json();
      if (data.ok) {
        setRevisions((prev) => [{
          id: data.revisionId, status: "pending", message: revText, mediaItems,
          requestedAt: new Date().toISOString(), adminNotes: "", resolvedAt: null,
        }, ...prev]);
        setRevText("");
        setRevImages([]);
        setRevMsg("Revision request submitted. You'll be notified when it's addressed.");
      } else {
        setRevMsg(data.error || "Failed to submit.");
      }
    } catch { setRevMsg("Something went wrong."); }
    setRevSending(false);
    setTimeout(() => setRevMsg(""), 5000);
  }

  function handleReorder() {
    preloadReorder({
      packageId:     booking.packageId     || null,
      serviceIds:    booking.serviceIds    || [],
      addonIds:      booking.addonIds      || [],
      address:       booking.addressLine   || booking.address || "",
      city:          booking.city          || "",
      state:         booking.state         || "",
      zip:           booking.zip           || "",
      lat:           booking.lat           || null,
      lng:           booking.lng           || null,
      squareFootage: booking.squareFootage || "",
      propertyType:  booking.propertyType  || "residential",
      clientName:    booking.clientName    || "",
      clientEmail:   booking.clientEmail   || "",
      clientPhone:   booking.clientPhone   || "",
    });
    router.push(`/${slug}/book`);
  }

  function copy(text, key) {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  }

  // Build a standalone, print-ready invoice document and open the browser's
  // print dialog (→ "Save as PDF"). Uses the same reconciliation math as the
  // Invoice tab so the downloaded PDF always matches what's on screen.
  function downloadInvoice() {
    if (!invoice) return;
    const items    = invoice.lineItems || [];
    const itemsSum = items.reduce((s, it) => s + (Number.isFinite(it.amount) ? it.amount : 0), 0);
    const subtotal = itemsSum + (invoice.travelFee || 0);
    const expected = subtotal - (invoice.discount || 0);
    const adjustment = roundTo2(invoice.total - expected);
    const total   = invoice.total;
    const deposit = invoice.deposit;
    const paid    = invoice.paidInFull ? total
                    : (invoice.depositPaid ? deposit : 0) + (invoice.balancePaid ? (total - deposit) : 0);
    const outstanding = Math.max(0, roundTo2(total - paid));
    const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const money = (n) => esc(formatPrice(n));
    const brandName = branding?.name || "";
    const logo = branding?.logoUrl || "";
    const primary = branding?.primary || "#182537";
    const rows = [];
    if (items.length === 0) rows.push(`<tr><td colspan="2" style="color:#8491a3">No itemized services on record.</td></tr>`);
    items.forEach((it) => rows.push(`<tr><td>${esc(it.label)}</td><td class="r">${Number.isFinite(it.amount) ? money(it.amount) : "—"}</td></tr>`));
    if (invoice.travelFee > 0) rows.push(`<tr><td>Travel fee</td><td class="r">${money(invoice.travelFee)}</td></tr>`);
    if (invoice.discount > 0)  rows.push(`<tr><td>${esc(invoice.discountLabel || "Discount")}</td><td class="r" style="color:#15803d">−${money(invoice.discount)}</td></tr>`);
    if (Math.abs(adjustment) >= 0.01) rows.push(`<tr><td>Adjustment</td><td class="r">${adjustment < 0 ? "−" : ""}${money(Math.abs(adjustment))}</td></tr>`);

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Invoice — ${esc(booking.address)}</title>
<style>
  *{box-sizing:border-box}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#182537;margin:0;padding:40px;max-width:720px}
  .hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid ${esc(primary)};padding-bottom:18px;margin-bottom:24px}
  .hd img{max-height:52px;max-width:200px}
  .hd .bn{font-size:20px;font-weight:700;color:${esc(primary)}}
  h1{font-size:15px;letter-spacing:.14em;text-transform:uppercase;color:#8491a3;margin:0 0 4px}
  .addr{font-size:17px;font-weight:650;margin:0}
  .sub{font-size:13px;color:#64748b;margin:2px 0 0}
  table{width:100%;border-collapse:collapse;margin-top:10px}
  td{padding:9px 0;border-bottom:1px solid #eef2f6;font-size:14px}
  td.r{text-align:right;font-weight:600}
  tr.tot td{border-top:2px solid #182537;border-bottom:none;font-size:16px;font-weight:700;padding-top:12px}
  .pay{margin-top:26px}
  .pay .row{display:flex;justify-content:space-between;padding:7px 0;font-size:14px}
  .muted{color:#64748b}
  .foot{margin-top:34px;font-size:12px;color:#8491a3;border-top:1px solid #eef2f6;padding-top:14px}
  @media print{body{padding:0}}
</style></head><body>
  <div class="hd">
    <div>${logo ? `<img src="${esc(logo)}" alt="${esc(brandName)}">` : `<div class="bn">${esc(brandName)}</div>`}</div>
    <div style="text-align:right">
      <h1>Invoice</h1>
      <div class="sub">${esc(new Date().toLocaleDateString("en-US",{month:"long",day:"numeric",year:"numeric"}))}</div>
    </div>
  </div>
  <p class="addr">${esc(booking.address)}</p>
  <p class="sub">${booking.shootDate ? "Shoot " + esc(formatLocalDate(booking.shootDate)) : "Shoot date to be scheduled"}</p>
  <table><tbody>
    ${rows.join("")}
    <tr class="tot"><td>Total</td><td class="r">${money(total)}</td></tr>
  </tbody></table>
  <div class="pay">
    ${deposit > 0 ? `<div class="row"><span class="muted">Deposit</span><span>${money(deposit)} · ${invoice.depositPaid || invoice.paidInFull ? "Paid" : "Pending"}</span></div>` : ""}
    ${total > 0 ? `<div class="row"><span class="muted">Remaining balance</span><span>${money(deposit > 0 ? roundTo2(total - deposit) : total)} · ${invoice.balancePaid || invoice.paidInFull ? "Paid" : "Pending"}</span></div>` : ""}
    <div class="row" style="border-top:1px solid #eef2f6;margin-top:6px;padding-top:12px"><span class="muted">Total paid</span><b style="color:#15803d">${money(paid)}</b></div>
    ${outstanding > 0 ? `<div class="row"><span style="color:#8b641b;font-weight:600">Outstanding balance</span><b style="color:#8b641b">${money(outstanding)}</b></div>` : `<div class="row"><b style="color:#15803d">Paid in full</b></div>`}
  </div>
  <div class="foot">For payment questions, contact your photographer directly.${brandName ? " — " + esc(brandName) : ""}</div>
  <script>window.onload=function(){window.print();}</script>
</body></html>`;
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.open();
    w.document.write(html);
    w.document.close();
  }

  const mediaCount  = (gallery?.imageCount || 0) + (gallery?.videoCount || 0);
  const serviceCount = (booking.packageIds?.length || (booking.packageId ? 1 : 0))
                     + (booking.serviceIds?.length || 0) + (booking.addonIds?.length || 0);

  const pendingRevisions = revisions.filter((r) => r.status === "pending").length;
  const TABS = [
    { id: "overview",  label: "Overview" },
    { id: "media",     label: "Media", count: mediaCount || null },
    { id: "marketing", label: "Marketing" },
    ...(booking.totalPrice > 0 ? [{ id: "invoice", label: "Invoice" }] : []),
    ...(allowRevisions ? [{ id: "revisions", label: "Revisions", count: pendingRevisions || null }] : []),
  ];

  // ── A copyable link row ────────────────────────────────────────────────
  const LinkRow = ({ url, copyKey, label }) => (
    <div className="field" style={{ marginBottom: 12 }}>
      {label && <label>{label}</label>}
      <div className="copyrow">
        <input readOnly value={url} onFocus={(e) => e.target.select()} />
        <button className="button sm" onClick={() => copy(url, copyKey)}>{copied === copyKey ? "✓ Copied" : "Copy"}</button>
        <a className="button sm primary" href={url} target="_blank" rel="noopener noreferrer">Open ↗</a>
      </div>
    </div>
  );

  return (
    <>
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="detailhead">
        <div style={{ minWidth: 0 }}>
          <Link href={`/${slug}/agent?token=${token}`} className="backlink">← All listings</Link>
          <h1>{booking.address}</h1>
          <div className="detailsub">
            {booking.shootDate ? `Shoot ${formatLocalDate(booking.shootDate)}` : "Shoot date to be scheduled"}
            {serviceCount > 0 ? ` · ${serviceCount} item${serviceCount === 1 ? "" : "s"}` : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {listingStatus && <span className="statuspill"><span className="dot" style={{ background: branding.primary }} />{listingStatus}</span>}
          <span className={`status ${delivered ? "delivered" : ""}`}>
            <span className="dot" />{delivered ? "Media delivered" : "In progress"}
          </span>
        </div>
      </div>

      {/* ── Tabs ───────────────────────────────────────────────────────── */}
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? "active" : ""}`} onClick={() => { setTab(t.id); setMarketingView("hub"); }}>
            {t.label}{t.count ? <span className="tabcount">{t.count}</span> : null}
          </button>
        ))}
      </div>

      {/* ── OVERVIEW ───────────────────────────────────────────────────── */}
      {tab === "overview" && (
        <>
          <div className="split-70">
            {/* Cover + media summary + primary action */}
            <div className="panel" style={{ margin: 0 }}>
              <div className="hero">
                {coverUrl
                  ? <img src={coverUrl} alt={booking.address} />
                  : <svg width="40" height="40" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.3"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path strokeLinecap="round" strokeLinejoin="round" d="M21 15l-5-5L5 21" /></svg>}
                <div className="herometa">
                  <b>{delivered ? "Your media is ready" : "Media in progress"}</b>
                  <span>
                    {mediaCount > 0
                      ? `${gallery.imageCount} photo${gallery.imageCount === 1 ? "" : "s"}${gallery.videoCount > 0 ? ` · ${gallery.videoCount} video${gallery.videoCount === 1 ? "" : "s"}` : ""}`
                      : "You'll be notified the moment it's delivered."}
                  </span>
                </div>
              </div>
              <div className="pad krow" style={{ flexWrap: "wrap", gap: 10 }}>
                <div className="caption">
                  {delivered
                    ? (gallery?.unlocked ? "Downloads available in the gallery." : "Preview available — downloads unlock in the gallery.")
                    : "Your photos and videos are being edited."}
                </div>
                {galleryUrl && delivered
                  ? <a className="button primary" href={galleryUrl} target="_blank" rel="noopener noreferrer">View &amp; download media →</a>
                  : <button className="button" disabled>Awaiting delivery</button>}
              </div>
            </div>

            {/* Order details + reorder */}
            <div className="panel pad" style={{ margin: 0 }}>
              <div className="eyebrow" style={{ marginBottom: 12 }}>Order details</div>
              <div className="krow" style={{ padding: "8px 0", borderBottom: "1px solid #f0f3f6" }}>
                <span className="caption">Status</span>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>{delivered ? "Delivered" : "In progress"}</span>
              </div>
              <div className="krow" style={{ padding: "8px 0", borderBottom: "1px solid #f0f3f6" }}>
                <span className="caption">Shoot date</span>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>{booking.shootDate ? formatLocalDate(booking.shootDate) : "—"}</span>
              </div>
              <div className="krow" style={{ padding: "8px 0", borderBottom: "1px solid #f0f3f6" }}>
                <span className="caption">Items ordered</span>
                <span style={{ fontWeight: 600, fontSize: 13.5 }}>{serviceCount || "—"}</span>
              </div>
              {booking.totalPrice > 0 && (
                <div className="krow" style={{ padding: "8px 0" }}>
                  <span className="caption">Order total</span>
                  <span style={{ fontWeight: 600, fontSize: 13.5 }}>{formatPrice(invoice.total)}</span>
                </div>
              )}
              <button onClick={handleReorder} className="button ghost" style={{ width: "100%", marginTop: 14 }}>
                Reorder / use as template →
              </button>
            </div>
          </div>

          {/* Marketing shortcuts */}
          {(websiteLive || gallery?.matterportUrl || gallery?.videoUrl) && (
            <div style={{ marginTop: 16 }}>
              <div className="eyebrow" style={{ marginBottom: 10 }}>Marketing</div>
              <div className="cardgrid">
                {websiteLive && (
                  <a className="mcard" href={listingUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none", color: "inherit" }}>
                    <h4>Property website</h4>
                    <p>Share your branded single-property site with buyers.</p>
                    <span className="link">Open ↗</span>
                  </a>
                )}
                {websiteLive && (
                  <a className="mcard" href={brochureUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none", color: "inherit" }}>
                    <h4>Print brochure</h4>
                    <p>One-page, print-ready PDF with photos and details.</p>
                    <span className="link">Open ↗</span>
                  </a>
                )}
                {gallery?.matterportUrl && (
                  <a className="mcard" href={gallery.matterportUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none", color: "inherit" }}>
                    <h4>3D tour</h4>
                    <p>Interactive Matterport walkthrough.</p>
                    <span className="link">Open ↗</span>
                  </a>
                )}
                {gallery?.videoUrl && (
                  <a className="mcard" href={gallery.videoUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none", color: "inherit" }}>
                    <h4>Video tour</h4>
                    <p>Watch the cinematic walkthrough.</p>
                    <span className="link">Open ↗</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Property details */}
          {pw && (pw.beds || pw.baths || pw.sqft || pw.price) && (
            <div className="panel pad" style={{ marginTop: 16 }}>
              <div className="eyebrow" style={{ marginBottom: 12 }}>Property details</div>
              <div className="grid3">
                {pw.price && <div><div className="caption">Price</div><div style={{ fontWeight: 650, fontSize: 16 }}>{pw.price}</div></div>}
                {pw.beds  && <div><div className="caption">Beds</div><div style={{ fontWeight: 650, fontSize: 16 }}>{pw.beds}</div></div>}
                {pw.baths && <div><div className="caption">Baths</div><div style={{ fontWeight: 650, fontSize: 16 }}>{pw.baths}</div></div>}
                {pw.sqft  && <div><div className="caption">Sq Ft</div><div style={{ fontWeight: 650, fontSize: 16 }}>{Number(pw.sqft).toLocaleString()}</div></div>}
              </div>
              {pw.description && (
                <p className="muted" style={{ marginTop: 12 }}>{pw.description.slice(0, 300)}{pw.description.length > 300 ? "…" : ""}</p>
              )}
            </div>
          )}
        </>
      )}

      {/* ── MEDIA ──────────────────────────────────────────────────────── */}
      {tab === "media" && (
        <>
          <div className="panel pad krow" style={{ flexWrap: "wrap", gap: 12 }}>
            <div>
              <h3 className="sec" style={{ marginBottom: 4 }}>Media library</h3>
              <div className="caption">
                {gallery
                  ? <>{gallery.imageCount} photo{gallery.imageCount === 1 ? "" : "s"}{gallery.videoCount > 0 ? ` · ${gallery.videoCount} video${gallery.videoCount === 1 ? "" : "s"}` : ""} · {gallery.unlocked ? "Downloads unlocked" : "Preview only"}</>
                  : "No gallery has been created for this listing yet."}
              </div>
            </div>
            {galleryUrl && (
              <a className="button primary" href={galleryUrl} target="_blank" rel="noopener noreferrer">
                {gallery?.unlocked ? "Open gallery to download →" : "Open full gallery →"}
              </a>
            )}
          </div>

          {/* Thumbnail grid */}
          {(gallery?.images?.length || 0) > 0 ? (
            <div className="panel pad">
              <div className="caption" style={{ marginBottom: 12 }}>
                Tap a photo to preview. {gallery.unlocked ? "Full-resolution downloads are available in the gallery." : "Downloads unlock in the full gallery."}
              </div>
              <div className="photos">
                {gallery.images.map((img, i) => (
                  <button key={i} className="photo" type="button" onClick={() => setPreview(img.url)} title={img.name}>
                    {img.url && <img src={img.url} alt={img.name} loading="lazy" />}
                  </button>
                ))}
              </div>
              {gallery.imageCount > gallery.images.length && (
                <div className="caption" style={{ marginTop: 12 }}>
                  Showing {gallery.images.length} of {gallery.imageCount}. {galleryUrl && <a href={galleryUrl} target="_blank" rel="noopener noreferrer" className="link">See all in the gallery →</a>}
                </div>
              )}
            </div>
          ) : (
            <div className="panel pad">
              <div className="empty" style={{ padding: "30px 16px" }}>
                <div className="toolicon"><svg width="22" height="22" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.6"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path strokeLinecap="round" strokeLinejoin="round" d="M21 15l-5-5L5 21" /></svg></div>
                <h3>No photos yet</h3>
                <div className="caption">{delivered ? "This listing's photos aren't available here." : "Photos appear here once your shoot is edited and delivered."}</div>
              </div>
            </div>
          )}

          {/* Video / 3D tour */}
          {(gallery?.matterportUrl || gallery?.videoUrl) && (
            <div className="panel pad">
              <div className="eyebrow" style={{ marginBottom: 12 }}>Video &amp; virtual tour</div>
              {gallery.matterportUrl && (
                <div className="krow" style={{ padding: "10px 0", borderBottom: gallery.videoUrl ? "1px solid #f0f3f6" : "none" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>3D tour</div>
                    <div className="caption" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 320 }}>{gallery.matterportUrl}</div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                    <button className="button sm" onClick={() => copy(gallery.matterportUrl, "matterport")}>{copied === "matterport" ? "✓" : "Copy"}</button>
                    <a className="button sm primary" href={gallery.matterportUrl} target="_blank" rel="noopener noreferrer">Open ↗</a>
                  </div>
                </div>
              )}
              {gallery.videoUrl && (
                <div className="krow" style={{ padding: "10px 0" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>Video tour</div>
                    <div className="caption" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 320 }}>{gallery.videoUrl}</div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                    <button className="button sm" onClick={() => copy(gallery.videoUrl, "video")}>{copied === "video" ? "✓" : "Copy"}</button>
                    <a className="button sm primary" href={gallery.videoUrl} target="_blank" rel="noopener noreferrer">Open ↗</a>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* ── MARKETING (hub → website editor / brochure editor) ─────────── */}
      {tab === "marketing" && marketingView === "hub" && (
        <>
          {/* Two editors live under this tab as their own sub-pages */}
          <div className="cardgrid">
            {websiteLive && (
              <button className="mcard" type="button" onClick={() => setMarketingView("website")}
                style={{ textAlign: "left", cursor: "pointer", background: "transparent" }}>
                <h4>Property website</h4>
                <p>Edit your single-property site — price, status, description, colors, agent branding — with a live preview.</p>
                <span className="link">Open editor →</span>
              </button>
            )}
            <button className="mcard" type="button" onClick={() => setMarketingView("brochure")}
              style={{ textAlign: "left", cursor: "pointer", background: "transparent" }}>
              <h4>Brochure &amp; print</h4>
              <p>Choose your brochure photos and customize a print-ready postcard or flyer, then download a PDF.</p>
              <span className="link">Open editor →</span>
            </button>
          </div>

          {/* Quick share — view-only utilities, no editing */}
          {websiteLive && (
            <div className="panel pad" style={{ marginTop: 16 }}>
              <div className="eyebrow" style={{ marginBottom: 12 }}>Share your listing</div>
              <LinkRow url={listingUrl}   copyKey="url"       label="Branded (with your agent info)" />
              <LinkRow url={unbrandedUrl} copyKey="unbranded" label="Unbranded (agent use / MLS)" />
              <div className="divider" />
              <div className="krow" style={{ alignItems: "flex-start", gap: 20, flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 260px", minWidth: 0 }}>
                  <div className="eyebrow" style={{ marginBottom: 10 }}>Share</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {shareLinks.map((s) => (
                      <a key={s.key} className="button sm" href={s.href} target="_blank" rel="noopener noreferrer">{s.label}</a>
                    ))}
                    <button className="button sm" onClick={() => copy(listingUrl, "sharecopy")}>{copied === "sharecopy" ? "✓ Copied" : "Copy link"}</button>
                  </div>
                </div>
                <div style={{ textAlign: "center" }}>
                  <img src={qrUrl} alt="QR code" style={{ width: 104, height: 104, borderRadius: 10, border: "1px solid var(--border)" }} />
                  <div><a className="button sm" href={qrUrl} download="property-qr.png" style={{ marginTop: 8 }}>↓ QR code</a></div>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── MARKETING → PROPERTY WEBSITE EDITOR ────────────────────────── */}
      {tab === "marketing" && marketingView === "website" && websiteLive && (
        <>
          <button className="backlink" type="button" onClick={() => setMarketingView("hub")} style={{ marginBottom: 14 }}>← Marketing</button>
          <div className="split">
            {/* Live preview */}
            <div className="panel" style={{ margin: 0 }}>
              <div className="pad-sm krow" style={{ borderBottom: "1px solid var(--border)" }}>
                <div className="eyebrow">Live preview</div>
                <a className="link" href={listingUrl} target="_blank" rel="noopener noreferrer">Open full site ↗</a>
              </div>
              <div style={{ background: "#eef2f6" }}>
                <iframe
                  title="Property website preview"
                  src={listingUrl}
                  style={{ width: "100%", height: 560, border: 0, display: "block", background: "#fff" }}
                  loading="lazy"
                />
              </div>
            </div>

            {/* Editor */}
            <div>
              <div className="panel pad" style={{ marginBottom: 14 }}>
                <div className="eyebrow" style={{ marginBottom: 10 }}>Share your site</div>
                <LinkRow url={listingUrl} copyKey="pwurl" />
              </div>

              <ListingEditor
                slug={slug}
                token={token}
                bookingId={booking.id}
                pw={pw}
                primary={branding.primary}
                onSaved={(fields) => setPw((prev) => ({ ...prev, ...fields }))}
              />
            </div>
          </div>
        </>
      )}

      {/* ── MARKETING → BROCHURE & PRINT EDITOR ────────────────────────── */}
      {tab === "marketing" && marketingView === "brochure" && (
        <>
          <button className="backlink" type="button" onClick={() => setMarketingView("hub")} style={{ marginBottom: 14 }}>← Marketing</button>

          {/* Step 1 — pick the photos (drives the brochure + postcard/flyer covers live) */}
          <div className="panel pad">
            <div className="eyebrow" style={{ marginBottom: 6 }}>Brochure photos</div>
            <div className="caption" style={{ marginBottom: 12 }}>
              Choose which photos appear on your print pieces and in what order. The first photo becomes the cover — your selection updates the designs below instantly.
            </div>
            {(gallery?.images?.length || 0) > 0 ? (
              <>
                <BrochureImagePicker
                  photos={(gallery.images || []).map((m) => ({ key: m.key, url: m.url }))}
                  selectedKeys={brochureKeys}
                  onChange={setBrochureKeys}
                  accent={branding.primary}
                />
                <div className="krow" style={{ justifyContent: "flex-start", gap: 12, marginTop: 14 }}>
                  <button onClick={saveBrochurePhotos} disabled={savingBrochure} className="button primary">
                    {savingBrochure ? "Saving…" : "Save brochure photos"}
                  </button>
                  {brochureMsg && <span className="caption" style={{ color: brochureMsg.includes("saved") ? "#15803d" : "#dc2626" }}>{brochureMsg}</span>}
                </div>
              </>
            ) : (
              <div className="caption">Your photos will appear here to choose from once your shoot is delivered. You can still customize and download the designs below.</div>
            )}
          </div>

          {/* Step 2 — the one-page branded brochure */}
          {websiteLive && (
            <div className="panel pad">
              <div className="eyebrow" style={{ marginBottom: 8 }}>One-page brochure</div>
              <div className="caption" style={{ marginBottom: 12 }}>A print-ready PDF with your photos, property details, and agent info.</div>
              <a className="button primary" href={brochureUrl} target="_blank" rel="noopener noreferrer">Open brochure PDF →</a>
            </div>
          )}

          {/* Step 3 — postcards & flyers studio */}
          <div className="panel pad">
            <div className="eyebrow" style={{ marginBottom: 6 }}>Postcards &amp; flyers</div>
            <div className="caption" style={{ marginBottom: 16 }}>Pick a design, customize the details, and download a print-ready PDF.</div>
            <PrintStudio
              pw={pw}
              address={booking.address}
              photos={studioPhotos}
              qrUrl={websiteLive ? qrUrl : ""}
              websiteUrl={listingUrl}
              primary={branding.primary}
              accent={branding.accent}
            />
          </div>
        </>
      )}

      {/* ── INVOICE ────────────────────────────────────────────────────── */}
      {tab === "invoice" && invoice && (() => {
        const items   = invoice.lineItems || [];
        const itemsSum = items.reduce((s, it) => s + (Number.isFinite(it.amount) ? it.amount : 0), 0);
        const subtotal = itemsSum + (invoice.travelFee || 0);
        const expected = subtotal - (invoice.discount || 0);
        const adjustment = roundTo2(invoice.total - expected);
        const total   = invoice.total;
        const deposit = invoice.deposit;
        const paid    = invoice.paidInFull ? total
                        : (invoice.depositPaid ? deposit : 0) + (invoice.balancePaid ? (total - deposit) : 0);
        const outstanding = Math.max(0, roundTo2(total - paid));
        const PayBadge = ({ on }) => (
          <span className="status" style={{ background: on ? "#e8f5ee" : "#fff4df", color: on ? "#23764e" : "#8b641b" }}>
            {on ? "Paid" : "Pending"}
          </span>
        );
        return (
          <>
            <div className="panel pad">
              <div className="krow" style={{ marginBottom: 12, alignItems: "center" }}>
                <div className="eyebrow">Services</div>
                <button className="button sm" onClick={downloadInvoice}>↓ Download PDF</button>
              </div>
              <table className="inv">
                <tbody>
                  {items.length === 0 && (
                    <tr><td colSpan={2} className="caption">No itemized services on record.</td></tr>
                  )}
                  {items.map((it, i) => (
                    <tr key={i}>
                      <td>{it.label}</td>
                      <td className="r" style={{ color: Number.isFinite(it.amount) ? "#182537" : "#9aa9bb", fontWeight: Number.isFinite(it.amount) ? 600 : 400 }}>
                        {Number.isFinite(it.amount) ? formatPrice(it.amount) : "—"}
                      </td>
                    </tr>
                  ))}
                  {invoice.travelFee > 0 && (
                    <tr className="sub"><td>Travel fee</td><td className="r">{formatPrice(invoice.travelFee)}</td></tr>
                  )}
                  {invoice.discount > 0 && (
                    <tr className="sub"><td>{invoice.discountLabel}</td><td className="r" style={{ color: "#15803d" }}>−{formatPrice(invoice.discount)}</td></tr>
                  )}
                  {Math.abs(adjustment) >= 0.01 && (
                    <tr className="sub"><td>Adjustment</td><td className="r">{adjustment < 0 ? "−" : ""}{formatPrice(Math.abs(adjustment))}</td></tr>
                  )}
                  <tr className="tot"><td>Total</td><td className="r">{formatPrice(total)}</td></tr>
                </tbody>
              </table>
            </div>

            <div className="panel pad">
              <div className="eyebrow" style={{ marginBottom: 14 }}>Payment status</div>
              {deposit > 0 && (
                <div className="krow" style={{ padding: "8px 0" }}>
                  <span className="caption">Deposit</span>
                  <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <b style={{ fontSize: 14 }}>{formatPrice(deposit)}</b>
                    <PayBadge on={invoice.depositPaid || invoice.paidInFull} />
                  </span>
                </div>
              )}
              {total > 0 && (
                <div className="krow" style={{ padding: "8px 0" }}>
                  <span className="caption">Remaining balance</span>
                  <span style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <b style={{ fontSize: 14 }}>{formatPrice(deposit > 0 ? roundTo2(total - deposit) : total)}</b>
                    <PayBadge on={invoice.balancePaid || invoice.paidInFull} />
                  </span>
                </div>
              )}
              <div className="divider" />
              <div className="krow" style={{ padding: "4px 0" }}>
                <span className="caption">Total paid</span>
                <b style={{ fontSize: 14, color: "#15803d" }}>{formatPrice(paid)}</b>
              </div>
              {outstanding > 0 && (
                <div className="krow" style={{ padding: "4px 0" }}>
                  <span style={{ color: "#8b641b", fontWeight: 600, fontSize: 13.5 }}>Outstanding balance</span>
                  <b style={{ fontSize: 14, color: "#8b641b" }}>{formatPrice(outstanding)}</b>
                </div>
              )}
              {outstanding === 0 && total > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: 7, color: "#15803d", fontWeight: 650, fontSize: 13.5, marginTop: 4 }}>
                  <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                  Paid in full
                </div>
              )}
            </div>

            <p className="caption">For payment questions, contact your photographer directly.</p>
          </>
        );
      })()}

      {/* ── REVISIONS ──────────────────────────────────────────────────── */}
      {tab === "revisions" && allowRevisions && (
        <>
          <div className="panel pad">
            <div className="eyebrow" style={{ marginBottom: 12 }}>Submit a revision request</div>
            <div className="field">
              <textarea rows={4} value={revText} onChange={(e) => setRevText(e.target.value)}
                placeholder="Describe what needs to be changed or re-shot…" />
            </div>

            {(gallery?.images || []).length > 0 && (
              <div className="field">
                <label>
                  Tag the photos this applies to <span style={{ color: "#8491a3", fontWeight: 400 }}>(optional)</span>
                  {revImages.length > 0 && <span style={{ color: branding.primary, marginLeft: 6 }}>· {revImages.length} selected</span>}
                </label>
                <div className="photos" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(84px,1fr))", maxHeight: 220, overflowY: "auto" }}>
                  {gallery.images.map((img, i) => {
                    const sel = revImages.includes(img.url);
                    return (
                      <button key={i} type="button" className={`photo ${sel ? "sel" : ""}`} title={img.name}
                        onClick={() => setRevImages((p) => sel ? p.filter((u) => u !== img.url) : [...p, img.url])}>
                        {img.url && <img src={img.url} alt={img.name} loading="lazy" />}
                        {sel && (
                          <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", background: branding.primary + "55" }}>
                            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="#fff" strokeWidth="3"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {revMsg && <p className="caption" style={{ color: revMsg.includes("submitted") ? "#15803d" : "#dc2626", marginBottom: 12 }}>{revMsg}</p>}
            <button onClick={submitRevision} disabled={revSending || !revText.trim()} className="button primary">
              {revSending ? "Submitting…" : "Submit request"}
            </button>
          </div>

          {revisions.length > 0 ? (
            <div>
              <div className="eyebrow" style={{ margin: "4px 0 12px" }}>Previous requests</div>
              {revisions.map((r) => {
                const st = REVISION_STATUS[r.status] || { label: r.status, bg: "#f1f3f5", fg: "#64748b" };
                return (
                  <div key={r.id} className="panel pad-sm">
                    <div className="krow" style={{ marginBottom: 8 }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span className="status" style={{ background: st.bg, color: st.fg }}>{st.label}</span>
                        {r.requestedAt && <span className="caption">{new Date(r.requestedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span>}
                      </span>
                      {r.status === "pending" && (
                        <button className="link" style={{ color: "#8491a3" }}
                          onClick={async () => {
                            const res = await fetch(`/api/${slug}/agent/revision/${r.id}`, {
                              method:  "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body:    JSON.stringify({ token, status: "cancelled" }),
                            });
                            if (res.ok) setRevisions((prev) => prev.map((x) => x.id === r.id ? { ...x, status: "cancelled" } : x));
                          }}>
                          Cancel request
                        </button>
                      )}
                    </div>
                    <p style={{ fontSize: 14, margin: 0 }}>{r.message}</p>
                    {r.adminNotes && (
                      <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid #f0f3f6" }}>
                        <div className="caption" style={{ marginBottom: 2 }}>Response</div>
                        <p className="muted" style={{ margin: 0 }}>{r.adminNotes}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="empty">
              <div className="toolicon"><svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg></div>
              <h3>No revision requests yet</h3>
            </div>
          )}
        </>
      )}

      {/* ── Lightbox ───────────────────────────────────────────────────── */}
      {preview && (
        <div onClick={() => setPreview(null)}
          style={{ position: "fixed", inset: 0, zIndex: 3000, background: "rgba(12,18,28,.86)", display: "grid", placeItems: "center", padding: 24 }}>
          <img src={preview} alt="Preview" style={{ maxWidth: "100%", maxHeight: "100%", borderRadius: 10, boxShadow: "0 20px 60px rgba(0,0,0,.5)" }} />
          <button onClick={() => setPreview(null)} aria-label="Close"
            style={{ position: "fixed", top: 18, right: 22, width: 40, height: 40, borderRadius: 999, border: 0, background: "rgba(255,255,255,.15)", color: "#fff", fontSize: 22, lineHeight: 1 }}>×</button>
        </div>
      )}
    </>
  );
}
