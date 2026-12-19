"use client";

import { useEffect, useState } from "react";
import { useBookingStore } from "@/store/bookingStore";
import { useBookingNav, useBookingPreview } from "@/components/booking/previewContext";
import StepProgress from "@/components/booking/StepProgress";
import { RichText, stripMarkdown } from "@/components/RichText";
import {
  getSqftTier, getItemPrice, getFromPrice, SQFT_TIERS, getMeasurementUnitLabel,
  calculateTenantPrice, calculateDeposit, depositLabel, formatPrice,
} from "@/lib/catalogUtils";
import { bookingAnalytics } from "@/lib/bookingAnalytics";
import BenefitIcon from "@/components/booking/BenefitIcon";

// Per-form "Complimentary with every package" merchandising strip. Informational
// ONLY — renders nothing unless the form enables it and has at least one benefit
// with text, so it is fully removed (incl. spacing) when disabled. Never touches
// cart, pricing, scheduling or fulfillment.
function BenefitsSection({ config }) {
  if (!config?.enabled) return null;
  const items = (config.items || []).filter((b) => b && (b.title || b.description));
  if (!items.length) return null;
  return (
    <section className="benefits" aria-label={config.heading || "Included with every package"}>
      {config.heading ? <h2 className="bh">{config.heading}</h2> : null}
      {config.subtitle ? <p className="bsub">{config.subtitle}</p> : null}
      <div className="bgrid">
        {items.map((b) => (
          <div className="bitem" key={b.id}>
            <span className="bicon"><BenefitIcon icon={b.icon} size={26} /></span>
            <div>
              <div className="bt">{b.title}</div>
              {b.description ? <div className="bd">{b.description}</div> : null}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// Customer-facing heading for a product: the product's own title (`name`). The
// separate storefront `displayName` is only used as a last-resort fallback so
// nothing ever renders blank. Never affects the official `name` on invoices.
const displayName = (item) => (item?.name && String(item.name).trim()) || item?.title || (item?.displayName && item.displayName.trim()) || "";

// ─── Product details modal ───────────────────────────────────────────────────
// Opens when a package is selected (or via "View full details"). Shows the full
// deliverables list and — for packages — the eligible add-on upgrades inline, so
// the customer can tack on extras without leaving the panel. `addonList` is the
// set of upgrades for this item; selection state + toggling are live props.
function ProductLightbox({
  item, media, price, includeNames = [],
  addonList = [], addonIds = [], onToggleAddon, priceFor,
  benefits = null, tierLabel = "",
  variants = null, onSelectVariant,
  actionLabel = null, actionIncluded = false, onAction,
  onClose,
}) {
  const [idx, setIdx] = useState(0);
  const [benefitsOpen, setBenefitsOpen] = useState(false);
  // Gallery = full ordered media (images + videos).
  const gallery = (media && media.length) ? media : [];
  const count = gallery.length;
  const current = gallery[idx] || gallery[0];

  // Reset gallery + collapse benefits when the shown product changes (variant switch).
  useEffect(() => { setIdx(0); setBenefitsOpen(false); }, [item?.id]);

  // Keyboard nav + Escape, body-scroll lock, and focus restore to the trigger.
  useEffect(() => {
    const prevActive = typeof document !== "undefined" ? document.activeElement : null;
    const prevOverflow = typeof document !== "undefined" ? document.body.style.overflow : "";
    if (typeof document !== "undefined") document.body.style.overflow = "hidden";
    function onKey(e) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && count) setIdx((i) => (i + 1) % count);
      if (e.key === "ArrowLeft" && count)  setIdx((i) => (i - 1 + count) % count);
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (typeof document !== "undefined") document.body.style.overflow = prevOverflow;
      try { prevActive && prevActive.focus && prevActive.focus(); } catch {}
    };
  }, [count, onClose]);

  const benefitItems = benefits?.enabled
    ? (benefits.items || []).filter((b) => b && (b.title || b.description))
    : [];
  const isRemove = /remove/i.test(actionLabel || "");

  return (
    <div className="pdx-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label={displayName(item)}>
      <div className="pdx-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pdx-scroll">
          {count > 0 ? (
            <div className="pdx-hero">
              {current.type === "video"
                ? <video key={current.url} src={current.url} controls playsInline preload="metadata" className="pdx-media pdx-media-video" />
                : <img src={current.url} alt={displayName(item)} className="pdx-media" />}
              <button className="pdx-close" aria-label="Close" onClick={onClose}>✕</button>
              {count > 1 && (
                <>
                  <button className="pdx-nav pdx-nav-l" aria-label="Previous" onClick={() => setIdx((i) => (i - 1 + count) % count)}>‹</button>
                  <button className="pdx-nav pdx-nav-r" aria-label="Next" onClick={() => setIdx((i) => (i + 1) % count)}>›</button>
                  <div className="pdx-dots">
                    {gallery.map((m, i) => (
                      <button key={i} aria-label={`View item ${i + 1}`} onClick={() => setIdx(i)}
                        className="pdx-dot" style={{ background: i === idx ? "#fff" : "rgba(255,255,255,0.45)" }} />
                    ))}
                  </div>
                  <span className="pdx-count">{idx + 1}/{count}</span>
                </>
              )}
            </div>
          ) : (
            <button className="pdx-close pdx-close-plain" aria-label="Close" onClick={onClose}>✕</button>
          )}

          <div className="pdx-body">
            {variants && variants.length > 1 && (
              <div className="pdx-variants" role="tablist" aria-label="Choose an option">
                {variants.map((v) => (
                  <button key={v.id} role="tab" aria-selected={v.id === item.id}
                    className={`pdx-variant${v.id === item.id ? " on" : ""}`}
                    onClick={() => onSelectVariant && onSelectVariant(v.id)}>
                    <span className="pdx-variant-name">{v.label}</span>
                    <span className="pdx-variant-price">{v.price || "—"}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="pdx-head">
              <h2 className="pdx-title">{displayName(item)}</h2>
              {price && <div className="pdx-price">{price}</div>}
            </div>

            {item.description && <RichText text={item.description} className="pdx-desc" />}

            {includeNames.length > 0 && (
              <div className="pdx-sec">
                <p className="pdx-sec-lbl">What&apos;s included</p>
                <ul className="pdx-incl">
                  {includeNames.map((name, i) => (
                    <li key={i}><span className="pdx-check">{CHECK}</span><span>{name}</span></li>
                  ))}
                </ul>
              </div>
            )}

            {benefitItems.length > 0 && (
              <div className="pdx-benefits">
                <button type="button" className="pdx-benefits-head" aria-expanded={benefitsOpen}
                  onClick={() => setBenefitsOpen((o) => !o)}>
                  <span className="pdx-benefits-ttl"><span className="pdx-gift">{GIFT}</span>{benefitItems.length} Complimentary Benefit{benefitItems.length > 1 ? "s" : ""}</span>
                  <span className="pdx-benefits-toggle">{benefitsOpen ? "–" : "+"}</span>
                </button>
                {benefitsOpen && (
                  <div className="pdx-benefits-grid">
                    {benefitItems.map((b, i) => (
                      <div className="pdx-benefit" key={b.id || i}>
                        <span className="pdx-check">{CHECK}</span>
                        <div className="pdx-benefit-txt">
                          <div className="pdx-benefit-t">{b.title}</div>
                          {b.description && <div className="pdx-benefit-d">{b.description}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {addonList.length > 0 && (
              <div className="pdx-sec pdx-upsell">
                <p className="pdx-sec-lbl">Optional upgrades</p>
                <div className="pdx-upsell-list">
                  {addonList.map((a) => {
                    const on = addonIds.includes(a.id);
                    return (
                      <button key={a.id} type="button" onClick={() => onToggleAddon && onToggleAddon(a)}
                        className={`pdx-upsell-item${on ? " on" : ""}`}>
                        <span className={`pdx-upsell-box${on ? " on" : ""}`}>{on ? CHECK : null}</span>
                        <span className="pdx-upsell-main">
                          <span className="pdx-upsell-name">{displayName(a)}</span>
                          {a.description && <span className="pdx-upsell-desc">{a.description}</span>}
                        </span>
                        {priceFor && <span className="pdx-upsell-price">+{priceFor(a)}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sticky purchasing footer — price + tier left, primary action right. */}
        <div className="pdx-footer">
          <div className="pdx-footer-price">
            <span className="pdx-fp">{price || "—"}</span>
            {tierLabel && <span className="pdx-ft">{tierLabel}</span>}
          </div>
          {actionIncluded ? (
            <div className="pdx-included"><span className="pdx-check">{CHECK}</span>Included in Package</div>
          ) : actionLabel ? (
            <button className={`pdx-action${isRemove ? " ghost" : ""}`} onClick={() => onAction && onAction()}>
              {actionLabel}{!isRemove && <span className="pdx-action-arrow">{ARROW}</span>}
            </button>
          ) : (
            <button className="pdx-action" onClick={onClose}>Done</button>
          )}
        </div>
      </div>

      <style>{`
        .pdx-overlay{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(15,23,42,.5);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);}
        .pdx-modal{position:relative;display:flex;flex-direction:column;width:100%;max-width:780px;max-height:90vh;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 24px 64px -12px rgba(15,23,42,.32),0 8px 24px -8px rgba(15,23,42,.18);}
        .pdx-scroll{flex:1 1 auto;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;scrollbar-color:#d7dbe0 transparent;}
        .pdx-scroll::-webkit-scrollbar{width:8px;}
        .pdx-scroll::-webkit-scrollbar-thumb{background:#d7dbe0;border-radius:99px;border:2px solid #fff;}
        .pdx-scroll::-webkit-scrollbar-track{background:transparent;}
        .pdx-hero{position:relative;width:100%;height:224px;background:#0b0b0c;overflow:hidden;}
        .pdx-media{width:100%;height:100%;object-fit:cover;display:block;}
        .pdx-media-video{object-fit:contain;background:#0b0b0c;}
        .pdx-close{position:absolute;top:14px;right:14px;width:36px;height:36px;border:none;border-radius:999px;background:#fff;color:#334155;font-size:15px;line-height:1;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 2px 10px rgba(15,23,42,.22);transition:transform .12s;}
        .pdx-close:hover{transform:scale(1.06);}
        .pdx-close-plain{position:absolute;top:16px;right:16px;background:#F1F5F9;box-shadow:none;}
        .pdx-nav{position:absolute;top:50%;transform:translateY(-50%);width:38px;height:38px;border:none;border-radius:999px;background:rgba(0,0,0,.4);color:#fff;font-size:22px;line-height:1;display:flex;align-items:center;justify-content:center;cursor:pointer;}
        .pdx-nav:hover{background:rgba(0,0,0,.6);}
        .pdx-nav-l{left:12px;} .pdx-nav-r{right:12px;}
        .pdx-dots{position:absolute;bottom:12px;left:0;right:0;display:flex;align-items:center;justify-content:center;gap:6px;}
        .pdx-dot{width:8px;height:8px;border:none;border-radius:999px;cursor:pointer;padding:0;}
        .pdx-count{position:absolute;top:12px;left:12px;font-size:11px;font-weight:600;color:#fff;background:rgba(0,0,0,.45);border-radius:999px;padding:2px 9px;}
        .pdx-body{padding:32px;}
        .pdx-variants{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:20px;}
        .pdx-variant{display:inline-flex;align-items:center;gap:10px;padding:9px 15px;border-radius:11px;border:1.5px solid #E5E7EB;background:#fff;cursor:pointer;font-size:13.5px;font-weight:600;color:#334155;transition:all .12s;min-height:44px;}
        .pdx-variant:hover{border-color:var(--color-primary,#3486cf);}
        .pdx-variant.on{border-color:var(--color-primary,#3486cf);background:color-mix(in srgb, var(--color-primary,#3486cf) 8%, #fff);color:#111827;box-shadow:0 0 0 1px var(--color-primary,#3486cf);}
        .pdx-variant-price{font-weight:800;color:#111827;}
        .pdx-head{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;}
        .pdx-title{margin:0;font-size:28px;line-height:1.15;font-weight:600;color:#181B20;letter-spacing:-0.01em;}
        .pdx-price{font-size:26px;font-weight:600;color:#181B20;white-space:nowrap;}
        .pdx-desc{margin-top:12px;font-size:15.5px;line-height:1.7;color:#3C4046;}
        .pdx-sec{margin-top:24px;}
        .pdx-sec-lbl{margin:0 0 12px;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#9CA3AF;}
        .pdx-incl{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:12px 28px;}
        .pdx-incl li{display:flex;align-items:flex-start;gap:9px;font-size:14px;line-height:1.45;color:#3C4046;min-width:0;}
        .pdx-check{flex-shrink:0;width:16px;height:16px;margin-top:1px;color:var(--color-primary,#3486cf);}
        .pdx-check svg{width:16px;height:16px;display:block;}
        .pdx-benefits{margin-top:22px;border:1px solid #ECEEF1;background:#FAFBFC;border-radius:10px;overflow:hidden;}
        .pdx-benefits-head{width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 16px;background:transparent;border:none;cursor:pointer;min-height:44px;}
        .pdx-benefits-ttl{display:inline-flex;align-items:center;gap:9px;font-size:14px;font-weight:700;color:#1F2937;}
        .pdx-gift{width:18px;height:18px;color:var(--color-primary,#3486cf);display:inline-flex;}
        .pdx-gift svg{width:18px;height:18px;}
        .pdx-benefits-toggle{font-size:22px;line-height:1;color:#9CA3AF;font-weight:400;}
        .pdx-benefits-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px 24px;padding:4px 16px 16px;}
        .pdx-benefit{display:flex;align-items:flex-start;gap:9px;min-width:0;}
        .pdx-benefit-t{font-size:13.5px;font-weight:600;color:#1F2937;line-height:1.35;}
        .pdx-benefit-d{font-size:12.5px;color:#6B7280;line-height:1.45;margin-top:1px;}
        .pdx-upsell{margin-top:24px;padding-top:22px;border-top:1px solid #F1F2F4;}
        .pdx-upsell-list{display:flex;flex-direction:column;gap:9px;}
        .pdx-upsell-item{display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:12px;border-radius:12px;border:1.5px solid #E5E7EB;background:#fff;cursor:pointer;transition:all .12s;min-height:44px;}
        .pdx-upsell-item.on{border-color:var(--color-primary,#3486cf);background:color-mix(in srgb, var(--color-primary,#3486cf) 6%, #fff);}
        .pdx-upsell-box{width:20px;height:20px;border-radius:7px;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:#fff;border:1.8px solid #D1D5DB;color:#fff;}
        .pdx-upsell-box.on{background:var(--color-primary,#3486cf);border-color:var(--color-primary,#3486cf);}
        .pdx-upsell-box svg{width:13px;height:13px;}
        .pdx-upsell-main{flex:1;min-width:0;}
        .pdx-upsell-name{display:block;font-size:14px;font-weight:600;color:#181B20;}
        .pdx-upsell-desc{display:block;font-size:12.5px;color:#6B7280;margin-top:1px;}
        .pdx-upsell-price{font-size:14px;font-weight:700;color:#181B20;flex-shrink:0;}
        .pdx-footer{flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 24px;border-top:1px solid #ECEEF1;background:#fff;}
        .pdx-footer-price{display:flex;flex-direction:column;line-height:1.2;min-width:0;}
        .pdx-fp{font-size:22px;font-weight:700;color:#181B20;}
        .pdx-ft{font-size:12px;color:#8A9099;margin-top:2px;}
        .pdx-action{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:48px;padding:0 24px;border:1.5px solid var(--color-primary,#3486cf);border-radius:10px;background:var(--color-primary,#3486cf);color:#fff;font-size:14.5px;font-weight:700;cursor:pointer;transition:filter .12s;white-space:nowrap;}
        .pdx-action:hover{filter:brightness(1.07);}
        .pdx-action.ghost{background:#fff;color:var(--color-primary,#3486cf);}
        .pdx-action-arrow{width:16px;height:16px;display:inline-flex;}
        .pdx-action-arrow svg{width:16px;height:16px;}
        .pdx-included{display:inline-flex;align-items:center;gap:7px;height:48px;padding:0 20px;border-radius:10px;background:#ECF1EA;color:#4A6446;font-size:14px;font-weight:700;}
        .pdx-included .pdx-check{color:#4A6446;}
        @media (max-width:640px){
          .pdx-overlay{padding:0;align-items:flex-end;}
          .pdx-modal{max-width:100%;max-height:94dvh;border-radius:16px 16px 0 0;}
          .pdx-hero{height:168px;}
          .pdx-body{padding:20px;}
          .pdx-title{font-size:23px;}
          .pdx-price{font-size:21px;}
          .pdx-incl,.pdx-benefits-grid{grid-template-columns:1fr;}
          .pdx-footer{padding:16px 20px calc(16px + env(safe-area-inset-bottom,0px));}
          .pdx-fp{font-size:20px;}
          .pdx-action{padding:0 18px;}
        }
      `}</style>
    </div>
  );
}

const TIER_LABELS = Object.fromEntries(SQFT_TIERS.map((t) => [t.name, t.label]));

// Stage 2 of 4 — Services. Scoped to .bkg. --brand = the tenant's primary color
// so selected states + CTAs stay on-brand. No sidebar: a sticky summary bar sits
// at the bottom on every viewport. Package images are config-gated and only ever
// come from real uploaded media (no hardcoded tenant image map).
const BKG_CSS = `
.bkg{ --ink:#111827; --ink-2:#374151; --muted:#6B7280; --muted-2:#9CA3AF;
  --line:#EDEFF2; --line-2:#E5E7EB; --sage-dark:#4A6446; --sage-soft:#ECF1EA;
  --r:12px; --brand:var(--color-primary,#181B20);
  --brand-soft:color-mix(in srgb, var(--brand) 9%, #fff);
  --shadow:0 1px 2px rgba(17,24,39,0.04),0 6px 18px -12px rgba(17,24,39,0.10);
  --shadow-lg:0 18px 44px -22px rgba(17,24,39,0.18);
  background:#F8F9FA; color:var(--ink); }
.bkg *{box-sizing:border-box;}
.bkg .shell{max-width:var(--cw,1200px);margin:0 auto;padding:8px 24px 150px;}
.bkg .head h1{font-size:30px;font-weight:600;line-height:1.1;letter-spacing:-0.02em;max-width:720px;color:var(--ink);}
.bkg .head p{color:var(--muted);font-size:15px;margin-top:7px;max-width:640px;line-height:1.55;}
.bkg .backbtn{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:600;color:var(--muted);background:none;border:none;cursor:pointer;padding:4px 0;margin-bottom:8px;}
.bkg .backbtn:hover{color:var(--ink);}
.bkg .backbtn svg{width:15px;height:15px;}
/* property summary — READ-ONLY on the Services step (§10); edits happen on the Property step */
.bkg .sqftchip{font-size:12.5px;color:var(--muted);border:1px solid var(--line-2);background:#fff;border-radius:99px;padding:7px 14px;white-space:nowrap;display:inline-flex;align-items:center;gap:7px;}
.bkg .sqftchip svg{width:13px;height:13px;color:var(--muted-2);}
/* segmented control — active tab in brand color */
.bkg .segctl{display:inline-flex;background:#F1EFEA;border-radius:12px;padding:4px;margin-top:15px;gap:4px;}
.bkg .segctl button{border:none;background:none;font-size:13.5px;font-weight:700;color:var(--muted);padding:9px 20px;border-radius:9px;cursor:pointer;transition:all .14s;}
.bkg .segctl button.on{background:var(--brand);color:#fff;box-shadow:var(--shadow);}
.bkg .block{margin-top:30px;}
.bkg .block.first{margin-top:18px;}
/* Complimentary-benefits merchandising strip (per-form, config-driven). Full
   width aligned to the grid; purely informational — no cart/price interaction. */
.bkg .benefits{margin-top:28px;background:#fff;border:1px solid var(--line-2);border-radius:12px;padding:32px;}
.bkg .benefits .bh{font-size:19px;font-weight:600;letter-spacing:-0.01em;color:var(--ink);text-align:center;line-height:1.2;}
.bkg .benefits .bsub{font-size:13.5px;color:var(--muted);text-align:center;margin-top:6px;line-height:1.5;}
.bkg .bgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:22px 30px;margin-top:24px;}
@media(max-width:860px){ .bkg .bgrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:20px 22px;} }
@media(max-width:400px){ .bkg .bgrid{grid-template-columns:1fr;} }
.bkg .bitem{display:flex;gap:13px;align-items:flex-start;}
.bkg .bitem .bicon{flex-shrink:0;color:var(--brand);display:inline-flex;margin-top:1px;}
.bkg .bitem .bt{font-size:14.5px;font-weight:600;color:var(--ink);line-height:1.3;}
.bkg .bitem .bd{font-size:12.5px;color:var(--muted);margin-top:3px;line-height:1.45;}
/* PACKAGES — balanced 2×2 grid (config-driven column count, NOT product count) */
.bkg .pkgs{display:grid;grid-template-columns:repeat(var(--pkgcols,2),minmax(0,1fr));gap:24px;align-items:stretch;}
@media(max-width:760px){ .bkg .pkgs{grid-template-columns:1fr;} }
/* INDIVIDUAL SERVICES — config-driven 3 desktop · 2 tablet · 1 mobile */
.bkg .svcs{display:grid;grid-template-columns:repeat(var(--svccols,3),minmax(0,1fr));gap:24px;align-items:stretch;}
@media(max-width:1040px){ .bkg .svcs{grid-template-columns:repeat(2,minmax(0,1fr));} }
@media(max-width:680px){ .bkg .svcs{grid-template-columns:1fr;} }
/* premium card — large edge-to-edge cover image, generous body padding */
.bkg .pkg{position:relative;border:1px solid var(--line-2);background:#fff;border-radius:var(--r);padding:0;display:flex;flex-direction:column;overflow:hidden;transition:border-color .16s, box-shadow .16s;box-shadow:var(--shadow);}
.bkg .pkg:hover{border-color:var(--brand);}
.bkg .pkg.on{border-color:var(--brand);box-shadow:0 0 0 1.5px var(--brand),var(--shadow-lg);}
.bkg .pthumb{position:relative;aspect-ratio:var(--ratio,16/9);overflow:hidden;background:#EFEBE4;border-bottom:1px solid var(--line);}
.bkg .pthumb img{width:100%;height:100%;object-fit:cover;display:block;}
/* featured label floats OVER the image so it never shifts card height (§7) */
.bkg .pthumb .rec{position:absolute;top:12px;left:12px;display:inline-flex;font-size:10.5px;font-weight:800;letter-spacing:0.04em;text-transform:uppercase;color:#fff;background:var(--brand);padding:5px 11px;border-radius:99px;box-shadow:0 2px 8px -2px rgba(0,0,0,.35);z-index:2;}
.bkg .pkg .rec.flat{align-self:flex-start;margin:0 0 12px;color:var(--brand);background:var(--brand-soft);}
.bkg .pbody{display:flex;flex-direction:column;flex:1;padding:22px 22px 20px;}
.bkg .phead{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;}
.bkg .pkg .pn{font-size:22px;font-weight:600;line-height:1.16;letter-spacing:-0.01em;color:var(--ink);}
/* individual-service cards read one step smaller than package titles (§1) */
.bkg .svcs .pkg .pn{font-size:18px;}
.bkg .pkg .pprice{font-size:24px;font-weight:600;letter-spacing:-0.02em;color:var(--ink);white-space:nowrap;line-height:1.1;text-align:right;}
.bkg .pkg .pprice .ps{display:block;font-size:11px;font-weight:600;color:var(--muted-2);letter-spacing:0;margin-top:2px;}
.bkg .pkg .tg{font-size:14.5px;color:var(--muted);line-height:1.5;margin-top:9px;}
.bkg .save{display:inline-flex;font-size:11.5px;font-weight:700;color:var(--sage-dark);background:var(--sage-soft);padding:4px 10px;border-radius:99px;align-self:flex-start;margin:12px 0 0;}
/* Included-services pills — clearly a "what you get" section, visually distinct
   from the Add-to-Booking buttons below. Shows every included service. */
.bkg .pkg .incl{margin:16px 0 4px;}
.bkg .incl-lbl{display:block;font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin-bottom:8px;}
.bkg .incl-pills{display:flex;flex-wrap:wrap;gap:6px;}
.bkg .incl-pill{font-size:12.5px;font-weight:600;line-height:1.3;color:var(--ink-2);background:var(--brand-soft);border:1px solid var(--line-2);border-radius:999px;padding:4px 11px;}
.bkg .pkg.on .incl-pill{border-color:var(--brand);}
.bkg button.incl-pill.more{cursor:pointer;color:var(--brand);background:#fff;border:1px dashed var(--line-2);font-weight:700;transition:border-color .14s,background .14s;}
.bkg button.incl-pill.more:hover{border-color:var(--brand);background:var(--brand-soft);}
.bkg .pkg .cardspacer{flex:1;min-height:10px;}
/* Details (secondary) on the left, Add-to-Booking (primary, fixed width) on the right */
.bkg .cardactions{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:16px;}
.bkg .detlink{background:#fff;border:1.5px solid var(--line-2);border-radius:11px;height:44px;padding:0 16px;font-size:13.5px;font-weight:700;color:var(--ink-2);display:inline-flex;align-items:center;gap:7px;cursor:pointer;white-space:nowrap;transition:all .14s;}
.bkg .detlink:hover{border-color:var(--ink-2);color:var(--ink);background:#fafafa;}
.bkg .detlink svg{width:15px;height:15px;}
.bkg .selbtn{flex:0 0 auto;margin-left:auto;min-width:154px;height:46px;padding:0 24px;border-radius:12px;border:1.5px solid var(--brand);background:var(--brand);font-size:14.5px;font-weight:800;color:#fff;display:inline-flex;align-items:center;justify-content:center;gap:7px;cursor:pointer;transition:all .14s;box-shadow:0 2px 6px rgba(15,23,42,.12);}
.bkg .selbtn:hover{filter:brightness(1.07);box-shadow:0 3px 10px rgba(15,23,42,.18);}
.bkg .pkg.on .selbtn{background:var(--sage-dark);border-color:var(--sage-dark);color:#fff;}
.bkg .selbtn svg{width:16px;height:16px;}
/* upgrades (add-ons) */
.bkg .uphead{margin-bottom:16px;}
.bkg .uphead h2{font-size:19px;font-weight:800;letter-spacing:-0.02em;}
.bkg .uphead p{font-size:14px;color:var(--muted);margin-top:5px;max-width:580px;line-height:1.5;}
.bkg .uprows{display:flex;flex-direction:column;gap:10px;}
.bkg .uprow{display:flex;align-items:center;gap:14px;padding:14px 18px;border:1.5px solid var(--line-2);background:#fff;border-radius:12px;transition:all .14s;text-align:left;width:100%;cursor:pointer;}
.bkg .uprow:hover{border-color:var(--brand);}
.bkg .uprow.on{border-color:var(--brand);background:var(--brand-soft);}
.bkg .uprow .box{width:20px;height:20px;border-radius:6px;border:1.8px solid var(--line-2);flex-shrink:0;display:flex;align-items:center;justify-content:center;background:#fff;}
.bkg .uprow .box svg{width:12px;height:12px;color:#fff;opacity:0;}
.bkg .uprow.on .box{background:var(--brand);border-color:var(--brand);}
.bkg .uprow.on .box svg{opacity:1;}
.bkg .uprow .mid{flex:1;min-width:0;}
.bkg .uprow .anm{font-size:14px;font-weight:700;color:var(--ink);}
.bkg .uprow .ab{font-size:12px;color:var(--muted);line-height:1.4;margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
.bkg .uprow .ap{font-size:13.5px;font-weight:800;white-space:nowrap;flex-shrink:0;color:var(--ink);}
.bkg .detbtn{background:none;border:none;padding:4px 0 0;font-size:11.5px;font-weight:600;color:var(--brand);display:inline-flex;align-items:center;gap:4px;cursor:pointer;}
.bkg .detbtn:hover{text-decoration:underline;}
.bkg .detbtn svg{width:12px;height:12px;}
.bkg .ret{display:flex;align-items:center;gap:13px;padding:13px 16px;border:1.5px solid var(--line-2);background:#fff;border-radius:12px;cursor:pointer;width:100%;text-align:left;}
.bkg .ret.on{border-color:var(--brand);background:var(--brand-soft);}
.bkg .ret .box{width:20px;height:20px;border-radius:6px;border:1.8px solid var(--line-2);flex-shrink:0;display:flex;align-items:center;justify-content:center;background:#fff;}
.bkg .ret .box svg{width:12px;height:12px;color:#fff;opacity:0;}
.bkg .ret.on .box{background:var(--brand);border-color:var(--brand);}
.bkg .ret.on .box svg{opacity:1;}
.bkg .ret .mid{flex:1;min-width:0;}
.bkg .ret .anm{font-size:14px;font-weight:700;color:var(--ink);}
.bkg .ret .ap{font-size:13.5px;font-weight:800;white-space:nowrap;color:var(--ink);}
.bkg .seclabel{font-size:19px;font-weight:800;letter-spacing:-0.02em;margin-bottom:4px;}
.bkg .secsub{font-size:13.5px;color:var(--muted);margin-bottom:18px;}
/* hybrid "Popular / Enhance" strip under the packages — 3 up · 2 · 1 */
.bkg .trio{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;align-items:stretch;}
@media(max-width:980px){ .bkg .trio{grid-template-columns:repeat(2,1fr);} }
@media(max-width:620px){ .bkg .trio{grid-template-columns:1fr;} }
.bkg .striphead{display:flex;align-items:flex-end;justify-content:space-between;gap:14px;flex-wrap:wrap;margin-bottom:16px;}
.bkg .striphead .seclabel,.bkg .striphead .secsub{margin-bottom:0;}
.bkg .viewall{background:none;border:none;font-size:13px;font-weight:700;color:var(--brand);cursor:pointer;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;padding:4px 0;}
.bkg .viewall:hover{text-decoration:underline;}
.bkg .viewall svg{width:14px;height:14px;}
/* "get more for less" package recommendation */
.bkg .strip{margin-top:34px;padding-top:30px;border-top:1px solid var(--line);}
.bkg .striphead h3{font-size:16px;font-weight:800;color:var(--ink);margin:0;}
.bkg .recx{margin:0 0 22px;border:1.5px solid var(--brand);background:var(--brand-soft);border-radius:var(--r);padding:16px 18px;display:flex;align-items:center;gap:16px;flex-wrap:wrap;}
.bkg .recx .rt{flex:1;min-width:220px;}
.bkg .recx .rt b{font-size:15px;font-weight:800;color:var(--ink);display:block;}
.bkg .recx .rt span{font-size:13px;color:var(--muted);display:block;margin-top:3px;line-height:1.45;}
.bkg .recx button{height:44px;padding:0 20px;border:none;border-radius:11px;background:var(--brand);color:#fff;font-size:13.5px;font-weight:700;white-space:nowrap;cursor:pointer;}
.bkg .recx button:hover{filter:brightness(.94);}
/* included-in-package state on a standalone service card */
.bkg .selbtn.inc{background:var(--sage-soft);border-color:var(--sage-soft);color:var(--sage-dark);cursor:default;}
.bkg .selbtn.inc:hover{background:var(--sage-soft);}
/* variant option selector (grouped packages, e.g. Cinema Reel/Film) */
.bkg .varsel{display:flex;gap:7px;margin:12px 0 2px;flex-wrap:wrap;}
.bkg .varsel button{flex:1;min-width:0;border:1.5px solid var(--line-2);background:#fff;border-radius:10px;padding:8px 10px;font-size:12px;font-weight:700;color:var(--ink);cursor:pointer;line-height:1.3;transition:all .14s;text-align:center;}
.bkg .varsel button.on{border-color:var(--brand);background:var(--brand-soft);color:var(--brand);}
.bkg .varsel button .vp{display:block;font-size:11px;font-weight:600;color:var(--muted);margin-top:2px;}
.bkg .varsel button.on .vp{color:var(--brand);}
/* sticky summary bar — replaces the old sidebar, shown on every viewport */
.bkg .sbar{position:fixed;left:0;right:0;bottom:0;z-index:60;background:#fff;border-top:1px solid var(--line-2);box-shadow:0 -6px 24px -14px rgba(24,27,32,0.22);
  padding:12px max(18px,env(safe-area-inset-left)) calc(12px + env(safe-area-inset-bottom));}
.bkg .sbar .inner{max-width:var(--cw,1200px);margin:0 auto;display:flex;align-items:center;gap:18px;}
.bkg .sbar .ml{flex:1;min-width:0;}
.bkg .sbar .ml.empty b{font-size:15px;font-weight:800;color:var(--ink);display:block;}
.bkg .sbar .ml.empty s{text-decoration:none;font-size:12.5px;color:var(--muted);display:block;margin-top:2px;}
.bkg .sbar .ml .sel{font-size:12.5px;color:var(--muted);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.bkg .sbar .ml .tot{display:flex;align-items:baseline;gap:10px;margin-top:1px;}
.bkg .sbar .ml .tot b{font-size:22px;font-weight:800;letter-spacing:-0.02em;color:var(--ink);}
.bkg .sbar .ml .tot s{text-decoration:none;font-size:12px;color:var(--muted);}
.bkg .sbar .dtl{background:none;border:none;font-size:11.5px;font-weight:600;color:var(--brand);cursor:pointer;padding:2px 0;display:inline-flex;align-items:center;gap:4px;}
.bkg .sbar .mcta{height:50px;padding:0 26px;border:none;border-radius:12px;background:var(--brand);color:#fff;font-size:15px;font-weight:700;white-space:nowrap;display:flex;align-items:center;gap:8px;cursor:pointer;transition:all .15s;}
.bkg .sbar .mcta:hover{filter:brightness(0.94);}
.bkg .sbar .mcta:disabled{opacity:.4;cursor:not-allowed;filter:none;}
.bkg .sbar .mcta svg{width:16px;height:16px;}
.bkg .sheet{position:fixed;left:0;right:0;bottom:0;z-index:59;background:#fff;border-top:1px solid var(--line-2);box-shadow:0 -14px 40px -20px rgba(24,27,32,0.3);
  padding:20px max(18px,env(safe-area-inset-left)) 92px;max-width:var(--cw,1200px);margin:0 auto;border-radius:16px 16px 0 0;}
.bkg .sheet h4{font-size:14px;font-weight:800;margin-bottom:12px;}
.bkg .sline{display:flex;justify-content:space-between;gap:12px;font-size:13.5px;padding:6px 0;color:#3C4046;}
.bkg .sline em{font-style:normal;font-size:10px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:var(--muted-2);display:block;}
.bkg .sline .v{font-weight:700;white-space:nowrap;color:var(--ink);}
.bkg .sdiv{height:1px;background:var(--line);margin:9px 0;}
.bkg .sheet .dep{display:flex;justify-content:space-between;font-size:13px;color:var(--muted);margin-top:4px;}
.bkg .scrim{position:fixed;inset:0;z-index:58;background:rgba(24,27,32,0.28);}
@media(max-width:620px){
  .bkg .shell{padding:7px 16px 160px;}
  .bkg .head h1{font-size:25px;}
  .bkg .pkg .pn{font-size:20px;}
  .bkg .pkg .pprice{font-size:22px;}
  .bkg .sbar .ml .tot b{font-size:19px;}
  .bkg .sbar .mcta{padding:0 18px;font-size:14px;}
  /* size-prompt input fills the row instead of leaving a 190px gap */
  .bkg .szin{width:100% !important;}
  /* keep the Packages/Services tabs from overflowing a 320px screen */
  .bkg .segctl{display:flex;width:100%;}
  .bkg .segctl button{flex:1;padding:9px 12px;}
}
/* ── Appearance toggles (bookingConfig.storefront) ───────────────────────── */
/* Image placement: inset = framed image with padding, instead of edge-to-edge */
.bkg.sf-inset .pthumb{margin:14px 14px 0;border:1px solid var(--line);border-radius:12px;}
.bkg.sf-inset .pthumb img{border-radius:11px;}
.bkg.sf-inset .pthumb .rec{top:22px;left:22px;}
/* Sticky summary off: the bar flows at the end of the page instead of fixing */
.bkg.sf-nostick .shell{padding-bottom:24px;}
.bkg.sf-nostick .sbar{position:static;box-shadow:none;border-top:1px solid var(--line);margin-top:30px;}
.bkg.sf-nostick .sheet{bottom:auto;}
/* Responsive mobile off: keep the configured column counts at every width */
.bkg.sf-norespond .shell{overflow-x:auto;}
@media(max-width:760px){ .bkg.sf-norespond .pkgs{grid-template-columns:repeat(var(--pkgcols,2),minmax(0,1fr));} }
@media(max-width:1040px){ .bkg.sf-norespond .svcs{grid-template-columns:repeat(var(--svccols,3),minmax(0,1fr));} }
`;

const CHECK = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>;
const ARROW = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;
const BACK  = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>;
const INFO  = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 16v-4M12 8h.01" /></svg>;
const GIFT  = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 12v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" /></svg>;

export default function TenantBookStep1Client({ slug: slugProp, tenantId, tenantName, catalog: catalogProp = null, form: formProp = null }) {
  const router = useBookingNav();
  const preview = useBookingPreview();
  const isPreview = !!preview?.enabled;
  const store = useBookingStore();
  const {
    packageIds, serviceIds, addonIds, retainerIds, squareFootage, travelFee,
    itemOptions, setItemOption, setSquareFootage,
    togglePackage, toggleService, toggleAddon, toggleRetainer,
    hasSelections, setTenant, setForm, nextStep, prevStep, bookingSteps, setPricing,
  } = store;

  const slug = slugProp || store.tenantSlug;

  const [catalog, setCatalog] = useState(catalogProp);
  const isEntry = !!catalogProp;

  // Every hook must run on every render — these live above the `if (!catalog)`
  // loading return so hook order stays identical before/after the fetch resolves.
  const [lightboxItem, setLightboxItem] = useState(null);
  const [view, setView] = useState("packages");
  const [stripExpanded, setStripExpanded] = useState(false); // expand the à-la-carte strip inline (no tab switch)
  const [sheetOpen, setSheetOpen] = useState(false);
  const [groupChoice, setGroupChoice] = useState({}); // groupKey → chosen variant id

  useEffect(() => {
    if (isEntry) {
      setTenant(slugProp, tenantId, tenantName);
      setForm(formProp?.slug || null, formProp || null);
      // No analytics writes in preview — a form-builder preview must never look
      // like a real booking start (§8).
      if (!isPreview) bookingAnalytics.bookingStarted({ tenantId, form: formProp?.slug || null });
      return;
    }
    const fs = store.formSlug;
    fetch(`/api/tenant-public/${slug}/catalog${fs ? `?form=${encodeURIComponent(fs)}` : ""}`)
      .then((r) => r.json())
      .then((data) => setCatalog(data))
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // In preview, the editor re-resolves the catalog on every config change and
  // feeds it back as a new prop. Keep local state in sync so the preview reflects
  // unsaved edits live (§2) without remounting (preserves scroll + selections).
  useEffect(() => {
    if (isPreview && catalogProp) setCatalog(catalogProp);
  }, [isPreview, catalogProp]);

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
  const bookingConfig = catalog.bookingConfig || {};

  // Config-gated, backward-compatible defaults.
  //  • showPackageImages: default TRUE, but images are ONLY ever real uploaded
  //    media (item.mediaUrls). No hardcoded tenant image map, so a tenant with no
  //    uploaded media simply shows no images — clean by default.
  //  • showRetainers: default TRUE (set false to hide ongoing plans on this form).
  const showPackageImages = bookingConfig.showPackageImages !== false;
  const showRetainers     = bookingConfig.showRetainers !== false;

  // Per-form Complimentary Benefits (merchandising only). Disabled by default;
  // shown only on the Packages view, below the package grid and above recommended
  // individual services. Read straight off the normalized form — no tenant-level
  // fallback and nothing hardcoded per tenant.
  const packageBenefits = form?.packageBenefits || null;

  // Titles already surfaced in the "Complimentary with every package" section —
  // used to drop duplicate pills from the package cards so the two sections never
  // repeat the same item (spec: avoid repeating complimentary items). Only active
  // when that section is actually shown. Config-driven; nothing tenant-specific.
  const benefitTitleSet = (() => {
    const items = packageBenefits?.enabled ? (packageBenefits.items || []) : [];
    return new Set(items.map((it) => String(it?.title || "").trim().toLowerCase()).filter(Boolean));
  })();

  // Storefront appearance (§1/§2/§15) — config-driven, premium defaults for every
  // tenant. These drive the CSS custom properties below; NOTHING is hardcoded to a
  // single tenant. Override per form via bookingConfig.storefront.
  const sf = bookingConfig.storefront || {};
  const isFullWidth    = sf.contentWidth === "full";
  const contentWidth   = Math.max(640, Math.min(1600, Number(sf.contentWidth) || 1200));
  const packageColumns = Math.max(1, Math.min(4, Number(sf.packageColumns) || 2));
  const serviceColumns = Math.max(1, Math.min(4, Number(sf.serviceColumns) || 3));
  const imageRatio     = (sf.imageRatio && String(sf.imageRatio).match(/^\d+\s*\/\s*\d+$/)) ? sf.imageRatio : "16/9";
  const groupingEnabled   = sf.grouping !== false;
  const showDescriptions  = sf.showDescriptions !== false;  // §2 product description display
  const featuredBadges    = sf.featuredBadges !== false;    // §2 featured badges
  const stickySummary     = sf.stickySummary !== false;     // §2 sticky booking summary
  const responsiveMobile  = true;  // §2 responsive mobile layout is always on (not configurable)
  const insetImages       = sf.imagePlacement === "inset";  // §2 edge-to-edge vs inset
  // Root classes gate the behavioural toggles; CSS below keys off them so NOTHING
  // is hardcoded per tenant — an unset config renders the premium defaults.
  const sfClasses = [
    insetImages ? "sf-inset" : "",
    stickySummary ? "" : "sf-nostick",
    responsiveMobile ? "" : "sf-norespond",
  ].filter(Boolean).join(" ");
  const shellStyle = {
    "--cw": isFullWidth ? "100%" : `${contentWidth}px`,
    "--pkgcols": packageColumns,
    "--svccols": serviceColumns,
    "--ratio": imageRatio,
  };

  const sqft    = squareFootage;
  const hasSqft = needsSize && String(sqft ?? "").trim() !== "";
  const fromMode = needsSize && !hasSqft;
  const tier    = getSqftTier(hasSqft ? sqft : 0, pricingConfig);

  const { packages = [], services = [], addons = [] } = catalog;

  // Images come ONLY from real uploaded media, and only when enabled for the form.
  // Cards use the first still image as the cover (never a video).
  function getImages(item) {
    if (!showPackageImages) return [];
    if (item.mediaUrls?.length) return item.mediaUrls.filter((u) => u && !u.match(/\.(mp4|mov|webm)$/i));
    return [];
  }
  // Full ordered media set (images + videos) for the Details gallery. Preserves the
  // tenant's upload order so an agent can page through everything that was uploaded.
  function getMedia(item) {
    if (!showPackageImages || !item.mediaUrls?.length) return [];
    return item.mediaUrls
      .filter(Boolean)
      .map((u) => ({ url: u, type: /\.(mp4|mov|webm)$/i.test(u) ? "video" : "image" }));
  }
  // Add-ons eligible to upsell alongside a specific package: anything the package
  // doesn't already include, honoring an explicit showWith restriction.
  function addonsForPackage(pk) {
    const inc = new Set(pk.includes || []);
    return (addons || []).filter((a) => {
      if (inc.has(a.id)) return false;
      const sw = Array.isArray(a.showWith) ? a.showWith.filter(Boolean) : [];
      if (sw.length === 0) return true;
      return sw.includes(pk.id);
    });
  }
  // withAddons → surface the item's upgrade suggestions inside the panel.
  function openDetails(item, withAddons = false) {
    setLightboxItem({
      item,
      images: getImages(item),
      media: getMedia(item),
      price: displayPrice(item),
      addonList: withAddons ? addonsForPackage(item) : [],
    });
  }

  const anyPkgImages = packages.some((p) => getImages(p)[0]);
  const anySvcImages = services.some((s) => getImages(s)[0]);

  const fmt = (n) => formatPrice(Number(n || 0));
  function optIndex(item) { return itemOptions?.[item.id] ?? 0; }
  function priceOf(item) {
    if (item.quantityOptions?.length) return getItemPrice(item, tier, optIndex(item));
    if (hasSqft) return getItemPrice(item, tier);
    if (fromMode) return getFromPrice(item, pricingConfig);
    return Number(item.price || 0);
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
          marginTop: 10, width: "100%", padding: "9px 11px", borderRadius: 10,
          border: "1px solid var(--line-2, #e2e5ea)", background: "#fff",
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

  function short(text, n = 110) {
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

  // Packages are multi-select; services/add-ons multi too.
  function selectPackage(pk) {
    const wasOn = packageIds.includes(pk.id);
    togglePackage(pk.id);
    if (!wasOn) {
      bookingAnalytics.packageSelected({ id: pk.id, amount: priceOf(pk) });
      // No popup on add — upgrades/add-ons surface inline in the page flow, and the
      // Details button remains available for anyone who wants the full panel.
    }
  }
  function selectService(s) {
    toggleService(s.id);
    if (!serviceIds.includes(s.id)) bookingAnalytics.serviceSelected({ id: s.id, amount: priceOf(s) });
  }
  function selectAddon(a) {
    toggleAddon(a.id);
    if (!addonIds.includes(a.id)) bookingAnalytics.addonsSelected({ ids: [...addonIds, a.id] });
  }

  // Add-ons appear ONLY after a package/service is selected, never preselected.
  // An add-on with no showWith restriction is eligible once anything is picked;
  // one with an explicit showWith shows only for those selections. Anything the
  // selected package already includes is hidden (don't upsell what's included).
  const selectedIds = new Set([...packageIds, ...serviceIds]);
  const selectedPkgIncludeIds = new Set(
    packages.filter((p) => packageIds.includes(p.id)).flatMap((p) => p.includes || [])
  );
  const eligibleAddons = selectedIds.size
    ? addons.filter((a) => {
        if (selectedPkgIncludeIds.has(a.id)) return false;
        const sw = Array.isArray(a.showWith) ? a.showWith.filter(Boolean) : [];
        if (sw.length === 0) return true;
        return sw.some((id) => selectedIds.has(id));
      })
    : [];
  const activeRetainers = showRetainers ? (catalog.retainers || []).filter((r) => r.active !== false) : [];
  const showSavings = bookingConfig.showSavings !== false;

  const quote = hasSqft
    ? calculateTenantPrice(packageIds, serviceIds, addonIds, travelFee, catalog, sqft, itemOptions)
    : (() => {
        const sumSel = (arr, ids) => arr.filter((x) => ids.includes(x.id)).reduce((s, x) => s + priceOf(x), 0);
        const base = sumSel(packages, packageIds) + sumSel(services, serviceIds);
        const addonTotal = sumSel(addons, addonIds);
        const subtotal = base + addonTotal + travelFee;
        const deposit = calculateDeposit(subtotal, bookingConfig?.deposit);
        return { base, addonTotal, travelFee, subtotal, deposit, balance: subtotal - deposit, tier: null };
      })();

  function buildLines() {
    const lines = [];
    packages.filter((p) => packageIds.includes(p.id)).forEach((p) => lines.push({ kind: "package", name: displayName(p), amount: priceOf(p) }));
    services.filter((s) => serviceIds.includes(s.id)).forEach((s) => lines.push({ kind: "service", name: displayName(s), amount: priceOf(s) }));
    addons.filter((a) => addonIds.includes(a.id)).forEach((a) => lines.push({ kind: "addon", name: displayName(a), amount: priceOf(a) }));
    return lines;
  }
  const lines = buildLines();
  const hasAny = packageIds.length + serviceIds.length + addonIds.length > 0;

  function goContinue() {
    if (!hasSelections()) return;
    setPricing(quote);
    router.push(nextStep("services"));
  }

  const steps = bookingSteps();
  const nextName = steps[steps.indexOf("services") + 1];
  const continueLabel = nextName === "schedule" ? "Continue to Scheduling" : "Continue to Checkout";
  const canGoBack = steps.indexOf("services") > 0;

  const svcAsCards = packages.length === 0 && services.length > 0;
  const showPackages = view === "packages" && packages.length > 0;
  const showServices = view === "services" || svcAsCards;

  // Summary label for the sticky bar.
  const selPkg = packages.find((p) => packageIds.includes(p.id));
  const svcCount = serviceIds.length;
  const addonCount = addonIds.length;
  const selSummary = (() => {
    const parts = [];
    if (selPkg) parts.push(displayName(selPkg));
    if (svcCount) parts.push(`${svcCount} service${svcCount > 1 ? "s" : ""}`);
    if (addonCount) parts.push(`${addonCount} upgrade${addonCount > 1 ? "s" : ""}`);
    return parts.join(" · ");
  })();

  const depLabel = depositLabel(pricingConfig?.deposit || bookingConfig?.deposit);
  const payInFull = depLabel === "Pay in full";

  // ── Variant grouping (§10): packages sharing a non-empty `group` key collapse
  // into ONE storefront card with a variant selector. Underlying product IDs are
  // never merged — selecting a variant selects that exact package id, so bookings,
  // invoices and fulfillment stay tied to the real record. A group of one behaves
  // like a normal single card.
  function buildPackageEntries(list) {
    const map = new Map();
    const entries = [];
    for (const p of list) {
      const gk = (p.group || "").trim();
      if (!gk) { entries.push({ group: false, key: p.id, pkg: p }); continue; }
      if (!map.has(gk)) {
        // Card heading for the group: explicit groupLabel if set, otherwise the
        // first variant's product title — never the internal group key.
        const e = { group: true, key: gk, label: (p.groupLabel && p.groupLabel.trim()) || displayName(p) || gk, variants: [] };
        map.set(gk, e); entries.push(e);
      }
      map.get(gk).variants.push(p);
    }
    return entries.map((e) =>
      e.group && e.variants.length === 1 ? { group: false, key: e.variants[0].id, pkg: e.variants[0] } : e
    );
  }
  const packageEntries = groupingEnabled
    ? buildPackageEntries(packages)
    : packages.map((p) => ({ group: false, key: p.id, pkg: p }));
  // Chosen variant of a group: a selected variant wins, else the user's pick, else first.
  function variantOf(entry) {
    const sel = entry.variants.find((v) => packageIds.includes(v.id));
    if (sel) return sel;
    return entry.variants.find((v) => v.id === groupChoice[entry.key]) || entry.variants[0];
  }
  // Short option label for a variant: explicit optionLabel, else the part of the
  // name after the shared group label, else the full name.
  function optLabel(entry, v) {
    if (v.optionLabel && v.optionLabel.trim()) return v.optionLabel.trim();
    const base = (entry.label || "").trim();
    const n = displayName(v);
    if (base && n.toLowerCase().startsWith(base.toLowerCase())) {
      const rest = n.slice(base.length).replace(/^[\s\-–—:·|]+/, "").trim();
      if (rest) return rest;
    }
    return n;
  }

  // Services for the hybrid strip under the packages (§5/§16): those not already
  // included in the selected package, featured first. Shows 3 by default and can
  // be expanded inline to the full list (no tab switch).
  const curatedPool = (() => {
    if (!(services.length && packages.length)) return [];
    const pool = services.filter((s) => !selectedPkgIncludeIds.has(s.id));
    return [...pool].sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0));
  })();
  const curated = stripExpanded ? curatedPool : curatedPool.slice(0, 3);

  // Canonical deliverable order: position of each service/addon in the catalog.
  // Used to sort a package's included items so the list keeps a STABLE order when
  // switching between grouped variants (shared items never jump around — only the
  // variant-specific ones appear/disappear in place).
  const includeOrder = (() => {
    const m = new Map();
    let i = 0;
    (services || []).forEach((s) => { if (!m.has(s.id)) m.set(s.id, i++); });
    (addons || []).forEach((a) => { if (!m.has(a.id)) m.set(a.id, i++); });
    return m;
  })();

  // "Get more for less" recommendation (§14): when à-la-carte services are picked
  // and no package is selected, suggest the package that includes ALL of them for
  // less than their combined price. Requiring a full superset guarantees no
  // requested deliverable is lost. Skipped when prices can't be reliably compared
  // (no size captured on a size-priced catalog).
  const recommendation = (() => {
    if (fromMode || packageIds.length || !serviceIds.length) return null;
    const sel = services.filter((s) => serviceIds.includes(s.id));
    let best = null;
    for (const pk of packages) {
      const inc = new Set(pk.includes || []);
      if (!serviceIds.every((id) => inc.has(id))) continue;
      const saving = sel.reduce((s, x) => s + priceOf(x), 0) - priceOf(pk);
      if (saving > 0 && (!best || saving > best.saving)) best = { pk, saving };
    }
    return best;
  })();
  function acceptRecommendation(rec) {
    const inc = new Set(rec.pk.includes || []);
    serviceIds.filter((id) => inc.has(id)).forEach((id) => toggleService(id));
    if (!packageIds.includes(rec.pk.id)) {
      togglePackage(rec.pk.id);
      bookingAnalytics.packageSelected({ id: rec.pk.id, amount: priceOf(rec.pk) });
    }
  }

  // Standalone service card — reused on the Individual Services tab and the
  // hybrid strip. Shows an "Included" state (not addable) when the selected
  // package already covers it (§13).
  function ServiceCard({ s }) {
    const on = serviceIds.includes(s.id);
    const inc = selectedPkgIncludeIds.has(s.id);
    const images = getImages(s);
    const hasDetails = s.description || getMedia(s).length > 0;
    const summary = s.summary || s.tagline || (s.description ? short(s.description, 110) : "");
    return (
      <div className={`pkg${on ? " on" : ""}`}>
        {anySvcImages && images[0] && (
          <div className="pthumb">
            {featuredBadges && s.featured && <span className="rec">Popular</span>}
            <img src={images[0]} alt={displayName(s)} />
          </div>
        )}
        <div className="pbody">
          <div className="phead">
            <div className="pn">{displayName(s)}</div>
            <div className="pprice">{displayPrice(s) || "—"}</div>
          </div>
          {showDescriptions && summary && <div className="tg">{summary}</div>}
          {!inc && <QtyOptionSelect item={s} />}
          <div className="cardspacer" />
          <div className="cardactions">
            {hasDetails && <button className="detlink" onClick={() => openDetails(s)}>{INFO}Details</button>}
            {inc
              ? <button className="selbtn inc">{CHECK}Included</button>
              : <button className="selbtn" onClick={() => selectService(s)}>{on ? <>{CHECK}Added</> : "Add to Booking"}</button>}
          </div>
        </div>
      </div>
    );
  }

  // Package card — single product, or a grouped set rendered as one card with a
  // variant selector.
  function PackageCard({ entry }) {
    const isGroup = entry.group;
    const pk = isGroup ? variantOf(entry) : entry.pkg;
    const on = packageIds.includes(pk.id);
    const images = getImages(pk);
    const names = pk.includeNames?.length ? pk.includeNames
      : (pk.includes || [])
          .slice()
          .sort((a, b) => (includeOrder.get(a) ?? 1e9) - (includeOrder.get(b) ?? 1e9))
          .map((sid) => (services.find((s) => s.id === sid) || addons.find((a) => a.id === sid))?.name)
          .filter(Boolean);
    const hasDetails = pk.description || getMedia(pk).length > 0;
    // Card pills: at most 4 differentiating inclusions, in catalog order (stable
    // across grouped variants), with complimentary-section duplicates removed. The
    // full list always lives in the Details popup; "+N more" opens it.
    const pillNames = names.filter((n) => !benefitTitleSet.has(String(n).trim().toLowerCase()));
    const MAX_PILLS = 4;
    const visiblePills = pillNames.slice(0, MAX_PILLS);
    const moreCount = Math.max(0, pillNames.length - visiblePills.length);
    const heading = isGroup ? entry.label : displayName(pk);
    const summary = pk.summary || pk.tagline || (pk.description ? short(pk.description, 120) : "");
    // Multi-select packages: each card adds/removes independently. Variants within
    // a group stay mutually exclusive (swapped below).
    const addLabel = on ? <>{CHECK}Added</> : "Add to Booking";
    return (
      <div className={`pkg${on ? " on" : ""}`}>
        {anyPkgImages && images[0]
          ? <div className="pthumb">{featuredBadges && pk.featured && <span className="rec">Recommended</span>}<img src={images[0]} alt={heading} /></div>
          : (featuredBadges && pk.featured && <span className="rec flat">Recommended</span>)}
        <div className="pbody">
          <div className="phead">
            <div className="pn">{heading}</div>
            <div className="pprice">{displayPrice(pk) || "—"}</div>
          </div>
          {showDescriptions && summary && <div className="tg">{summary}</div>}
          {isGroup && (
            <div className="varsel" role="tablist">
              {entry.variants.map((v) => (
                <button key={v.id} className={v.id === pk.id ? "on" : ""}
                  onClick={() => {
                    setGroupChoice((g) => ({ ...g, [entry.key]: v.id }));
                    if (on && !packageIds.includes(v.id)) {
                      togglePackage(pk.id); // drop the previously selected variant
                      togglePackage(v.id);  // select the newly chosen variant
                    }
                  }}>
                  {optLabel(entry, v)}
                  <span className="vp">{displayPrice(v) || "—"}</span>
                </button>
              ))}
            </div>
          )}
          {showSavings && (() => { const sv = savingsFor(pk); return sv > 0 ? <span className="save">Save {fmt(sv)} vs. à la carte</span> : null; })()}
          {!isGroup && <QtyOptionSelect item={pk} />}
          {(visiblePills.length > 0 || moreCount > 0) && (
            <div className="incl">
              <div className="incl-pills">
                {visiblePills.map((n, i) => <span key={i} className="incl-pill">{n}</span>)}
                {moreCount > 0 && (
                  <button type="button" className="incl-pill more" onClick={() => openDetails(pk, true)}>+{moreCount} more</button>
                )}
              </div>
            </div>
          )}
          <div className="cardspacer" />
          <div className="cardactions">
            {hasDetails && <button className="detlink" onClick={() => openDetails(pk, true)}>{INFO}Details</button>}
            <button className="selbtn" onClick={() => selectPackage(pk)}>{addLabel}</button>
          </div>
        </div>
      </div>
    );
  }

  const recBanner = recommendation && (
    <div className="recx">
      <div className="rt">
        <b>Get more for less</b>
        <span>The {displayName(recommendation.pk)} includes your selected services and more — save {fmt(recommendation.saving)} by switching.</span>
      </div>
      <button onClick={() => acceptRecommendation(recommendation)}>
        Switch to {displayName(recommendation.pk)} · {displayPrice(recommendation.pk)}
      </button>
    </div>
  );

  return (
    <div className={`bkg ${sfClasses}`} style={shellStyle}>
      <style dangerouslySetInnerHTML={{ __html: BKG_CSS }} />
      <StepProgress current="services" />
      <div className="shell">
        {canGoBack && (
          <button className="backbtn" onClick={() => router.push(prevStep("services"))}>{BACK} Back</button>
        )}
        <div className="head" style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
          <div>
            <h1>{form?.headline || "Choose Your Listing Media"}</h1>
            <p>{form?.intro || "Select a package or build your own."}</p>
          </div>
          {hasSqft && (
            <span className="sqftchip" title="Set on the Property step">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/></svg>
              {Number(sqft).toLocaleString()} {pricingMode === "photos" ? "photos" : pricingMode === "custom" ? customLabel : unitLabel}
            </span>
          )}
        </div>

        {/* Size prompt — shown only when the catalog prices by size and none was
            captured yet (e.g. a form that skips the Property step). When Property
            runs, size arrives pre-filled and this is hidden. */}
        {needsSize && !hasSqft && (
          <section className="block first" style={{ marginTop: 22 }}>
            <div style={{ border: "1.5px solid var(--line-2)", borderRadius: "var(--r)", background: "var(--brand-soft)", padding: "18px 20px", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 200 }}>
                <div style={{ fontSize: 15, fontWeight: 800, color: "var(--ink)" }}>See pricing for your property</div>
                <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 3 }}>
                  Enter the {pricingMode === "photos" ? "number of photos" : pricingMode === "custom" ? customLabel : "interior square footage"} to show exact prices.
                </div>
              </div>
              <div className="szin" style={{ position: "relative", width: 190 }}>
                <input type="number" inputMode="numeric" value={squareFootage}
                  onChange={(e) => setSquareFootage(e.target.value)}
                  placeholder={pricingMode === "photos" ? "e.g. 30" : isMetric ? "e.g. 220" : "e.g. 2,400"}
                  style={{ width: "100%", height: 46, borderRadius: 11, border: "1.5px solid var(--line-2)", padding: "0 52px 0 14px", fontSize: 15, fontWeight: 600, background: "#fff", color: "var(--ink)" }} />
                <span style={{ position: "absolute", right: 14, top: "50%", transform: "translateY(-50%)", fontSize: 13, color: "var(--muted)", fontWeight: 600, pointerEvents: "none" }}>
                  {pricingMode === "photos" ? "photos" : pricingMode === "custom" ? customLabel : unitLabel}
                </span>
              </div>
            </div>
          </section>
        )}

        {packages.length > 0 && services.length > 0 && (
          <div className="segctl" role="tablist">
            <button className={view === "packages" ? "on" : ""} onClick={() => setView("packages")}>Packages</button>
            <button className={view === "services" ? "on" : ""} onClick={() => setView("services")}>Individual Services</button>
          </div>
        )}

        {/* PACKAGES */}
        {showPackages && (
          <section className="block first">
            {recBanner}
            <div className="pkgs">
              {packageEntries.map((entry) => <PackageCard key={entry.key} entry={entry} />)}
            </div>

            {/* Complimentary benefits — per-form merchandising, below the package
                grid and above recommended services. Only on the Packages view. */}
            <BenefitsSection config={packageBenefits} />

            {/* Hybrid strip — surface a few individual services alongside the packages */}
            {curated.length > 0 && (
              <div className="strip">
                <div className="striphead">
                  <h3>{packageIds.length ? "Enhance your package" : "Popular individual services"}</h3>
                  {curatedPool.length > 3 && (
                    <button className="viewall" onClick={() => setStripExpanded((v) => !v)}>
                      {stripExpanded ? "Show fewer" : `View all ${curatedPool.length} individual services`}
                    </button>
                  )}
                </div>
                <div className="trio">
                  {curated.map((s) => <ServiceCard key={s.id} s={s} />)}
                </div>
              </div>
            )}
          </section>
        )}

        {/* INDIVIDUAL SERVICES */}
        {showServices && services.length > 0 && (
          <section className="block first">
            {!svcAsCards && <><div className="seclabel">Individual services</div><div className="secsub">Add only what this property needs.</div></>}
            <div className="svcs">
              {services.map((s) => <ServiceCard key={s.id} s={s} />)}
            </div>
          </section>
        )}

        {/* OPTIONAL UPGRADES — revealed only after a selection */}
        {eligibleAddons.length > 0 && (
          <section className="block">
            <div className="uphead">
              <h2>Optional upgrades</h2>
              <p>Enhance your listing with additional services.</p>
            </div>
            <div className="uprows">
              {eligibleAddons.map((a) => {
                const on = addonIds.includes(a.id);
                const hasDetails = a.description || getMedia(a).length > 0;
                return (
                  <div key={a.id} className={`uprow${on ? " on" : ""}`} onClick={() => selectAddon(a)}>
                    <span className="box">{CHECK}</span>
                    <span className="mid">
                      <span className="anm">{displayName(a)}</span>
                      {a.description && <span className="ab">{short(a.description, 90)}</span>}
                      {hasDetails && <button className="detbtn" onClick={(e) => { e.stopPropagation(); openDetails(a); }}>{INFO}Details</button>}
                      {a.quantityOptions?.length > 0 && <QtyOptionSelect item={a} />}
                    </span>
                    <span className="ap">+{displayPrice(a)}</span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* ONGOING PLANS (retainers) — config-gated */}
        {activeRetainers.length > 0 && (
          <section className="block">
            <div className="seclabel">Ongoing plans</div>
            <div className="secsub">Optional · invoiced separately from this booking.</div>
            <div className="uprows">
              {activeRetainers.map((r) => {
                const on = (retainerIds || []).includes(r.id);
                const per = r.interval === "year" ? "yr" : r.interval === "quarter" ? "qtr" : "mo";
                return (
                  <div key={r.id} className={`ret${on ? " on" : ""}`} onClick={() => toggleRetainer(r.id)}>
                    <span className="box">{CHECK}</span>
                    <span className="mid">
                      <span className="anm">{displayName(r)}</span>
                      {r.description && <span className="ab" style={{ display: "block", fontSize: 12, color: "var(--muted)", marginTop: 2 }}>{short(r.description, 120)}</span>}
                    </span>
                    {Number(r.price) > 0 && <span className="ap">{formatPrice(Number(r.price))}/{per}</span>}
                  </div>
                );
              })}
            </div>
            <p style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 9 }}>Invoiced separately — not added to this booking&apos;s total.</p>
          </section>
        )}
      </div>

      {/* Expandable order details sheet */}
      {sheetOpen && hasAny && (
        <>
          <div className="scrim" onClick={() => setSheetOpen(false)} />
          <div className="sheet">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h4 style={{ margin: 0 }}>Order details</h4>
              <button onClick={() => setSheetOpen(false)} style={{ background: "none", border: "none", fontSize: 22, lineHeight: 1, color: "#9CA0A6", cursor: "pointer" }}>×</button>
            </div>
            {lines.map((l, i) => (
              <div className="sline" key={i}>
                <span>{l.kind !== "package" && <em>{l.kind === "addon" ? "Upgrade" : "Service"}</em>}{l.name}</span>
                <span className="v">{l.kind === "package" ? "" : "+"}{fmt(l.amount)}</span>
              </div>
            ))}
            <div className="sdiv" />
            <div className="sline"><span>Total</span><span className="v">{fmt(quote.subtotal)}</span></div>
            {!payInFull && <div className="dep"><span>Due today (deposit)</span><span>{fmt(quote.deposit)}</span></div>}
            {!payInFull && <div className="dep"><span>Balance at delivery</span><span>{fmt(quote.balance)}</span></div>}
            {fromMode && (
              <p style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 10, lineHeight: 1.45 }}>
                Prices start from the smallest property size — we&apos;ll confirm the exact total from your square footage. Travel fees, if any, are shown at checkout.
              </p>
            )}
          </div>
        </>
      )}

      {/* STICKY SUMMARY BAR */}
      <div className="sbar">
        <div className="inner">
          {hasAny ? (
            <div className="ml">
              {selSummary && <span className="sel">{selSummary}</span>}
              <span className="tot">
                <b>{fmt(quote.subtotal)}</b>
                {!payInFull && <s>{fmt(quote.deposit)} due today</s>}
              </span>
              <button className="dtl" onClick={() => setSheetOpen((o) => !o)}>{sheetOpen ? "Hide details" : "Order details"}</button>
            </div>
          ) : (
            <div className="ml empty">
              <b>Select your listing media</b>
              <s>Choose a package or individual service.</s>
            </div>
          )}
          <button className="mcta" disabled={!hasSelections()} onClick={goContinue}>{continueLabel} {ARROW}</button>
        </div>
      </div>

      {lightboxItem && (() => {
        const it = lightboxItem.item;
        const kind = packages.some((p) => p.id === it.id) ? "package"
          : services.some((s) => s.id === it.id) ? "service"
          : addons.some((a) => a.id === it.id) ? "addon" : null;
        const selected = kind === "package" ? packageIds.includes(it.id)
          : kind === "service" ? serviceIds.includes(it.id)
          : kind === "addon" ? addonIds.includes(it.id) : false;
        const included = selectedPkgIncludeIds.has(it.id);

        // What's-included names, sorted to the catalog order so they stay stable
        // across variant switches (shared items never jump around).
        const inclNames = it.includeNames?.length ? it.includeNames
          : (it.includes || [])
              .slice()
              .sort((a, b) => (includeOrder.get(a) ?? 1e9) - (includeOrder.get(b) ?? 1e9))
              .map((sid) => (services.find((s) => s.id === sid) || addons.find((a) => a.id === sid))?.name)
              .filter(Boolean);

        // Variant group this package belongs to (if any), for the in-popup selector.
        const grpEntry = kind === "package"
          ? packageEntries.find((e) => e.group && e.variants.some((v) => v.id === it.id))
          : null;
        const variants = grpEntry
          ? grpEntry.variants.map((v) => ({ id: v.id, label: optLabel(grpEntry, v), price: displayPrice(v) }))
          : null;
        const siblingSelected = !!grpEntry && grpEntry.variants.some((v) => v.id !== it.id && packageIds.includes(v.id));

        // Re-point the popup at another variant WITHOUT touching the cart (preview
        // only). Keeps the storefront card in sync via groupChoice.
        const rebuild = (nextItem) => setLightboxItem({
          item: nextItem,
          images: getImages(nextItem),
          media: getMedia(nextItem),
          price: displayPrice(nextItem),
          addonList: lightboxItem.addonList?.length ? addonsForPackage(nextItem) : [],
        });
        const onSelectVariant = (vid) => {
          const nv = grpEntry?.variants.find((v) => v.id === vid);
          if (!nv) return;
          setGroupChoice((g) => ({ ...g, [grpEntry.key]: vid }));
          rebuild(nv);
        };

        const actionIncluded = included && kind !== "package";
        let actionLabel = "Add to Booking";
        if (selected) actionLabel = "Remove from Booking";
        else if (siblingSelected) actionLabel = "Switch Package";

        const onAction = () => {
          if (siblingSelected && !selected && grpEntry) {
            // Swap the group's cart selection to this variant — never a duplicate.
            grpEntry.variants.forEach((v) => { if (v.id !== it.id && packageIds.includes(v.id)) togglePackage(v.id); });
            selectPackage(it);
            setLightboxItem(null);
            return;
          }
          if (kind === "package") selectPackage(it);
          else if (kind === "service") selectService(it);
          else if (kind === "addon") selectAddon(it);
          if (!selected) setLightboxItem(null); // close after adding; stay open after removing
        };

        return (
          <ProductLightbox
            item={it}
            media={lightboxItem.media}
            price={lightboxItem.price}
            includeNames={inclNames}
            addonList={lightboxItem.addonList || []}
            addonIds={addonIds}
            onToggleAddon={selectAddon}
            priceFor={displayPrice}
            benefits={kind === "package" ? packageBenefits : null}
            tierLabel={tierLabel}
            variants={variants}
            onSelectVariant={onSelectVariant}
            actionLabel={actionLabel}
            actionIncluded={actionIncluded}
            onAction={onAction}
            onClose={() => setLightboxItem(null)}
          />
        );
      })()}
    </div>
  );
}
