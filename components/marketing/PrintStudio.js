"use client";

import { useMemo, useState } from "react";
import { LISTING_STATUSES } from "@/lib/listingFields";

/*
  PrintStudio — self-service print marketing for agents.
  3 postcard designs (6×4") + 4 flyer/brochure designs (8.5×11"), each live-
  editable, exported to PDF via the browser's print dialog ("Save as PDF").

  Every template is built with CSS *container query units* (cqw/cqh) so the
  exact same markup renders correctly at ~300px on screen AND at full physical
  size when printed — true WYSIWYG, no PDF library needed.
*/

const TEMPLATES = [
  { id: "pc-just-listed", kind: "postcard", name: "Just Listed",  w: 6,   h: 4,    desc: "Bold photo + info bar" },
  { id: "pc-split",       kind: "postcard", name: "Split",        w: 6,   h: 4,    desc: "Photo left, details right" },
  { id: "pc-overlay",     kind: "postcard", name: "Overlay",      w: 6,   h: 4,    desc: "Full-bleed with text" },
  { id: "fl-brochure",    kind: "flyer",    name: "Brochure",     w: 8.5, h: 11,   desc: "Luxury serif layout" },
  { id: "fl-classic",     kind: "flyer",    name: "Classic",      w: 8.5, h: 11,   desc: "Hero + photo strip" },
  { id: "fl-grid",        kind: "flyer",    name: "Gallery Grid", w: 8.5, h: 11,   desc: "Photo grid + rail" },
  { id: "fl-editorial",   kind: "flyer",    name: "Editorial",    w: 8.5, h: 11,   desc: "Big type, features" },
];

