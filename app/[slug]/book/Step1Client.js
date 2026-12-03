"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useBookingStore } from "@/store/bookingStore";
import StepProgress from "@/components/booking/StepProgress";
import { RichText, stripMarkdown } from "@/components/RichText";
import {
  getSqftTier, getItemPrice, getFromPrice, SQFT_TIERS, getMeasurementUnitLabel,
  calculateTenantPrice, calculateDeposit, depositLabel, formatPrice,
} from "@/lib/catalogUtils";
import { bookingAnalytics } from "@/lib/bookingAnalytics";

// ─── Product Lightbox (detail modal) ────────────────────────────────────────────
function ProductLightbox({ item, images, price, services, onClose }) {
  const [idx, setIdx] = useState(0);
  const includeNames = item.includeNames?.length
    ? item.includeNames
    : (item.includes || []).map((s) => services?.find((sv) => sv.id === s)?.name).filter(Boolean);
  useEffect(() => {
    function onKey(e) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setIdx((i) => (i + 1) % images.length);
      if (e.key === "ArrowLeft")  setIdx((i) => (i - 1 + images.length) % images.length);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [images.length, onClose]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60" onClick={onClose} style={{ backdropFilter: "blur(3px)" }}>
      <div className="relative bg-white rounded-[22px] shadow-2xl w-full max-w-xl max-h-[88vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        {images.length > 0 && (
          <div className="relative">
            <div className="h-64 overflow-hidden rounded-t-[22px] bg-gray-100">
              <img src={images[idx]} alt={item.name} className="w-full h-full object-cover" />
            </div>
            {images.length > 1 && (
              <>
                <button onClick={() => setIdx((i) => (i - 1 + images.length) % images.length)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/40 text-white flex items-center justify-center hover:bg-black/60">‹</button>
                <button onClick={() => setIdx((i) => (i + 1) % images.length)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/40 text-white flex items-center justify-center hover:bg-black/60">›</button>
              </>
            )}
          </div>
        )}
        <div className="p-6">
          <div className="flex items-start justify-between gap-4 mb-2">
            <h2 className="text-2xl font-extrabold text-[#181B20]">{item.name}</h2>
            <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">×</button>
          </div>
          {price && <p className="text-2xl font-extrabold text-[#181B20] mb-3">{price}</p>}
          {item.description && <RichText text={item.description} className="text-[#3C4046] leading-relaxed mb-4" />}
          {includeNames.length > 0 && (
            <div className="mb-2">
              <p className="text-[11px] font-extrabold text-gray-400 uppercase tracking-wider mb-2">What&apos;s included</p>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {includeNames.map((name, i) => (
                  <li key={i} className="flex items-center gap-2 text-sm text-[#3C4046]">
                    <span className="font-bold" style={{ color: "#A8843F" }}>✓</span>{name}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const TIER_LABELS = Object.fromEntries(SQFT_TIERS.map((t) => [t.name, t.label]));

const ITEM_IMAGES = {
  essentials:           "https://novacoastmedia.com/wp-content/uploads/2025/07/Photo-work-05.jpg",
  prime:                "https://novacoastmedia.com/wp-content/uploads/2025/09/Photo-012.jpg",
  signature:            "https://novacoastmedia.com/wp-content/uploads/2025/09/ucarecjdn-copy.jpg",
  classicDaytime:       "https://novacoastmedia.com/wp-content/uploads/2024/09/Portfolio-59.jpg",
  luxuryDaytime:        "https://novacoastmedia.com/wp-content/uploads/2026/02/Altered-Photo-25-copy.jpg",
  drone:                "https://novacoastmedia.com/wp-content/uploads/2026/01/Standard-Real-Estate-Video-2-copy.jpg",
  realTwilight:         "https://novacoastmedia.com/wp-content/uploads/2026/01/1-web-or-mls-Photo-124.jpg",
  premiumCinematicVideo:"https://novacoastmedia.com/wp-content/uploads/2025/09/Video.jpg",
  luxuryCinematicVideo: "https://novacoastmedia.com/wp-content/uploads/2026/03/1-web-or-mls-Photo-124-copy.jpg",
  socialReel:           "https://novacoastmedia.com/wp-content/uploads/2025/06/Social-Media-Reel-Real-Estate-copy.jpg",
  matterport:           "https://novacoastmedia.com/wp-content/uploads/2025/06/mp_realestate-dollhouse-copy.jpg",
  zillow3d:             "https://novacoastmedia.com/wp-content/uploads/2025/06/fg.jpg",
};

// Stage 2 of 4 — Services. Scoped to .bkg. --brand maps to the tenant's primary
// color so selected states + the CTA stay on-brand.
const BKG_CSS = `
.bkg{ --ink:#181B20; --ink-2:#23262D; --gold:#C9A96E; --gold-dark:#A8843F; --gold-soft:#F7F0E2;
  --muted:#6B7075; --muted-2:#9CA0A6; --line:#E9E7E1; --line-2:#DEDBD2; --sage-dark:#4A6446; --sage-soft:#ECF1EA;
  --clay:#BC6B4A; --clay-soft:#F8EDE7; --r:18px; --brand:var(--color-primary,#181B20);
  --shadow:0 1px 2px rgba(24,27,32,0.04),0 8px 24px -10px rgba(24,27,32,0.10);
  --shadow-lg:0 24px 60px -22px rgba(24,27,32,0.22);
  color:var(--ink); }
.bkg *{box-sizing:border-box;}
.bkg .shell{max-width:1320px;margin:0 auto;padding:16px 36px 120px;display:grid;grid-template-columns:1fr 336px;gap:48px;align-items:start;}
.bkg .eyebrow{display:inline-block;font-size:11.5px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:var(--gold-dark);background:var(--gold-soft);padding:6px 13px;border-radius:99px;margin-bottom:16px;}
.bkg .head h1{font-size:33px;font-weight:800;line-height:1.08;letter-spacing:-0.03em;max-width:580px;color:var(--ink);}
.bkg .head p{color:var(--muted);font-size:16px;margin-top:12px;max-width:560px;line-height:1.6;}
.bkg .sqftchip{font-size:12px;color:var(--muted);border:1px solid var(--line-2);background:#fff;border-radius:99px;padding:7px 13px;cursor:pointer;white-space:nowrap;}
.bkg .sqftchip:hover{border-color:var(--ink);color:var(--ink);}
/* segmented control */
.bkg .segctl{display:inline-flex;background:#F1EFEA;border-radius:12px;padding:4px;margin-top:22px;gap:4px;}
.bkg .segctl button{border:none;background:none;font-size:13.5px;font-weight:700;color:var(--muted);padding:8px 18px;border-radius:9px;cursor:pointer;transition:all .14s;}
.bkg .segctl button.on{background:#fff;color:var(--ink);box-shadow:var(--shadow);}
.bkg .block{margin-top:34px;}
.bkg .block.first{margin-top:26px;}
.bkg .section-label{display:flex;align-items:center;gap:14px;margin-bottom:22px;}
.bkg .section-label h2{font-size:20px;font-weight:800;letter-spacing:-0.02em;}
.bkg .section-label s{text-decoration:none;font-size:12.5px;color:var(--muted);}
.bkg .section-label .c{flex:1;height:1px;background:var(--line);}
/* packages — balanced grid driven by data-count so 4 cards never leave an
   isolated 4th in a 3-col row */
.bkg .pkgs{display:grid;grid-template-columns:repeat(auto-fit,minmax(216px,1fr));gap:22px;align-items:stretch;}
@media(min-width:1021px){
  .bkg .pkgs[data-count="2"]{grid-template-columns:repeat(2,1fr);}
  .bkg .pkgs[data-count="3"]{grid-template-columns:repeat(3,1fr);}
  .bkg .pkgs[data-count="4"]{grid-template-columns:repeat(4,1fr);}
}
@media(min-width:641px) and (max-width:1020px){
  .bkg .pkgs{grid-template-columns:repeat(2,1fr);}
}
.bkg .pkg{position:relative;border:1.5px solid var(--line-2);background:#fff;border-radius:var(--r);padding:24px 22px;display:flex;flex-direction:column;transition:all .16s;box-shadow:var(--shadow);}
.bkg .pkg:hover{border-color:var(--gold);}
.bkg .pkg.on{border-color:var(--brand);border-width:2px;box-shadow:var(--shadow-lg);}
.bkg .pkg.featured{background:#FFFDF8;border-color:var(--gold);}
.bkg .pkg.featured.on{border-color:var(--brand);}
.bkg .pkg .ribbon{position:absolute;top:-11px;left:50%;transform:translateX(-50%);background:var(--gold);color:#2A2008;font-size:10.5px;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;padding:5px 13px;border-radius:99px;white-space:nowrap;box-shadow:var(--shadow);}
.bkg .pthumb{border-radius:12px;aspect-ratio:16/9;margin-bottom:13px;overflow:hidden;background:#EFEBE4;position:relative;}
.bkg .pthumb img{width:100%;height:100%;object-fit:cover;display:block;}
.bkg .pthumb.ph{background:linear-gradient(135deg,#F4F1EA,#EAE4D8);display:flex;align-items:center;justify-content:center;}
.bkg .pthumb.ph span{font-size:30px;font-weight:800;color:var(--gold-dark);opacity:.5;letter-spacing:-.02em;}
.bkg .pkg .pn{font-size:17px;font-weight:800;line-height:1.25;min-height:2.5em;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.bkg .pkg .tg{font-size:12.5px;color:var(--muted);line-height:1.5;margin-top:4px;white-space:pre-line;}
.bkg .pkg .price{display:flex;align-items:baseline;gap:7px;margin:8px 0 6px;}
.bkg .pkg .cardspacer{flex:1;min-height:6px;}
.bkg .pkg .price b{font-size:24px;font-weight:800;letter-spacing:-0.03em;color:var(--ink);}
.bkg .save{display:inline-flex;font-size:11px;font-weight:700;color:var(--sage-dark);background:var(--sage-soft);padding:3px 9px;border-radius:99px;align-self:flex-start;margin:0 0 12px;}
.bkg .svc .sb,.bkg .uprow .ab{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.bkg .pkg .tg{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;height:4.5em;}
.bkg h1,.bkg h2,.bkg .pn,.bkg .sn,.bkg .anm,.bkg .ap,.bkg .sp,.bkg .summary h3,.bkg .totrow .v,.bkg .mbar .ml b{color:var(--ink);}
.bkg .pkg ul{list-style:none;padding:0;margin:2px 0 14px;display:flex;flex-direction:column;gap:7px;}
.bkg .pkg li{font-size:12.6px;display:flex;gap:8px;color:#3C4046;line-height:1.4;}
.bkg .pkg li svg{width:14px;height:14px;flex-shrink:0;margin-top:1px;color:var(--gold-dark);}
.bkg .pkg li.more{color:var(--muted);font-weight:600;padding-left:22px;}
.bkg .detlink{background:#fff;border:1.3px solid var(--line-2);border-radius:9px;font-size:12px;font-weight:600;color:var(--gold-dark);display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:8px 12px;margin-bottom:10px;align-self:flex-start;cursor:pointer;transition:all .14s;}
.bkg .detlink:hover{border-color:var(--gold);background:var(--gold-soft);}
.bkg .detlink svg{width:14px;height:14px;}
.bkg .selbtn{height:43px;border-radius:11px;border:1.5px solid var(--line-2);background:#fff;font-size:13.5px;font-weight:700;color:var(--ink);display:flex;align-items:center;justify-content:center;gap:7px;cursor:pointer;transition:all .14s;}
.bkg .pkg:hover .selbtn{border-color:var(--brand);}
.bkg .pkg.on .selbtn{background:var(--brand);border-color:var(--brand);color:#fff;}
.bkg .selbtn svg{width:15px;height:15px;}
.bkg .uphead{margin-bottom:18px;}
.bkg .uphead h2{font-size:20px;font-weight:800;letter-spacing:-0.02em;}
.bkg .uphead p{font-size:14px;color:var(--muted);margin-top:6px;max-width:560px;line-height:1.55;}
.bkg .uprows{display:flex;flex-direction:column;gap:12px;}
.bkg .uprow{display:flex;align-items:center;gap:14px;padding:15px 18px;border:1.5px solid var(--line-2);background:#fff;border-radius:13px;transition:all .14s;text-align:left;width:100%;cursor:pointer;}
.bkg .uprow:hover{border-color:var(--gold);}
.bkg .uprow.on{border-color:var(--brand);background:#FCFBF8;}
.bkg .uprow .box{width:20px;height:20px;border-radius:6px;border:1.8px solid var(--line-2);flex-shrink:0;display:flex;align-items:center;justify-content:center;background:#fff;}
.bkg .uprow .box svg{width:12px;height:12px;color:#fff;opacity:0;}
.bkg .uprow.on .box{background:var(--brand);border-color:var(--brand);}
.bkg .uprow.on .box svg{opacity:1;}
.bkg .uprow .umini{width:58px;height:44px;border-radius:9px;flex-shrink:0;overflow:hidden;background:#EFEBE4;}
.bkg .uprow .umini img{width:100%;height:100%;object-fit:cover;}
.bkg .uprow .mid{flex:1;min-width:0;}
.bkg .uprow .anm{font-size:13.6px;font-weight:700;}
.bkg .uprow .ab{font-size:11.8px;color:var(--muted);line-height:1.4;margin-top:2px;}
.bkg .detbtn{background:#fff;border:1.3px solid var(--line-2);border-radius:8px;padding:5px 10px;margin-top:7px;font-size:11.5px;font-weight:600;color:var(--gold-dark);display:inline-flex;align-items:center;gap:5px;cursor:pointer;transition:all .14s;align-self:flex-start;}
.bkg .detbtn:hover{border-color:var(--gold);background:var(--gold-soft);}
.bkg .detbtn svg{width:13px;height:13px;}
.bkg .svc .foot .detbtn{margin-top:0;}
.bkg .uprow .ap{font-size:13.5px;font-weight:800;white-space:nowrap;flex-shrink:0;}
.bkg .uprow .ap s{text-decoration:none;font-size:10.5px;font-weight:500;color:var(--muted-2);}
.bkg .svcs{display:grid;grid-template-columns:1fr 1fr;gap:13px;}
.bkg .svc{border:1.5px solid var(--line-2);background:#fff;border-radius:var(--r);overflow:hidden;transition:all .16s;box-shadow:var(--shadow);display:flex;flex-direction:column;cursor:pointer;}
.bkg .svc:hover{border-color:var(--gold);}
.bkg .svc.on{border-color:var(--brand);border-width:2px;}
.bkg .svc .sthumb{aspect-ratio:16/9;background:#EFEBE4;overflow:hidden;}
.bkg .svc .sthumb img{width:100%;height:100%;object-fit:cover;}
.bkg .svc .meta{padding:14px 16px 15px;display:flex;flex-direction:column;flex:1;}
.bkg .svc .top{display:flex;align-items:baseline;justify-content:space-between;gap:10px;}
.bkg .svc .sn{font-size:15px;font-weight:800;flex:1;min-width:0;}
.bkg .svc .sp{font-size:15px;font-weight:800;white-space:nowrap;}
.bkg .svc .sb{font-size:12.5px;color:var(--muted);margin-top:4px;line-height:1.45;flex:1;}
.bkg .svc .foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:13px;}
.bkg .addbtn{height:36px;padding:0 15px;border-radius:10px;border:1.5px solid var(--ink);background:#fff;font-size:13px;font-weight:700;color:var(--ink);display:inline-flex;align-items:center;gap:6px;cursor:pointer;}
.bkg .svc.on .addbtn{background:var(--brand);border-color:var(--brand);color:#fff;}
.bkg .ret{display:flex;align-items:center;gap:13px;padding:13px 15px;border:1.5px solid var(--line-2);background:#fff;border-radius:13px;cursor:pointer;width:100%;text-align:left;}
.bkg .ret.on{border-color:var(--brand);background:#FCFBF8;}
.bkg .ret .box{width:20px;height:20px;border-radius:6px;border:1.8px solid var(--line-2);flex-shrink:0;display:flex;align-items:center;justify-content:center;background:#fff;}
.bkg .ret .box svg{width:12px;height:12px;color:#fff;opacity:0;}
.bkg .ret.on .box{background:var(--brand);border-color:var(--brand);color:#fff;}
.bkg .ret.on .box svg{opacity:1;}
.bkg .summary{position:sticky;top:18px;background:#fff;border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow);overflow:hidden;}
.bkg .summary .sh{padding:17px 20px 14px;border-bottom:1px solid var(--line);}
.bkg .summary .sh h3{font-size:15px;font-weight:800;}
.bkg .summary .sh p{font-size:12px;color:var(--muted);margin-top:2px;}
.bkg .summary .sbody{padding:15px 20px;}
.bkg .sline{display:flex;justify-content:space-between;gap:12px;font-size:13.5px;padding:6px 0;}
.bkg .sline .l{color:#3C4046;}
.bkg .sline .l em{font-style:normal;font-size:10.5px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:var(--muted-2);display:block;margin-bottom:1px;}
.bkg .sline .v{font-weight:700;white-space:nowrap;}
.bkg .sdiv{height:1px;background:var(--line);margin:9px 0;}
.bkg .empty{font-size:12.5px;color:var(--muted-2);padding:8px 0 12px;line-height:1.55;}
.bkg .totrow{display:flex;justify-content:space-between;align-items:baseline;padding:5px 0 2px;}
.bkg .totrow .l{font-size:14px;font-weight:700;}
.bkg .totrow .v{font-size:22px;font-weight:800;letter-spacing:-0.02em;}
.bkg .deposit{background:#F8F7F4;border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-top:13px;}
.bkg .deposit .d1{display:flex;justify-content:space-between;align-items:baseline;}
.bkg .deposit .d1 .l{font-size:13px;font-weight:700;}
.bkg .deposit .d1 .v{font-size:18px;font-weight:800;color:var(--gold-dark);}
.bkg .deposit .d2{display:flex;justify-content:space-between;font-size:11.5px;color:var(--muted);margin-top:5px;}
.bkg .cta{display:flex;width:100%;height:50px;border:none;border-radius:13px;background:var(--brand);color:#fff;font-size:15px;font-weight:700;margin-top:15px;align-items:center;justify-content:center;gap:8px;cursor:pointer;transition:all .15s;}
.bkg .cta:hover{filter:brightness(0.94);transform:translateY(-1px);}
.bkg .cta:disabled{opacity:.4;cursor:not-allowed;transform:none;}
.bkg .cta svg{width:16px;height:16px;}
.bkg .trust{display:flex;flex-direction:column;gap:7px;margin-top:13px;}
.bkg .trust .t{display:flex;gap:8px;align-items:flex-start;font-size:11.6px;color:var(--muted);}
.bkg .trust .t svg{width:13px;height:13px;color:var(--sage-dark);flex-shrink:0;margin-top:1px;}
.bkg .mbar{position:fixed;left:0;right:0;bottom:0;z-index:60;display:none;align-items:center;gap:14px;background:rgba(255,255,255,0.96);backdrop-filter:blur(14px);border-top:1px solid var(--line);box-shadow:0 -8px 30px -16px rgba(24,27,32,0.2);padding:11px 18px;}
.bkg .mbar .ml{flex:1;min-width:0;}
.bkg .mbar .ml b{font-size:21px;font-weight:800;letter-spacing:-0.02em;}
.bkg .mbar .ml s{text-decoration:none;font-size:11.5px;color:var(--muted);display:block;margin-top:1px;}
.bkg .mbar .ml s em{font-style:normal;font-weight:700;color:var(--gold-dark);}
.bkg .mbar .mcta{height:48px;padding:0 22px;border:none;border-radius:12px;background:var(--brand);color:#fff;font-size:14.5px;font-weight:700;white-space:nowrap;display:flex;align-items:center;gap:7px;cursor:pointer;}
.bkg .mbar .mcta:disabled{opacity:.4;}
@media(max-width:1020px){
  .bkg .shell{grid-template-columns:1fr;padding-bottom:104px;}
  .bkg .summary{position:static;}
  .bkg .svcs{grid-template-columns:1fr;}
  .bkg .mbar{display:flex;}
}
@media(max-width:560px){ .bkg .shell{padding:12px 18px 104px;} }
`;

const CHECK = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>;
const ARROW = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
const INFO = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" /></svg>;

export default function TenantBookStep1Client({ slug: slugProp, tenantId, tenantName, catalog: catalogProp = null, form: formProp = null }) {
  const router = useRouter();
  const store = useBookingStore();
  const {
    packageIds, serviceIds, addonIds, retainerIds, squareFootage, travelFee,
    itemOptions, setItemOption,
    togglePackage, toggleService, toggleAddon, toggleRetainer,
    hasSelections, setTenant, setForm, nextStep, prevStep, bookingSteps, setPricing,
  } = store;

  const slug = slugProp || store.tenantSlug;

  // Services can render two ways:
  //  • as the ENTRY stage (a form that disabled Property) — the server passes
  //    catalog + form, and we initialize the store here.
  //  • after Property — no server props; we client-fetch the catalog using the
  //    active form slug held in the store (so form category filtering survives).
  const [catalog, setCatalog] = useState(catalogProp);
  const isEntry = !!catalogProp;

  // NOTE: every hook must run on every render. These two live here (above the
  // `if (!catalog)` loading return below) so the hook order stays identical
  // before and after the catalog fetch resolves — otherwise React throws
  // "Rendered more hooks than during the previous render" and the whole flow
  // crashes to the global error screen.
  const [lightboxItem, setLightboxItem] = useState(null);
  const [view, setView] = useState("packages");

  useEffect(() => {
    if (isEntry) {
      setTenant(slugProp, tenantId, tenantName);
      setForm(formProp?.slug || null, formProp || null);
      bookingAnalytics.bookingStarted({ tenantId, form: formProp?.slug || null });
      return;
    }
    // Fetch the catalog for the active form (or whole catalog).
    const fs = store.formSlug;
    fetch(`/api/tenant-public/${slug}/catalog${fs ? `?form=${encodeURIComponent(fs)}` : ""}`)
      .then((r) => r.json())
      .then((data) => setCatalog(data))
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const form = isEntry ? formProp : (catalog?.form || store.formConfig || null);

  if (!catalog) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <span className="w-6 h-6 border-2 border-gray-200 border-t-gray-500 rounded-full animate-spin" />
      </div>
    );
  }

  const pricingConfig = catalog.pricingConfig || {};
  const pricingMode   = pricingConfig.mode || "sqft";
  const needsSize     = pricingMode !== "flat";
  const unitLabel     = getMeasurementUnitLabel(pricingConfig);
  const isMetric      = pricingConfig.unit === "sqm";
  const customLabel   = (pricingConfig.customGateLabel || "value").toLowerCase();

  // Square footage now arrives from the Property stage. When it's present we show
  // exact tier pricing; when it's absent (a form that turned the gate off) we
  // show "From $…" (lowest-tier) prices and confirm the exact total at checkout.
  const sqft    = squareFootage;
  const hasSqft = needsSize && String(sqft ?? "").trim() !== "";
  const fromMode = needsSize && !hasSqft; // show "From" pricing
  const tier    = getSqftTier(hasSqft ? sqft : 0, pricingConfig);

  const { packages = [], services = [], addons = [] } = catalog;

  function getImages(item) {
    if (item.mediaUrls?.length) return item.mediaUrls.filter((u) => u && !u.match(/\.(mp4|mov|webm)$/i));
    const fallback = ITEM_IMAGES[item.id];
    return fallback ? [fallback] : [];
  }
  function openDetails(item) {
    setLightboxItem({ item, images: getImages(item), price: displayPrice(item) });
  }

  const anyPkgImages = packages.some((p) => getImages(p)[0]);
  const anySvcImages = services.some((s) => getImages(s)[0]);

  const fmt = (n) => formatPrice(Number(n || 0));
  function optIndex(item) { return itemOptions?.[item.id] ?? 0; }
  function priceOf(item) {
    if (item.quantityOptions?.length) return getItemPrice(item, tier, optIndex(item));
    if (hasSqft) return getItemPrice(item, tier);
    if (fromMode) return getFromPrice(item, pricingConfig);
    return Number(item.price || 0); // flat pricing
  }
  function displayPrice(item) {
    const p = priceOf(item);
    if (!p) return "";
    return (fromMode && !item.quantityOptions?.length) ? `From ${fmt(p)}` : fmt(p);
  }

  function QtyOptionSelect({ item }) {
    if (!item.quantityOptions?.length) return null;
    return (
      <select
        value={optIndex(item)}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => { e.stopPropagation(); setItemOption(item.id, Number(e.target.value)); }}
        style={{
          marginTop: 8, width: "100%", padding: "9px 11px", borderRadius: 10,
          border: "1px solid var(--line, #e2e5ea)", background: "#fff",
          fontSize: 13.5, fontWeight: 600, color: "#0F172A", cursor: "pointer",
        }}
      >
        {item.quantityOptions.map((o, i) => (
          <option key={i} value={i}>{o.label} — {fmt(o.price)}</option>
        ))}
      </select>
    );
  }

  const tierObj   = (pricingConfig.tiers?.length ? pricingConfig.tiers : SQFT_TIERS).find((t) => t.name === tier);
  const tierLabel = hasSqft && tier && pricingMode === "sqft"
    ? (tierObj?.label
        || (isMetric && tierObj ? `to ${(tierObj.max || 0).toLocaleString()} ${unitLabel}` : (TIER_LABELS[tier] || "")))
    : "";

  function short(text, n = 96) {
    const t = stripMarkdown(text).replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, "") + "…" : t;
  }
  function savingsFor(pk) {
    const ala = (pk.includes || []).reduce((sum, sid) => {
      const s = services.find((x) => x.id === sid);
      return sum + (s ? priceOf(s) : 0);
    }, 0);
    return ala - priceOf(pk);
  }

  // Single-select helper — packages are mutually exclusive; selecting one fires
  // package_selected analytics.
  function selectPackage(pk) {
    togglePackage(pk.id);
    if (!packageIds.includes(pk.id)) bookingAnalytics.packageSelected({ id: pk.id, amount: priceOf(pk) });
  }
  function selectService(s) {
    toggleService(s.id);
    if (!serviceIds.includes(s.id)) bookingAnalytics.serviceSelected({ id: s.id, amount: priceOf(s) });
  }
  function selectAddon(a) {
    toggleAddon(a.id);
    if (!addonIds.includes(a.id)) bookingAnalytics.addonsSelected({ ids: [...addonIds, a.id] });
  }

  // Add-ons are revealed ONLY after a package/service is selected, and are never
  // preselected. Strictly the add-ons assigned (via showWith) to the selection.
  const selectedIds = new Set([...packageIds, ...serviceIds]);
  const recommendedAddons = selectedIds.size
    ? addons.filter((a) => Array.isArray(a.showWith) && a.showWith.some((id) => selectedIds.has(id)))
    : [];
  const activeRetainers = (catalog.retainers || []).filter((r) => r.active !== false);
  const showSavings = catalog.bookingConfig?.showSavings !== false;
  const trustLines = Array.isArray(catalog.bookingConfig?.trustBadges)
    ? catalog.bookingConfig.trustBadges.filter((t) => t && t.trim())
    : ["Secure checkout — only a deposit is due today"];

  // Live quote.
  const quote = hasSqft
    ? calculateTenantPrice(packageIds, serviceIds, addonIds, travelFee, catalog, sqft, itemOptions)
    : (() => {
        const sumSel = (arr, ids) => arr.filter((x) => ids.includes(x.id)).reduce((s, x) => s + priceOf(x), 0);
        const base = sumSel(packages, packageIds) + sumSel(services, serviceIds);
        const addonTotal = sumSel(addons, addonIds);
        const subtotal = base + addonTotal + travelFee;
        const deposit = calculateDeposit(subtotal, catalog.bookingConfig?.deposit);
        return { base, addonTotal, travelFee, subtotal, deposit, balance: subtotal - deposit, tier: null };
      })();
  const hasAny = packageIds.length + serviceIds.length + addonIds.length > 0;

  function buildLines() {
    const lines = [];
    packages.filter((p) => packageIds.includes(p.id)).forEach((p) => lines.push({ kind: "package", name: p.name, amount: priceOf(p) }));
    services.filter((s) => serviceIds.includes(s.id)).forEach((s) => lines.push({ kind: "service", name: s.name, amount: priceOf(s) }));
    addons.filter((a) => addonIds.includes(a.id)).forEach((a) => lines.push({ kind: "addon", name: a.name, amount: priceOf(a) }));
    return lines;
  }

  function goContinue() {
    if (!hasSelections()) return;
    setPricing(quote);
    router.push(nextStep("services"));
  }

  const lines = buildLines();

  // CTA label = whichever stage actually comes next for this form.
  const steps = bookingSteps();
  const nextName = steps[steps.indexOf("services") + 1];
  const continueLabel = nextName === "schedule" ? "Continue to Scheduling" : "Continue to Checkout";

  const svcAsCards = packages.length === 0 && services.length > 0;
  const showPackages = view === "packages" && packages.length > 0;
  const showServices = view === "services" || svcAsCards;

  // ── Summary (shared desktop + mobile) ──────────────────────────────────
  const SummaryInner = () => (
    <div className="summary">
      <div className="sh"><h3>Your shoot</h3><p>{depositLabel(pricingConfig?.deposit || catalog.bookingConfig?.deposit) === "Pay in full" ? "Pay in full at checkout." : "Only a deposit is due today."}</p></div>
      <div className="sbody">
        {!hasAny ? (
          <div className="empty">Choose a package to start your booking — or switch to “Individual Services” above.</div>
        ) : (
          <div>
            {lines.map((l, i) => (
              <div className="sline" key={i}>
                <span className="l">{l.kind !== "package" && <em>{l.kind === "addon" ? "Upgrade" : "Service"}</em>}{l.name}</span>
                <span className="v">{l.kind === "package" ? "" : "+"}{fmt(l.amount)}</span>
              </div>
            ))}
          </div>
        )}
        <div className="sdiv" />
        <div className="totrow"><span className="l">Total</span><span className="v">{fmt(quote.subtotal)}</span></div>
        <div className="deposit">
          <div className="d1"><span className="l">Due today (deposit)</span><span className="v">{fmt(quote.deposit)}</span></div>
          <div className="d2"><span>Balance due at delivery</span><span>{fmt(quote.balance)}</span></div>
        </div>
        {fromMode && hasAny && (
          <p style={{ fontSize: 11, color: "var(--muted)", margin: "0 0 6px", lineHeight: 1.45 }}>
            Prices shown start from the smallest property size — we&apos;ll confirm the exact total from the square footage you entered.
          </p>
        )}
        <button className="cta" disabled={!hasSelections()} onClick={goContinue}>{continueLabel} {ARROW}</button>
        {trustLines.length > 0 && (
          <div className="trust">
            {trustLines.map((t, i) => <span className="t" key={i}>{CHECK}{t}</span>)}
          </div>
        )}
      </div>
    </div>
  );

  // ── Main ────────────────────────────────────────────────────────────────────
  return (
    <div className="bkg">
      <style dangerouslySetInnerHTML={{ __html: BKG_CSS }} />
      <StepProgress current="services" />
      <div className="shell">
        <div className="main">
          <div className="head" style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
            <div>
              <span className="eyebrow">Step {steps.indexOf("services") + 1} · Services</span>
              <h1>{form?.headline || "Choose your listing media."}</h1>
              <p>{form?.intro || (packages.length > 0 ? "Start with a package, then add any upgrades needed for this property." : "Pick the services for this shoot, then add any upgrades.")}</p>
            </div>
            {hasSqft && (
              <button className="sqftchip" onClick={() => router.push(prevStep("services"))}>
                {Number(sqft).toLocaleString()} {pricingMode === "photos" ? "photos" : pricingMode === "custom" ? customLabel : unitLabel}{tierLabel ? ` · ${tierLabel}` : ""} ✎
              </button>
            )}
          </div>

          {/* Segmented control — only when both packages and services exist */}
          {packages.length > 0 && services.length > 0 && (
            <div className="segctl" role="tablist">
              <button className={view === "packages" ? "on" : ""} onClick={() => setView("packages")}>Packages</button>
              <button className={view === "services" ? "on" : ""} onClick={() => setView("services")}>Individual Services</button>
            </div>
          )}

          {/* PACKAGES */}
          {showPackages && (
            <section className="block first">
              <div className="section-label"><h2>Packages</h2><s>Recommended starting points for most listings</s><span className="c" /></div>
              <div className="pkgs" data-count={packages.length}>
                {packages.map((pk) => {
                  const on = packageIds.includes(pk.id);
                  const images = getImages(pk);
                  const names = pk.includeNames?.length ? pk.includeNames : (pk.includes || []).map((sid) => (services.find((s) => s.id === sid) || addons.find((a) => a.id === sid))?.name).filter(Boolean);
                  return (
                    <div key={pk.id} className={`pkg${on ? " on" : ""}${pk.featured ? " featured" : ""}`} style={{ cursor: "pointer" }} onClick={() => openDetails(pk)}>
                      {pk.featured && <span className="ribbon">Recommended for most listings</span>}
                      {anyPkgImages && (
                        images[0]
                          ? <div className="pthumb"><img src={images[0]} alt={pk.name} /></div>
                          : <div className="pthumb ph"><span>{(pk.name || "?").trim().charAt(0).toUpperCase()}</span></div>
                      )}
                      <div className="pn">{pk.name}</div>
                      <div className="tg">{pk.tagline || short(pk.description, 260)}</div>
                      <div className="price"><b>{displayPrice(pk)}</b></div>
                      {showSavings && (() => { const sv = savingsFor(pk); return sv > 0 ? <span className="save">Save {fmt(sv)} vs. à la carte</span> : null; })()}
                      <QtyOptionSelect item={pk} />
                      {names.length > 0 && (
                        <ul>{names.slice(0, 3).map((n, i) => <li key={i}>{CHECK}<span>{n}</span></li>)}{names.length > 3 && <li className="more">{`+${names.length - 3} more`}</li>}</ul>
                      )}
                      <div className="cardspacer" />
                      <button className="detlink" onClick={(e) => { e.stopPropagation(); openDetails(pk); }}>{INFO}See details</button>
                      <button className="selbtn" onClick={(e) => { e.stopPropagation(); selectPackage(pk); }}>{on ? <>{CHECK}Selected</> : "Select Package"}</button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* INDIVIDUAL SERVICES as cards */}
          {showServices && services.length > 0 && (
            <section className="block first">
              <div className="section-label"><h2>Individual Services</h2><s>Book à la carte — add only what this property needs</s><span className="c" /></div>
              <div className="pkgs" data-count={Math.min(services.length, 4)}>
                {services.map((s) => {
                  const on = serviceIds.includes(s.id);
                  const images = getImages(s);
                  return (
                    <div key={s.id} className={`pkg${on ? " on" : ""}`} style={{ cursor: "pointer" }} onClick={() => openDetails(s)}>
                      {anySvcImages && (
                        images[0]
                          ? <div className="pthumb"><img src={images[0]} alt={s.name} /></div>
                          : <div className="pthumb ph"><span>{(s.name || "?").trim().charAt(0).toUpperCase()}</span></div>
                      )}
                      <div className="pn">{s.name}</div>
                      {s.description && <div className="tg">{short(s.description, 260)}</div>}
                      <div className="price"><b>{displayPrice(s)}</b></div>
                      <QtyOptionSelect item={s} />
                      <div className="cardspacer" />
                      {(s.description || images.length > 0) && (
                        <button className="detlink" onClick={(e) => { e.stopPropagation(); openDetails(s); }}>{INFO}See details</button>
                      )}
                      <button className="selbtn" onClick={(e) => { e.stopPropagation(); selectService(s); }}>{on ? <>{CHECK}Added</> : "+ Add"}</button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* RECOMMENDED UPGRADES — revealed only after a selection */}
          {recommendedAddons.length > 0 && (
            <section className="block">
              <div className="uphead">
                <h2>Recommended upgrades</h2>
                <p>Optional add-ons chosen to pair with the {packageIds.length ? "package" : "services"} you selected. Skip any you don&apos;t need.</p>
              </div>
              <div className="uprows">
                {recommendedAddons.map((a) => {
                  const on = addonIds.includes(a.id);
                  const images = getImages(a);
                  return (
                    <div key={a.id} className={`uprow${on ? " on" : ""}`} onClick={() => selectAddon(a)}>
                      <span className="box">{CHECK}</span>
                      {images[0] && <div className="umini"><img src={images[0]} alt="" /></div>}
                      <span className="mid">
                        <span className="anm">{a.name}</span>
                        {a.description && <span className="ab">{short(a.description, 90)}</span>}
                        {(a.description || images.length > 0) && (
                          <button className="detbtn" onClick={(e) => { e.stopPropagation(); openDetails(a); }}>{INFO}Details</button>
                        )}
                        {a.quantityOptions?.length > 0 && <QtyOptionSelect item={a} />}
                      </span>
                      <span className="ap">+{displayPrice(a)}</span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* RETAINERS (optional) */}
          {activeRetainers.length > 0 && (
            <section className="block">
              <div className="section-label"><h2>Ongoing plans</h2><s>Optional · invoiced separately</s><span className="c" /></div>
              <div className="uprows">
                {activeRetainers.map((r) => {
                  const on = (retainerIds || []).includes(r.id);
                  const per = r.interval === "year" ? "yr" : r.interval === "quarter" ? "qtr" : "mo";
                  return (
                    <div key={r.id} className={`ret${on ? " on" : ""}`} onClick={() => toggleRetainer(r.id)}>
                      <span className="box">{CHECK}</span>
                      <span className="mid">
                        <span className="anm">{r.name}</span>
                        {r.description && <span className="ab" style={{ display: "block", fontSize: 11.8, color: "var(--muted)", marginTop: 2 }}>{short(r.description, 120)}</span>}
                        {(r.description || getImages(r).length > 0) && (
                          <button className="detbtn" onClick={(e) => { e.stopPropagation(); openDetails(r); }}>{INFO}Details</button>
                        )}
                      </span>
                      {Number(r.price) > 0 && <span className="ap">{formatPrice(Number(r.price))}/{per}</span>}
                    </div>
                  );
                })}
              </div>
              <p style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 9 }}>Invoiced separately — not added to this booking&apos;s total. We&apos;ll send the setup after your booking.</p>
            </section>
          )}
        </div>

        {/* SUMMARY (desktop) */}
        <aside className="desktop-summary"><SummaryInner /></aside>
      </div>

      {/* MOBILE STICKY BAR */}
      <div className="mbar">
        <div className="ml"><b>{fmt(quote.subtotal)}</b><s>total · <em>{fmt(quote.deposit)}</em> due today</s></div>
        <button className="mcta" disabled={!hasSelections()} onClick={goContinue}>Continue {ARROW}</button>
      </div>

      {lightboxItem && (
        <ProductLightbox item={lightboxItem.item} images={lightboxItem.images} price={lightboxItem.price} services={[...services, ...addons]} onClose={() => setLightboxItem(null)} />
      )}
    </div>
  );
}