export default function PrintStudio({ pw = {}, address = "", photos = [], qrUrl = "", websiteUrl = "", primary = "#3486cf", accent = "#c9a96e" }) {
  const [tplId, setTplId] = useState(TEMPLATES[3].id); // default to the Brochure
  const tpl = TEMPLATES.find((t) => t.id === tplId) || TEMPLATES[0];

  const [data, setData] = useState({
    headline: pw.customName || "Just Listed",
    status:   pw.status || "For Sale",
    price:    pw.price || "",
    beds:     pw.beds || "",
    baths:    pw.baths || "",
    sqft:     pw.sqft || "",
    lotAcres: pw.lotAcres || "",
    parking:  pw.parking || "",
    address:  address || [pw.address, pw.city, pw.state].filter(Boolean).join(", "),
    description: pw.description || "",
    agentName:   pw.agentName || "",
    agentPhone:  pw.agentPhone || "",
    agentEmail:  pw.agentEmail || "",
    agentBrokerage: pw.agentBrokerage || "",
  });
  const features = Array.isArray(pw.features) ? pw.features.filter(Boolean).slice(0, 8) : [];
  const set = (k, v) => setData((d) => ({ ...d, [k]: v }));

  function download() {
    // Print dialog → "Save as PDF" (or a real printer). Print CSS below isolates
    // the template at its physical size.
    window.print();
  }

  const pageStyle = `@media print {
    html, body { background:#fff !important; margin:0 !important; padding:0 !important; }
    body * { visibility: hidden !important; }
    .ncm-print-root, .ncm-print-root * { visibility: visible !important; }
    .ncm-print-root { position: fixed !important; left:0; top:0; margin:0 !important; box-shadow:none !important; border:0 !important;
      width:${tpl.w}in !important; height:${tpl.h}in !important; aspect-ratio:auto !important; border-radius:0 !important; }
    @page { size: ${tpl.w}in ${tpl.h}in; margin: 0; }
  }`;

  const inputCls = "w-full text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#3486cf]/25";
  const sqftFmt = data.sqft ? Number(String(data.sqft).replace(/[^0-9.]/g, "")).toLocaleString() : "";

  const tplData = { ...data, sqftFmt, features, photos, qrUrl, websiteUrl, primary, accent, agentPhoto: pw.agentPhoto || "", agentLogoUrl: pw.agentLogoUrl || "" };

  return (
    <div>
      <style dangerouslySetInnerHTML={{ __html: pageStyle }} />

      {/* Template picker */}
      <div className="mb-4">
        {photos.length === 0 && (
          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
            No photos selected yet — choose your brochure photos above and the cover will fill in automatically. You can still customize and download a design.
          </p>
        )}
        <p className="text-[11px] text-gray-400 uppercase tracking-wide mb-2 font-medium">Postcards (6×4")</p>
        <div className="grid grid-cols-3 gap-2 mb-3">
          {TEMPLATES.filter((t) => t.kind === "postcard").map((t) => (
            <TemplateChip key={t.id} t={t} active={t.id === tplId} onClick={() => setTplId(t.id)} primary={primary} cover={photos[0] || null} />
          ))}
        </div>
        <p className="text-[11px] text-gray-400 uppercase tracking-wide mb-2 font-medium">Flyers / Brochures (8.5×11")</p>
        <div className="grid grid-cols-3 gap-2">
          {TEMPLATES.filter((t) => t.kind === "flyer").map((t) => (
            <TemplateChip key={t.id} t={t} active={t.id === tplId} onClick={() => setTplId(t.id)} primary={primary} cover={photos[0] || null} />
          ))}
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-5">
        {/* Editor */}
        <div className="space-y-3 order-2 md:order-1">
          <div className="grid grid-cols-2 gap-3">
            <Field full label="Headline"><input className={inputCls} value={data.headline} onChange={(e) => set("headline", e.target.value)} /></Field>
            <Field label="Status">
              <select className={inputCls} value={data.status} onChange={(e) => set("status", e.target.value)}>
                <option value="">—</option>
                {LISTING_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="Price"><input className={inputCls} value={data.price} onChange={(e) => set("price", e.target.value)} placeholder="$1,250,000" /></Field>
            <Field label="Beds"><input className={inputCls} value={data.beds} onChange={(e) => set("beds", e.target.value)} /></Field>
            <Field label="Baths"><input className={inputCls} value={data.baths} onChange={(e) => set("baths", e.target.value)} /></Field>
            <Field label="Sq Ft"><input className={inputCls} value={data.sqft} onChange={(e) => set("sqft", e.target.value)} /></Field>
            <Field label="Lot size"><input className={inputCls} value={data.lotAcres} onChange={(e) => set("lotAcres", e.target.value)} placeholder="0.25 acres" /></Field>
            <Field label="Parking"><input className={inputCls} value={data.parking} onChange={(e) => set("parking", e.target.value)} placeholder="2-car garage" /></Field>
            <Field full label="Address"><input className={inputCls} value={data.address} onChange={(e) => set("address", e.target.value)} /></Field>
          </div>
          <Field label="Description"><textarea rows={3} className={`${inputCls} resize-none`} value={data.description} onChange={(e) => set("description", e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Agent name"><input className={inputCls} value={data.agentName} onChange={(e) => set("agentName", e.target.value)} /></Field>
            <Field label="Brokerage"><input className={inputCls} value={data.agentBrokerage} onChange={(e) => set("agentBrokerage", e.target.value)} /></Field>
            <Field label="Phone"><input className={inputCls} value={data.agentPhone} onChange={(e) => set("agentPhone", e.target.value)} /></Field>
            <Field label="Email"><input className={inputCls} value={data.agentEmail} onChange={(e) => set("agentEmail", e.target.value)} /></Field>
          </div>

          <button onClick={download}
            className="w-full text-sm font-semibold px-5 py-2.5 rounded-lg text-white transition-opacity hover:opacity-90"
            style={{ background: primary }}>
            ↓ Download PDF
          </button>
          <p className="text-xs text-gray-400 leading-snug">
            Opens your print dialog — choose <strong>Save as PDF</strong> as the destination, or print directly. Set margins to “None” for a full-bleed result.
          </p>
        </div>

        {/* Live preview — this same element is what prints */}
        <div className="order-1 md:order-2">
          <div className="sticky top-4">
            <div className="bg-gray-100 rounded-xl p-3 overflow-auto">
              <div className="mx-auto shadow-lg ncm-print-root bg-white"
                style={{ width: "100%", maxWidth: tpl.kind === "postcard" ? 460 : 360, aspectRatio: `${tpl.w}/${tpl.h}`, containerType: "size", overflow: "hidden" }}>
                <Template id={tpl.id} d={tplData} />
              </div>
            </div>
            <p className="text-center text-xs text-gray-400 mt-2">{tpl.name} · {tpl.w}×{tpl.h}" preview</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function TemplateChip({ t, active, onClick, primary, cover }) {
  return (
    <button onClick={onClick}
      className={`rounded-lg border-2 p-2 text-left transition-colors ${active ? "bg-gray-50" : "border-gray-200 hover:border-gray-300"}`}
      style={active ? { borderColor: primary } : undefined}>
      <div className="rounded bg-gray-100 mb-1.5 w-full flex items-center justify-center text-gray-300 overflow-hidden"
        style={{ aspectRatio: `${t.w}/${t.h}` }}>
        {cover
          ? <img src={cover} alt="" className="w-full h-full" style={{ objectFit: "cover" }} loading="lazy" />
          : <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M4 6h16M4 6a2 2 0 00-2 2v10a2 2 0 002 2h16a2 2 0 002-2V8a2 2 0 00-2-2" /></svg>}
      </div>
      <p className="text-[11px] font-semibold text-gray-700 leading-tight">{t.name}</p>
      <p className="text-[10px] text-gray-400 leading-tight">{t.desc}</p>
    </button>
  );
}

function Field({ label, full, children }) {
  return (
    <div className={full ? "col-span-2" : ""}>
      <label className="block text-xs font-medium text-gray-500 mb-1">{label}</label>
      {children}
    </div>
  );
}

/* ── Templates ─────────────────────────────────────────────────────────── */
// All units are container-query units so the markup scales from preview to the
// physical print size identically.

const ph = (d, i) => d.photos?.[i] || null;

function Stat({ v, label, sz = 2.4 }) {
  if (!v) return null;
  return (
    <div style={{ textAlign: "center" }}>
      <div style={{ fontSize: `${sz}cqw`, fontWeight: 700, lineHeight: 1 }}>{v}</div>
      <div style={{ fontSize: `${sz * 0.42}cqw`, letterSpacing: ".08em", textTransform: "uppercase", opacity: 0.6, marginTop: ".3cqw" }}>{label}</div>
    </div>
  );
}

function Template({ id, d }) {
  const P = d.primary;
  const img = (src, style) =>
    src ? <img src={src} alt="" style={{ objectFit: "cover", width: "100%", height: "100%", ...style }} />
        : <div style={{ width: "100%", height: "100%", background: "#e9edf1" }} />;

  switch (id) {
    /* ───── POSTCARDS (landscape 6×4) ───── */
    case "pc-just-listed":
      return (
        <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", fontFamily: "Georgia, serif", color: "#1a1a1a" }}>
          <div style={{ flex: 1, position: "relative" }}>
            {img(ph(d, 0))}
            <div style={{ position: "absolute", top: "4cqw", left: "4cqw", background: P, color: "#fff", padding: "1.4cqw 3cqw", fontSize: "3.4cqw", fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase", fontFamily: "Arial, sans-serif" }}>{d.status || "Just Listed"}</div>
          </div>
          <div style={{ padding: "3cqw 4cqw", background: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontSize: "4.6cqw", fontWeight: 700, lineHeight: 1.05 }}>{d.price || d.headline}</div>
              <div style={{ fontSize: "2.5cqw", opacity: 0.7, marginTop: ".6cqw" }}>{d.address}</div>
            </div>
            <div style={{ display: "flex", gap: "3.5cqw", fontFamily: "Arial, sans-serif" }}>
              <Stat v={d.beds} label="Beds" sz={3.4} /><Stat v={d.baths} label="Baths" sz={3.4} /><Stat v={d.sqftFmt} label="Sq Ft" sz={3.4} />
            </div>
          </div>
          <AgentBar d={d} h={9} />
        </div>
      );

    case "pc-split":
      return (
        <div style={{ width: "100%", height: "100%", display: "flex", fontFamily: "Arial, sans-serif", color: "#1a1a1a" }}>
          <div style={{ width: "52%", position: "relative" }}>{img(ph(d, 0))}</div>
          <div style={{ width: "48%", padding: "4cqw", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#fff" }}>
            <div>
              <div style={{ fontSize: "2.6cqw", color: P, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase" }}>{d.status || "For Sale"}</div>
              <div style={{ fontSize: "4.4cqw", fontWeight: 800, lineHeight: 1.05, margin: ".8cqw 0", fontFamily: "Georgia, serif" }}>{d.headline}</div>
              <div style={{ fontSize: "4.8cqw", fontWeight: 800, color: P }}>{d.price}</div>
              <div style={{ fontSize: "2.3cqw", opacity: 0.7, marginTop: "1cqw" }}>{d.address}</div>
            </div>
            <div style={{ display: "flex", gap: "3cqw", margin: "2cqw 0" }}>
              <Stat v={d.beds} label="Beds" sz={3} /><Stat v={d.baths} label="Baths" sz={3} /><Stat v={d.sqftFmt} label="Sq Ft" sz={3} />
            </div>
            <AgentBlock d={d} />
          </div>
        </div>
      );

    case "pc-overlay":
      return (
        <div style={{ width: "100%", height: "100%", position: "relative", fontFamily: "Arial, sans-serif", color: "#fff" }}>
          {img(ph(d, 0))}
          <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to top, rgba(0,0,0,.82) 10%, rgba(0,0,0,.1) 55%)" }} />
          <div style={{ position: "absolute", top: "4cqw", left: "4cqw", background: P, padding: "1.2cqw 2.6cqw", fontSize: "2.8cqw", fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase" }}>{d.status || "Just Listed"}</div>
          <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, padding: "4cqw" }}>
            <div style={{ fontSize: "5.4cqw", fontWeight: 800, fontFamily: "Georgia, serif", lineHeight: 1.03 }}>{d.price || d.headline}</div>
            <div style={{ fontSize: "2.6cqw", opacity: 0.9, margin: ".8cqw 0 1.6cqw" }}>{d.address}</div>
            <div style={{ display: "flex", gap: "4cqw", alignItems: "flex-end", justifyContent: "space-between" }}>
              <div style={{ display: "flex", gap: "4cqw" }}>
                <Stat v={d.beds} label="Beds" sz={3.2} /><Stat v={d.baths} label="Baths" sz={3.2} /><Stat v={d.sqftFmt} label="Sq Ft" sz={3.2} />
              </div>
              <div style={{ textAlign: "right", fontSize: "2.3cqw", lineHeight: 1.3 }}>
                <div style={{ fontWeight: 700 }}>{d.agentName}</div>
                <div style={{ opacity: 0.85 }}>{d.agentPhone}</div>
              </div>
            </div>
          </div>
        </div>
      );

    /* ───── FLYERS (portrait 8.5×11) ───── */
    // The original luxury brochure layout agents asked to keep: Cormorant-style
    // serif, warm paper, ink = primary, gold = accent, hero + title band + stat
    // row + description + features + 2-photo grid + agent block with QR.
    case "fl-brochure": {
      const INK = P;
      const GOLD = d.accent || "#c9a96e";
      const PAPER = "#FBFAF7";
      const metaStats = [
        { v: d.beds, label: "Bedrooms" },
        { v: d.baths, label: "Bathrooms" },
        { v: d.sqftFmt, label: "Sq Ft" },
        { v: d.lotAcres, label: "Lot" },
        { v: d.parking, label: "Parking" },
      ].filter((s) => s.v);
      return (
        <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", fontFamily: "'Cormorant Garamond', Georgia, serif", color: INK, background: PAPER }}>
          {/* Hero */}
          <div style={{ height: "40%", position: "relative" }}>
            {img(ph(d, 0))}
            <div style={{ position: "absolute", top: "3.5cqw", left: "3.5cqw", background: GOLD, color: "#fff", padding: "1.2cqw 3cqw", fontSize: "2.4cqw", fontWeight: 600, letterSpacing: ".18em", textTransform: "uppercase", fontFamily: "'Jost', Arial, sans-serif" }}>
              {d.status || "For Sale"}
            </div>
          </div>
          {/* Title band */}
          <div style={{ textAlign: "center", padding: "3.5cqw 6cqw 2cqw" }}>
            <div style={{ width: "10cqw", height: "0.35cqw", background: GOLD, margin: "0 auto 2cqw" }} />
            <div style={{ fontSize: "6cqw", fontWeight: 600, lineHeight: 1.02, letterSpacing: ".01em" }}>{d.headline}</div>
            <div style={{ fontSize: "2.7cqw", opacity: 0.6, marginTop: "1cqw", fontFamily: "'Jost', Arial, sans-serif", letterSpacing: ".04em" }}>{d.address}</div>
            {d.price && <div style={{ fontSize: "4.8cqw", fontWeight: 600, color: GOLD, marginTop: "1.2cqw" }}>{d.price}</div>}
          </div>
          {/* Stat row */}
          {metaStats.length > 0 && (
            <div style={{ display: "flex", justifyContent: "center", gap: "6cqw", padding: "1cqw 5cqw 2.5cqw", borderBottom: `0.25cqw solid ${GOLD}33`, fontFamily: "'Jost', Arial, sans-serif" }}>
              {metaStats.map((s, i) => (
                <div key={i} style={{ textAlign: "center" }}>
                  <div style={{ fontSize: "3.6cqw", fontWeight: 600 }}>{s.v}</div>
                  <div style={{ fontSize: "1.7cqw", letterSpacing: ".12em", textTransform: "uppercase", opacity: 0.55, marginTop: ".4cqw" }}>{s.label}</div>
                </div>
              ))}
            </div>
          )}
          {/* Description + features */}
          <div style={{ padding: "3cqw 6cqw", flex: 1, display: "flex", gap: "5cqw" }}>
            <div style={{ flex: 1.5, fontSize: "2.5cqw", lineHeight: 1.6, opacity: 0.85 }}>{d.description?.slice(0, 460)}</div>
            {d.features?.length > 0 && (
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: "2cqw", fontWeight: 600, letterSpacing: ".14em", textTransform: "uppercase", color: GOLD, marginBottom: "1.4cqw", fontFamily: "'Jost', Arial, sans-serif" }}>Features</div>
                {d.features.slice(0, 7).map((f, i) => (
                  <div key={i} style={{ fontSize: "2.3cqw", display: "flex", gap: "1.2cqw", marginBottom: "1cqw", lineHeight: 1.3 }}>
                    <span style={{ color: GOLD }}>◆</span><span style={{ opacity: 0.85 }}>{f}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {/* 2-photo grid */}
          <div style={{ display: "flex", height: "16%", gap: "0.5cqw", padding: "0 6cqw 2cqw" }}>
            <div style={{ flex: 1, position: "relative" }}>{img(ph(d, 1))}</div>
            <div style={{ flex: 1, position: "relative" }}>{img(ph(d, 2))}</div>
          </div>
          {/* Agent block */}
          <div style={{ background: INK, color: "#fff", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "2.6cqw 6cqw", fontFamily: "'Jost', Arial, sans-serif" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "3cqw" }}>
              {d.agentPhoto && <img src={d.agentPhoto} alt="" style={{ width: "10cqw", height: "10cqw", borderRadius: "50%", objectFit: "cover", border: `0.3cqw solid ${GOLD}` }} />}
              <div>
                <div style={{ fontSize: "3cqw", fontWeight: 600 }}>{d.agentName || "Your Name"}</div>
                <div style={{ fontSize: "2.1cqw", opacity: 0.75 }}>{d.agentBrokerage}</div>
                <div style={{ fontSize: "2.1cqw", opacity: 0.9, marginTop: ".4cqw" }}>{[d.agentPhone, d.agentEmail].filter(Boolean).join("  ·  ")}</div>
              </div>
            </div>
            {d.qrUrl && <img src={d.qrUrl} alt="" style={{ height: "9cqw", width: "9cqw", borderRadius: "1cqw", background: "#fff", padding: "0.6cqw" }} />}
          </div>
        </div>
      );
    }

    case "fl-classic":
      return (
        <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", fontFamily: "Georgia, serif", color: "#1a1a1a", background: "#fff" }}>
          <div style={{ padding: "4cqw 5cqw 2.5cqw", textAlign: "center" }}>
            <div style={{ fontSize: "2.4cqw", color: P, fontWeight: 700, letterSpacing: ".14em", textTransform: "uppercase", fontFamily: "Arial, sans-serif" }}>{d.status || "For Sale"}</div>
            <div style={{ fontSize: "5.4cqw", fontWeight: 800, lineHeight: 1.05, margin: "1cqw 0 .5cqw" }}>{d.headline}</div>
            <div style={{ fontSize: "2.6cqw", opacity: 0.65, fontFamily: "Arial, sans-serif" }}>{d.address}</div>
          </div>
          <div style={{ height: "42%", position: "relative" }}>{img(ph(d, 0))}</div>
          <div style={{ display: "flex", height: "13%" }}>
            <div style={{ flex: 1, borderRight: "0.4cqw solid #fff" }}>{img(ph(d, 1))}</div>
            <div style={{ flex: 1, borderRight: "0.4cqw solid #fff" }}>{img(ph(d, 2))}</div>
            <div style={{ flex: 1 }}>{img(ph(d, 3))}</div>
          </div>
          <div style={{ padding: "3cqw 5cqw", display: "flex", justifyContent: "space-around", background: P, color: "#fff", fontFamily: "Arial, sans-serif" }}>
            <Stat v={d.price} label="Price" sz={4} /><Stat v={d.beds} label="Beds" sz={4} /><Stat v={d.baths} label="Baths" sz={4} /><Stat v={d.sqftFmt} label="Sq Ft" sz={4} />
          </div>
          <div style={{ padding: "3cqw 5cqw", flex: 1, fontSize: "2.5cqw", lineHeight: 1.5, opacity: 0.85 }}>
            {d.description?.slice(0, 480)}
          </div>
          <AgentBar d={d} h={12} />
        </div>
      );

    case "fl-grid":
      return (
        <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", fontFamily: "Arial, sans-serif", color: "#1a1a1a", background: "#fff" }}>
          <div style={{ padding: "4cqw 5cqw", background: "#111", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
            <div>
              <div style={{ fontSize: "2.4cqw", color: "#fff", opacity: 0.7, letterSpacing: ".12em", textTransform: "uppercase" }}>{d.status || "For Sale"}</div>
              <div style={{ fontSize: "5cqw", fontWeight: 800, fontFamily: "Georgia, serif", lineHeight: 1.05, marginTop: ".6cqw" }}>{d.headline}</div>
            </div>
            <div style={{ fontSize: "5cqw", fontWeight: 800, color: P }}>{d.price}</div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5cqw", height: "46%", background: "#fff" }}>
            {[0, 1, 2, 3].map((i) => <div key={i} style={{ position: "relative" }}>{img(ph(d, i))}</div>)}
          </div>
          <div style={{ padding: "3cqw 5cqw", display: "flex", justifyContent: "space-around", borderBottom: "0.3cqw solid #eee" }}>
            <Stat v={d.beds} label="Beds" sz={3.8} /><Stat v={d.baths} label="Baths" sz={3.8} /><Stat v={d.sqftFmt} label="Sq Ft" sz={3.8} /><Stat v={d.address?.split(",")[0]} label="Location" sz={3.8} />
          </div>
          <div style={{ padding: "3cqw 5cqw", flex: 1 }}>
            <div style={{ fontSize: "2.5cqw", lineHeight: 1.5, opacity: 0.85 }}>{d.description?.slice(0, 360)}</div>
            {d.features?.length > 0 && (
              <div style={{ marginTop: "2.5cqw", display: "grid", gridTemplateColumns: "1fr 1fr", gap: ".8cqw 3cqw" }}>
                {d.features.slice(0, 6).map((f, i) => (
                  <div key={i} style={{ fontSize: "2.3cqw", display: "flex", gap: "1.2cqw", alignItems: "flex-start" }}>
                    <span style={{ color: P, fontWeight: 800 }}>›</span><span style={{ opacity: 0.85 }}>{f}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <AgentBar d={d} h={12} />
        </div>
      );

    case "fl-editorial":
      return (
        <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", fontFamily: "Georgia, serif", color: "#1a1a1a", background: "#fff" }}>
          <div style={{ height: "48%", position: "relative" }}>
            {img(ph(d, 0))}
            <div style={{ position: "absolute", bottom: 0, left: 0, background: "#fff", padding: "2cqw 4cqw 2cqw 5cqw", fontSize: "2.4cqw", color: P, fontWeight: 700, letterSpacing: ".1em", textTransform: "uppercase", fontFamily: "Arial, sans-serif" }}>{d.status || "For Sale"}</div>
          </div>
          <div style={{ padding: "4cqw 5cqw 2cqw" }}>
            <div style={{ fontSize: "6.4cqw", fontWeight: 800, lineHeight: 1.02 }}>{d.headline}</div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: "1.5cqw" }}>
              <div style={{ fontSize: "2.6cqw", opacity: 0.65, fontFamily: "Arial, sans-serif" }}>{d.address}</div>
              <div style={{ fontSize: "5cqw", fontWeight: 800, color: P }}>{d.price}</div>
            </div>
          </div>
          <div style={{ padding: "0 5cqw 2cqw", display: "flex", gap: "6cqw", fontFamily: "Arial, sans-serif", borderBottom: "0.3cqw solid #eee", paddingBottom: "3cqw" }}>
            <Stat v={d.beds} label="Beds" sz={4} /><Stat v={d.baths} label="Baths" sz={4} /><Stat v={d.sqftFmt} label="Sq Ft" sz={4} />
          </div>
          <div style={{ padding: "3cqw 5cqw", flex: 1, display: "flex", gap: "5cqw" }}>
            <div style={{ flex: 1.4, fontSize: "2.5cqw", lineHeight: 1.55, opacity: 0.85 }}>{d.description?.slice(0, 520)}</div>
            {d.features?.length > 0 && (
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: "2.2cqw", fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: P, marginBottom: "1.4cqw", fontFamily: "Arial, sans-serif" }}>Features</div>
                {d.features.slice(0, 7).map((f, i) => (
                  <div key={i} style={{ fontSize: "2.3cqw", display: "flex", gap: "1.2cqw", marginBottom: ".9cqw" }}>
                    <span style={{ color: P }}>•</span><span style={{ opacity: 0.85 }}>{f}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <AgentBar d={d} h={13} />
        </div>
      );

    default:
      return null;
  }
}

// Agent footer bar (with optional QR)
function AgentBar({ d, h = 11 }) {
  const P = d.primary;
  return (
    <div style={{ height: `${h}%`, minHeight: `${h}%`, background: "#111", color: "#fff", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 5cqw", fontFamily: "Arial, sans-serif" }}>
      <div>
        <div style={{ fontSize: "3cqw", fontWeight: 700 }}>{d.agentName || "Your Name"}</div>
        <div style={{ fontSize: "2.2cqw", opacity: 0.75 }}>{d.agentBrokerage}</div>
        <div style={{ fontSize: "2.2cqw", opacity: 0.9, marginTop: ".4cqw" }}>
          {[d.agentPhone, d.agentEmail].filter(Boolean).join("  ·  ")}
        </div>
      </div>
      {d.qrUrl && <img src={d.qrUrl} alt="" style={{ height: "72%", aspectRatio: "1", borderRadius: "1cqw", background: "#fff", padding: "0.6cqw" }} />}
    </div>
  );
}

// Compact agent block (for the split postcard)
function AgentBlock({ d }) {
  return (
    <div style={{ borderTop: "0.4cqw solid #eee", paddingTop: "2cqw" }}>
      <div style={{ fontSize: "2.8cqw", fontWeight: 700 }}>{d.agentName || "Your Name"}</div>
      <div style={{ fontSize: "2.1cqw", opacity: 0.7 }}>{d.agentBrokerage}</div>
      <div style={{ fontSize: "2.1cqw", opacity: 0.85, marginTop: ".4cqw" }}>{d.agentPhone}</div>
      <div style={{ fontSize: "2.1cqw", opacity: 0.85 }}>{d.agentEmail}</div>
    </div>
  );
}
