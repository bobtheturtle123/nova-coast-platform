"use client";

// Vimeo is hidden until the Vimeo app is approved (the video_files scope +
// downloads require Vimeo approval / a paid plan). Flip to true to re-enable.
const VIMEO_ENABLED = false;

import { useEffect, useState, useCallback } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { auth } from "@/lib/firebase";
import { isDemo, getDemoSettingsTenant, DEMO_TEAM } from "@/lib/demoData";
import AryeoImport from "@/components/dashboard/AryeoImport";
import { useToast } from "@/components/Toast";
import { useTenantSettings } from "@/lib/TenantSettingsContext";
import { getAppUrl } from "@/lib/appUrl";
import { getEffectivePlan, getSeatLimit } from "@/lib/plans";

// ─── Settings hi-fi chrome (TOC + section cards) ─────────────────────────────
// Visual layer from the "Settings Hi-Fi" design. All field logic/saves are
// unchanged; this just restyles the page shell, accordion headers and TOC.
const SETTINGS_TOC = [
  ["identity", "Business & Branding"],
  ["pricing", "Pricing"],
  ["booking", "Booking & deposit"],
  ["scheduling", "Scheduling & policies"],
  ["team", "Team rates"],
  ["comms", "Notifications"],
  ["integrations", "Integrations"],
];

const _ico = (d) => (
  <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
    <path strokeLinecap="round" strokeLinejoin="round" d={d} />
  </svg>
);
const SETTINGS_ICONS = {
  identity:     _ico("M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0H5m14 0h2M5 21H3m4-4h.01M7 13h.01M7 9h.01M11 17h.01M11 13h.01M11 9h.01"),
  pricing:      _ico("M7 7h.01M7 3h5a1.99 1.99 0 011.414.586l7 7a2 2 0 010 2.828l-5 5a2 2 0 01-2.828 0l-7-7A1.99 1.99 0 013 9V4a1 1 0 011-1z"),
  booking:      _ico("M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"),
  scheduling:   _ico("M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"),
  team:         _ico("M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"),
  comms:        _ico("M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"),
  integrations: _ico("M11 4a2 2 0 114 0v1a1 1 0 001 1h3a1 1 0 011 1v3a1 1 0 01-1 1h-1a2 2 0 100 4h1a1 1 0 011 1v3a1 1 0 01-1 1h-3a1 1 0 01-1-1v-1a2 2 0 10-4 0v1a1 1 0 01-1 1H7a1 1 0 01-1-1v-3a1 1 0 00-1-1H4a2 2 0 110-4h1a1 1 0 001-1V7a1 1 0 011-1h3a1 1 0 001-1V4z"),
  // ── new-IA category icons ──
  business:     _ico("M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0H5m14 0h2M5 21H3m4-4h.01M7 13h.01M7 9h.01M11 17h.01M11 13h.01M11 9h.01"),
  travel:       _ico("M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z M15 11a3 3 0 11-6 0 3 3 0 016 0z"),
  teamrates:    _ico("M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"),
  clientportal: _ico("M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"),
  policies:     _ico("M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"),
  notifications:_ico("M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"),
};

// ─── New information architecture: 10 categories in 4 groups ─────────────────
// Secondary navigation inside Settings (the global dashboard sidebar/header are
// kept). Each category renders on its own; URL is driven by ?section=<key>.
const SETTINGS_GROUPS = [
  { label: "Business", items: [
    { key: "business", label: "Business & Branding" },
    { key: "pricing",  label: "Pricing" },
  ]},
  { label: "Operations", items: [
    { key: "booking",    label: "Booking & Checkout" },
    { key: "scheduling", label: "Scheduling" },
    { key: "travel",     label: "Travel Fees" },
    { key: "teamrates",  label: "Team Rates" },
  ]},
  { label: "Customer Experience", items: [
    { key: "clientportal", label: "Client Portal & Delivery" },
    { key: "policies",     label: "Policies & Discounts" },
  ]},
  { label: "Preferences", items: [
    { key: "notifications", label: "Notifications" },
    { key: "integrations",  label: "Integrations" },
  ]},
];
const SETTINGS_KEYS = SETTINGS_GROUPS.flatMap((g) => g.items.map((i) => i.key));
const SETTINGS_META = {
  business:     { title: "Business & Branding",      desc: "Your business details, contact info, brand identity and regional preferences." },
  pricing:      { title: "Pricing",                  desc: "How you price shoots — pricing model, measurement units and tiers." },
  booking:      { title: "Booking & Checkout",       desc: "Deposits, booking form behavior, service selection and checkout preferences." },
  scheduling:   { title: "Scheduling",               desc: "Availability, appointment timing, booking limits and photographer assignment." },
  travel:       { title: "Travel Fees",              desc: "Service-area limits, travel charges and the travel origin used to calculate them." },
  teamrates:    { title: "Team Rates",               desc: "Internal compensation rates used for cost and payout calculations." },
  clientportal: { title: "Client Portal & Delivery", desc: "Portal access, online booking and how listings are delivered to clients." },
  policies:     { title: "Policies & Discounts",     desc: "Cancellation and rescheduling rules, promo codes and legal terms." },
  notifications:{ title: "Notifications",            desc: "Email and text templates, events, recipients and channels." },
  integrations: { title: "Integrations",             desc: "Connected apps and services. Credentials are never shown here." },
};

const SETTINGS_CSS = `
.set .set-grid{display:grid;grid-template-columns:220px 1fr;gap:30px;align-items:start;max-width:1280px;margin:0 auto;padding:4px 24px 130px;}
.set .set-toc{position:sticky;top:20px;display:flex;flex-direction:column;gap:2px;}
.set .set-toc .t{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#9CA3AF;padding:6px 10px;}
.set .set-toc button{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:8px 10px;border:none;background:none;border-radius:8px;cursor:pointer;font:inherit;font-size:13px;font-weight:500;color:#4B5261;transition:background .12s,color .12s;}
.set .set-toc button:hover{background:#fff;color:#0F172A;}
.set .set-toc button.on{background:#EEF4FA;color:#1E5A8A;font-weight:600;}
.set .set-toc .num{width:22px;height:22px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;background:#EDF0F4;color:#6B7280;flex-shrink:0;transition:background .12s,color .12s;}
.set .set-toc button.on .num{background:#3486cf;color:#fff;}
.set .set-section{background:#fff;border:1px solid #E9ECF0;border-radius:16px;overflow:hidden;transition:box-shadow .15s;scroll-margin-top:16px;}
.set .set-section.open{box-shadow:0 6px 22px rgba(15,23,42,.06);}
.set .set-head{display:flex;align-items:center;gap:16px;padding:18px 20px;cursor:pointer;width:100%;text-align:left;background:none;border:none;font:inherit;transition:background .12s;}
.set .set-head:hover{background:#FAFAFA;}
.set .set-head .ic{width:44px;height:44px;border-radius:12px;flex-shrink:0;background:linear-gradient(135deg,#EEF4FA,#fff);color:#3486cf;display:flex;align-items:center;justify-content:center;border:1px solid #DAE6F4;}
.set .set-head .ic svg{width:22px;height:22px;}
.set .set-head .bd{flex:1;min-width:0;}
.set .set-head .ti{display:block;font-size:16px;font-weight:800;color:#0F172A;letter-spacing:-.3px;}
.set .set-head .de{display:block;font-size:12.5px;color:#6B7280;margin-top:2px;}
.set .set-head .chev{color:#9CA3AF;flex-shrink:0;transition:transform .18s;display:flex;}
.set .set-section.open .set-head .chev{transform:rotate(90deg);}
.set .set-pill{font-size:11.5px;font-weight:700;padding:4px 11px;border-radius:99px;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;flex-shrink:0;}
.set .set-pill svg{width:12px;height:12px;}
.set .set-pill.done{background:#ECFDF5;color:#059669;border:1px solid #A7F3D0;}
.set .set-pill.todo{background:#FEF3C7;color:#92400E;border:1px solid #FCD34D;}
.set .set-pill.info{background:#EEF4FA;color:#1E5A8A;border:1px solid #DAE6F4;}
.set .plain{display:flex;gap:11px;align-items:flex-start;background:#EEF4FA;border:1px solid #DAE6F4;border-radius:11px;padding:14px 16px;margin:24px 0 22px;}
.set .plain svg{width:18px;height:18px;color:#3486cf;flex-shrink:0;margin-top:1px;}
.set .plain p{margin:0;font-size:13px;color:#1E5A8A;line-height:1.5;}
.set .plain b{font-weight:700;}
.set .setup{background:#fff;border:1px solid #E9ECF0;border-radius:16px;padding:18px 20px;margin:0 auto 16px;max-width:1280px;box-shadow:0 1px 2px rgba(15,23,42,.03);}
.set .setup .top{display:flex;align-items:center;gap:14px;}
.set .setup .ring{position:relative;width:52px;height:52px;flex-shrink:0;}
.set .setup .ring svg{transform:rotate(-90deg);}
.set .setup .ring .pct{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:800;color:#3486cf;}
.set .setup .copy .t{font-size:16px;font-weight:800;letter-spacing:-.2px;color:#0F172A;}
.set .setup .copy .s{font-size:13px;color:#5B6472;margin-top:2px;}
.set .checklist{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-top:16px;}
.set .check{display:flex;align-items:center;gap:9px;padding:9px 11px;border:1px solid #E9ECF0;border-radius:10px;background:#FAFAFA;font-size:12.5px;font-weight:600;color:#475569;cursor:pointer;text-align:left;font-family:inherit;transition:border-color .12s,background .12s;}
.set .check:hover{border-color:#C7D2E8;background:#fff;}
.set .check .mark{width:20px;height:20px;border-radius:50%;flex-shrink:0;display:flex;align-items:center;justify-content:center;}
.set .check.done .mark{background:#059669;color:#fff;}
.set .check.todo .mark{background:#fff;border:2px dashed #CBD5E1;}
.set .check .mark svg{width:12px;height:12px;}
@media(max-width:680px){.set .checklist{grid-template-columns:1fr;}}
/* ── Readability: separate inner groups, darken faint text, add air ── */
.set .set-section .card{background:#FBFBFD;border:1px solid #EAEDF1;box-shadow:none;border-radius:14px;padding:20px;}
.set .set-section .card + .card{margin-top:18px;}
.set .set-section .pt-2.pb-4{padding:18px 22px 22px;}
.set .text-gray-400{color:#6B7280;}      /* faint helper text -> readable gray */
.set .text-gray-500{color:#52555C;}
.set .label-field{color:#0F172A;font-weight:600;font-size:13px;}
.set .field-help{font-size:12.5px;color:#5B6472;line-height:1.5;}
.set .set-section h2{font-size:15px;}
.set .set-section h3{font-size:14px;color:#0F172A;}
.set .input-field{height:40px;font-size:14px;}
.set .input-field:focus{border-color:#3486cf;box-shadow:0 0 0 3px rgba(52,134,207,.12);}
/* ── Notification pill buttons (Email / Text On-Off) ── */
.set .notif{display:flex;align-items:center;gap:14px;padding:14px 0;border-bottom:1px solid #F1F3F6;}
.set .notif:last-child{border-bottom:none;}
.set .notif .info{flex:1;min-width:0;}
.set .notif .info .t{font-size:13.5px;font-weight:700;color:#0F172A;}
.set .notif .info .s{font-size:12px;color:#6B7280;margin-top:2px;}
.set .notif .pills{display:flex;gap:8px;flex-shrink:0;}
.set .pill{display:inline-flex;align-items:center;gap:7px;cursor:pointer;height:34px;padding:0 12px;border-radius:9px;font-size:12.5px;font-weight:700;border:1.5px solid #E9ECF0;background:#fff;color:#94A3B8;font-family:inherit;transition:all .12s;}
.set .pill .led{width:8px;height:8px;border-radius:50%;background:#CBD5E1;}
.set .pill .state{font-size:11px;font-weight:700;}
.set .pill.on{background:#ECFDF5;border-color:#A7F3D0;color:#059669;}
.set .pill.on .led{background:#059669;}
.set .pill.locked{cursor:not-allowed;opacity:.55;}
/* ── Choice cards (pricing mode, etc.) ── */
.set .choices2{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
.set .choice{position:relative;text-align:left;cursor:pointer;padding:16px;border-radius:12px;border:1.5px solid #E9ECF0;background:#fff;font-family:inherit;transition:all .12s;}
.set .choice:hover{border-color:#C7D2E8;}
.set .choice.on{border-color:#3486cf;background:#EEF4FA;}
.set .choice .ct{font-size:14px;font-weight:800;color:#0F172A;padding-right:26px;}
.set .choice .cs{font-size:12.5px;color:#5B6472;margin-top:4px;line-height:1.45;}
.set .choice .pick{width:18px;height:18px;border-radius:50%;border:2px solid #CBD5E1;position:absolute;top:14px;right:14px;display:flex;align-items:center;justify-content:center;}
.set .choice.on .pick{border-color:#3486cf;}
.set .choice.on .pick::after{content:'';width:8px;height:8px;border-radius:50%;background:#3486cf;}
/* ── De-clutter the Scheduling section: more air between sub-blocks ── */
.set #set-scheduling .card{padding:24px 26px;}
.set #set-scheduling .card > div + div,
.set #set-scheduling .pt-4{padding-top:24px;margin-top:8px;}
.set #set-scheduling h3{font-size:14px;color:#0F172A;margin-bottom:5px;}
.set #set-scheduling .grid{gap:18px;}
.set #set-scheduling label.label-field{margin-bottom:5px;}
.set #set-scheduling .input-field{margin-top:2px;}
.set #set-scheduling p.text-xs{line-height:1.5;}
.set .field-help{font-size:12px;color:#6B7280;line-height:1.45;margin:-2px 0 6px;}
.set .field-eg{font-size:11.5px;color:#9CA3AF;font-style:italic;margin-top:5px;}
.set .adv-tag{font-size:9.5px;font-weight:800;letter-spacing:.05em;text-transform:uppercase;color:#94A3B8;border:1px solid #E9ECF0;border-radius:5px;padding:1px 5px;margin-left:7px;vertical-align:middle;}
.set.simple .adv{display:none !important;}
.set .viewbar{display:flex;align-items:center;justify-content:space-between;gap:14px;max-width:1280px;margin:0 auto 16px;padding:0 24px;}
.set .viewbar .hint{font-size:12.5px;color:#6B7280;}
.set .seg{display:inline-flex;background:#EDF0F4;border-radius:10px;padding:3px;gap:2px;flex-shrink:0;}
.set .seg button{border:none;background:transparent;cursor:pointer;font:inherit;font-size:12.5px;font-weight:600;color:#6B7280;padding:7px 14px;border-radius:8px;}
.set .seg button.on{background:#fff;color:#0F172A;box-shadow:0 1px 3px rgba(15,23,42,.10);}
@media(max-width:900px){.set .viewbar{padding-left:16px;padding-right:16px;flex-wrap:wrap;}}
@media(max-width:900px){.set .set-grid{grid-template-columns:1fr;gap:14px;padding-left:16px;padding-right:16px;}.set .set-toc{display:none;}.set .setup{margin-left:16px;margin-right:16px;}}

/* ═══ New IA: section-based navigation shell ═══════════════════════════════ */
.set .set-shell{display:grid;grid-template-columns:220px minmax(0,1fr);gap:32px;align-items:start;max-width:1440px;margin:0 auto;padding:4px 28px 120px;}
.set .set-nav{position:sticky;top:20px;display:flex;flex-direction:column;gap:14px;}
.set .set-nav-group{display:flex;flex-direction:column;gap:2px;}
.set .set-nav-label{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#9CA3AF;padding:2px 10px 4px;}
.set .set-nav-btn{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 11px;border:none;background:none;border-radius:9px;cursor:pointer;font:inherit;font-size:13.5px;font-weight:500;color:#4B5261;transition:background .12s,color .12s;}
.set .set-nav-btn:hover{background:#fff;color:#0F172A;}
.set .set-nav-btn.on{background:#EEF4FA;color:#1E5A8A;font-weight:600;}
.set .set-nav-btn .ic{width:18px;height:18px;flex-shrink:0;color:#9CA3AF;display:flex;}
.set .set-nav-btn .ic svg{width:18px;height:18px;}
.set .set-nav-btn.on .ic{color:#3486cf;}
.set .set-main2{min-width:0;display:flex;flex-direction:column;gap:22px;}
.set .set-main2 > .set-cat-wrap{display:contents;}
.set .set-cat-wrap .pt-2.pb-4{display:flex;flex-direction:column;gap:22px;padding:0;}
.set .set-cat-head{margin-bottom:2px;}
.set .set-cat-head .ti{font-size:23px;font-weight:800;letter-spacing:-.4px;color:#0F172A;}
.set .set-cat-head .de{font-size:13.5px;color:#5B6472;margin-top:4px;line-height:1.5;max-width:720px;}
/* content cards inside the new shell: subtle panels, not heavy nested cards */
.set .set-main2 .card{background:#fff;border:1px solid #EAEDF1;box-shadow:none;border-radius:10px;padding:24px;}
.set .set-main2 .card + .card{margin-top:0;}
.set .set-main2 h2{font-size:17px;font-weight:800;color:#0F172A;}
.set .set-main2 h3{font-size:15px;font-weight:700;color:#0F172A;}
.set .set-main2 .input-field{height:42px;font-size:14px;}
.set .set-main2 .input-field:focus{border-color:#3486cf;box-shadow:0 0 0 3px rgba(52,134,207,.12);}
.set .set-cat-divider{height:1px;background:#EEF0F3;border:none;margin:0;}
/* mobile category selector (hidden on desktop) */
.set .set-mobile-nav{display:none;}
.set .set-mobile-nav select{width:100%;height:46px;font-size:16px;font-weight:600;color:#0F172A;border:1.5px solid #E2E6EC;border-radius:10px;padding:0 14px;background:#fff;font-family:inherit;}
@media(max-width:1024px){
  .set .set-shell{grid-template-columns:1fr;gap:18px;padding:4px 16px 110px;}
  .set .set-nav{display:none;}
  .set .set-mobile-nav{display:block;position:sticky;top:0;z-index:5;background:var(--dash-bg,#F6F7F9);padding:8px 0 10px;margin:0 0 4px;}
  .set .set-main2 .card{padding:18px;}
  .set .set-cat-head .ti{font-size:21px;}
}
`;

// ─── Notification definitions (shared with notifications page) ───────────────

const CUSTOMER_NOTIFICATIONS = [
  { id: "order_confirmation",    label: "Order Confirmation",    description: "Sent when a client submits a new booking request.",               channels: ["email", "sms"] },
  { id: "appointment_scheduled", label: "Appointment Scheduled", description: "Sent when a shoot date and time are confirmed.",                   channels: ["email", "sms"] },
  { id: "appointment_reminder",  label: "Appointment Reminder",  description: "Sent 24 hours before an upcoming shoot.",                          channels: ["email", "sms"] },
  { id: "appointment_canceled",  label: "Appointment Canceled",  description: "Sent when a booking is canceled.",                                 channels: ["email", "sms"] },
  { id: "listing_delivered",     label: "Listing Delivered",     description: "Sent when your media is delivered to the agent.",                  channels: ["email", "sms"] },
  { id: "payment_required",      label: "Payment Required",      description: "Sent when a payment (deposit or balance) is due.",                 channels: ["email"] },
];

const TEAM_NOTIFICATIONS = [
  { id: "team_order_received",        label: "New Order Received",    description: "Sent to you when a new booking is submitted.",                     channels: ["email", "sms"] },
  { id: "team_appointment_assigned",  label: "Appointment Assigned",  description: "Sent to a photographer when assigned to a shoot.",                 channels: ["email", "sms"] },
  { id: "team_appointment_reminder",  label: "Team Shoot Reminder",   description: "Sent to the assigned photographer 24 hours before a shoot.",       channels: ["email", "sms"] },
  { id: "team_revision_request",      label: "Revision Request",      description: "Sent to you when an agent submits a revision request on a delivered gallery.", channels: ["email", "sms"] },
];

const SMS_PLANS_LIST = ["studio", "pro", "scale", "unlimited"];

function NotifToggleRow({ notif, pref, plan, onToggle }) {
  const emailOn  = pref?.channels?.email !== false;
  const smsOn    = pref?.channels?.sms   !== false;
  const smsOk    = SMS_PLANS_LIST.includes(plan);
  return (
    <div className="notif">
      <div className="info">
        <div className="t">{notif.label}</div>
        <div className="s">{notif.description}</div>
      </div>
      <div className="pills">
        {notif.channels.includes("email") && (
          <button type="button" onClick={() => onToggle("email")} className={`pill ${emailOn ? "on" : ""}`}>
            <span className="led" />Email<span className="state">{emailOn ? "On" : "Off"}</span>
          </button>
        )}
        {notif.channels.includes("sms") && (
          <button type="button" onClick={() => smsOk && onToggle("sms")}
            title={!smsOk ? "Texting is available on Studio plan and above" : undefined}
            className={`pill ${!smsOk ? "locked" : smsOn ? "on" : ""}`}>
            <span className="led" />Text<span className="state">{!smsOk ? "Studio+" : smsOn ? "On" : "Off"}</span>
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Staff Access Section ─────────────────────────────────────────────────────
function StaffAccessSection({ tenant }) {
  const isSolo = getEffectivePlan(tenant) === "solo";
  const seatLimit = getSeatLimit(getEffectivePlan(tenant), tenant?.addonSeats || 0);
  const [members,     setMembers]     = useState([]);
  const [loading,     setLoading]     = useState(true);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole,  setInviteRole]  = useState("photographer");
  const [sending,     setSending]     = useState(false);
  const [msg,         setMsg]         = useState("");

  function loadMembers() {
    if (isDemo()) { setMembers(DEMO_TEAM); setLoading(false); return; }
    auth.currentUser?.getIdToken().then(async (token) => {
      const res = await fetch("/api/dashboard/team", { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) { const d = await res.json(); setMembers(d.members || d.team || []); }
      setLoading(false);
    });
  }

  useEffect(() => { loadMembers(); }, []);

  async function sendInvite() {
    if (!inviteEmail.trim()) return;
    setSending(true); setMsg("");
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/dashboard/team/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
    });
    const data = await res.json();
    if (res.ok) {
      setMsg(data.emailFailed ? `Email failed - share: ${data.inviteUrl}` : `Invite sent to ${inviteEmail.trim()}`);
      setInviteEmail("");
      loadMembers();
    } else {
      setMsg(data.error || "Failed to send.");
    }
    setSending(false);
    setTimeout(() => setMsg(""), 8000);
  }

  async function removeMember(id) {
    if (!window.confirm("Remove this team member / revoke access?")) return;
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/team/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    setMembers((prev) => prev.filter((m) => m.id !== id));
  }

  return (
    <div id="settings-staff-access" className="card mt-6 scroll-mt-24">
      <h2 className="font-semibold text-[#0F172A] text-base mb-1">Team Members</h2>
      <p className="text-sm text-gray-500 mb-5">
        Invite photographers, assistants, and staff. They appear on the Team page and in the booking scheduler.
        Full profiles (pay rates, skills, hours) can be set on the <a href="/dashboard/team" className="text-[#3486cf] hover:underline">Team page</a>.
      </p>

      {/* Invite form - hidden on solo plan */}
      {isSolo || (seatLimit !== null && (members.length + 1) >= seatLimit) ? (
        <div className="flex items-center gap-3 p-4 mb-4 border border-amber-200 bg-amber-50 rounded-xl">
          <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0">
            <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" className="text-amber-600">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-amber-800">
              {isSolo ? "Team invites require Studio plan or above" : `Seat limit reached (${seatLimit} seats on your plan)`}
            </p>
            <p className="text-xs text-amber-700 mt-0.5">
              {isSolo
                ? "The Solo plan is for individual photographers."
                : "Remove a member or upgrade to add more."}
            </p>
          </div>
          <a href="/dashboard/billing" className="flex-shrink-0 text-xs font-semibold text-[#3486cf] hover:underline whitespace-nowrap">
            Upgrade Plan →
          </a>
        </div>
      ) : (
        <>
          <div className="flex gap-3 flex-wrap mb-4">
            <input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendInvite()}
              className="input-field flex-1 min-w-48" placeholder="colleague@email.com" />
            <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className="input-field w-40">
              <option value="photographer">Photographer</option>
              <option value="assistant">Assistant</option>
              <option value="manager">Manager</option>
              <option value="admin">Admin</option>
            </select>
            <button onClick={sendInvite} disabled={sending || !inviteEmail.trim()} className="btn-primary px-6 py-2 text-sm">
              {sending ? "Sending…" : "Send Invite"}
            </button>
          </div>
          {msg && <p className="text-sm text-green-700 mb-4">{msg}</p>}
        </>
      )}

      {/* Member list */}
      {loading ? (
        <div className="flex justify-center py-6">
          <div className="w-4 h-4 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
        </div>
      ) : members.length === 0 ? (
        <p className="text-sm text-gray-400">{isSolo ? "No team members on Solo plan." : "No team members yet. Send an invite above."}</p>
      ) : (
        <div className="space-y-2">
          {members.map((m) => (
            <div key={m.id} className="flex items-center justify-between p-3 border border-gray-100 rounded-xl">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 text-[11px] font-bold text-white"
                  style={{ background: m.color || "#3486cf" }}>
                  {(m.name || m.email || "?")[0].toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#0F172A] truncate">{m.name || m.email}</p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {m.role} ·{" "}
                    {m.status === "invited"
                      ? <span className="text-amber-500">Invite pending</span>
                      : m.active === false
                        ? <span className="text-red-500 font-medium">{m.deactivatedSelf ? "Deactivated their account" : "Deactivated"}</span>
                        : <span className="text-green-600">Active</span>}
                    {m.email && m.name ? ` · ${m.email}` : ""}
                  </p>
                </div>
              </div>
              <button onClick={() => removeMember(m.id)}
                className="text-xs text-red-400 hover:text-red-600 font-medium ml-4 flex-shrink-0">
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── SMS Notifications Section ────────────────────────────────────────────────
const SMS_EVENTS = [
  {
    key:   "bookingConfirmed",
    label: "Booking Confirmed",
    desc:  "Sent when a booking is created or payment received",
    roles: ["client", "photographer"],
  },
  {
    key:   "mediaDelivered",
    label: "Media Delivered",
    desc:  "Sent when photos are delivered to the agent/client",
    roles: ["client", "photographer"],
  },
  {
    key:   "shootReminder",
    label: "Shoot Day Reminder",
    desc:  "Sent 24 hours before the scheduled shoot",
    roles: ["client", "photographer"],
    extra: "hoursBeforeShoot",
  },
];

const ROLE_LABELS = { client: "Agent / Client", photographer: "Photographer" };

function SmsSetting({ label, checked, onChange }) {
  return (
    <label className="flex items-center gap-2 cursor-pointer select-none">
      <div
        onClick={onChange}
        className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer flex-shrink-0 ${checked ? "bg-[#3486cf]" : "bg-gray-200"}`}>
        <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow-sm transition-transform ${checked ? "translate-x-4" : "translate-x-0.5"}`} />
      </div>
      <span className="text-sm text-gray-600">{label}</span>
    </label>
  );
}

function SmsNotificationsSection() {
  const [prefs,   setPrefs]   = useState(null);
  const [saving,  setSaving]  = useState(false);
  const [msg,     setMsg]     = useState("");
  const [twilio,  setTwilio]  = useState(null); // null=unknown, true/false

  useEffect(() => {
    auth.currentUser?.getIdToken().then(async (token) => {
      const res = await fetch("/api/dashboard/sms-settings", { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        setPrefs(data.prefs);
      }
    });
    // Check if Twilio is configured by attempting a test (we just check env indirectly via a flag)
    // We'll show a soft warning instead of a real check
    setTwilio(!!process.env.NEXT_PUBLIC_TWILIO_CONFIGURED); // set this env var if Twilio is configured
  }, []);

  function toggle(eventKey, role) {
    setPrefs((p) => ({
      ...p,
      [eventKey]: { ...p[eventKey], [role]: !p[eventKey][role] },
    }));
  }

  function setHours(eventKey, val) {
    setPrefs((p) => ({
      ...p,
      [eventKey]: { ...p[eventKey], hoursBeforeShoot: Math.max(1, Number(val) || 24) },
    }));
  }

  async function save() {
    setSaving(true);
    setMsg("");
    try {
      const token = await auth.currentUser.getIdToken();
      const res   = await fetch("/api/dashboard/sms-settings", {
        method:  "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body:    JSON.stringify(prefs),
      });
      setMsg(res.ok ? "SMS settings saved." : "Failed to save.");
    } catch {
      setMsg("Something went wrong.");
    } finally {
      setSaving(false);
      setTimeout(() => setMsg(""), 3000);
    }
  }

  if (!prefs) {
    return (
      <div id="settings-sms" className="card mt-6 scroll-mt-24">
        <div className="animate-pulse h-4 bg-gray-100 rounded w-32" />
      </div>
    );
  }

  return (
    <div id="settings-sms" className="card mt-6 scroll-mt-24">
      <div className="flex items-start justify-between mb-1">
        <div>
          <h2 className="font-semibold text-[#0F172A] text-base">SMS Notifications</h2>
          <p className="text-sm text-gray-500 mt-0.5">Toggle automated text messages sent to clients and photographers.</p>
        </div>
        <button onClick={save} disabled={saving}
          className="btn-primary text-sm px-4 py-2 flex-shrink-0">
          {saving ? "Saving…" : "Save"}
        </button>
      </div>

      {msg && <p className={`text-xs mt-2 ${msg.includes("saved") ? "text-green-600" : "text-red-500"}`}>{msg}</p>}

      {/* Twilio setup hint */}
      <div className="mt-3 mb-5 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
        <strong>Setup required:</strong> Add <code className="font-mono bg-amber-100 px-1 rounded">TWILIO_ACCOUNT_SID</code>, <code className="font-mono bg-amber-100 px-1 rounded">TWILIO_AUTH_TOKEN</code>, and <code className="font-mono bg-amber-100 px-1 rounded">TWILIO_FROM_NUMBER</code> to your Vercel environment variables to enable SMS. <a href="https://www.twilio.com/try-twilio" target="_blank" rel="noopener noreferrer" className="underline font-medium">Get a free Twilio number →</a>
      </div>

      <div className="space-y-5">
        {SMS_EVENTS.map((evt) => (
          <div key={evt.key} className="pb-5 border-b border-gray-100 last:border-0 last:pb-0">
            <div className="flex items-start justify-between mb-2">
              <div>
                <p className="font-medium text-[#0F172A] text-sm">{evt.label}</p>
                <p className="text-xs text-gray-400 mt-0.5">{evt.desc}</p>
              </div>
              {evt.extra === "hoursBeforeShoot" && (
                <div className="flex items-center gap-1.5 text-xs text-gray-500 flex-shrink-0">
                  <span>Send</span>
                  <input
                    type="number"
                    value={prefs[evt.key]?.hoursBeforeShoot || 24}
                    onChange={(e) => setHours(evt.key, e.target.value)}
                    className="w-12 border border-gray-200 rounded px-1.5 py-0.5 text-center text-xs"
                    min="1" max="72"
                  />
                  <span>hrs before</span>
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-5">
              {evt.roles.map((role) => (
                <SmsSetting
                  key={role}
                  label={ROLE_LABELS[role]}
                  checked={!!prefs[evt.key]?.[role]}
                  onChange={() => toggle(evt.key, role)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Custom Domain Section ────────────────────────────────────────────────────
function CustomDomainSection() {
  const [domain,   setDomain]   = useState("");
  const [current,  setCurrent]  = useState(null);   // { domain, verified, addedAt }
  const [loading,  setLoading]  = useState(true);
  const [saving,   setSaving]   = useState(false);
  const [removing, setRemoving] = useState(false);
  const [msg,      setMsg]      = useState({ text: "", type: "" });

  useEffect(() => {
    auth.currentUser?.getIdToken().then(async (token) => {
      const res = await fetch("/api/dashboard/custom-domain", { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        setCurrent(data.customDomain || null);
        if (data.customDomain?.domain) setDomain(data.customDomain.domain);
      }
      setLoading(false);
    });
  }, []);

  async function save() {
    if (!domain.trim()) return;
    setSaving(true);
    setMsg({ text: "", type: "" });
    const token = await auth.currentUser.getIdToken();
    const res = await fetch("/api/dashboard/custom-domain", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ domain: domain.trim() }),
    });
    const data = await res.json();
    if (res.ok) {
      setCurrent(data.customDomain);
      setMsg({ text: "Domain saved. Follow the DNS instructions below to connect it.", type: "success" });
    } else {
      setMsg({ text: data.error || "Failed to save.", type: "error" });
    }
    setSaving(false);
  }

  async function remove() {
    if (!window.confirm("Remove custom domain?")) return;
    setRemoving(true);
    const token = await auth.currentUser.getIdToken();
    await fetch("/api/dashboard/custom-domain", { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    setCurrent(null);
    setDomain("");
    setRemoving(false);
    setMsg({ text: "Custom domain removed.", type: "success" });
  }

  const platformHost = process.env.NEXT_PUBLIC_APP_DOMAIN || "novaos.app";

  return (
    <div id="settings-custom-domain" className="card mt-6 scroll-mt-24">
      <div className="flex items-start justify-between mb-1">
        <div>
          <h2 className="font-semibold text-[#0F172A] text-base">Custom Domain</h2>
          <p className="text-sm text-gray-500 mt-0.5">Connect your own domain to your property websites.</p>
        </div>
      </div>
      <p className="text-xs text-gray-400 mb-6">
        Agents can share branded listing URLs like <span className="font-mono bg-gray-100 px-1 rounded">listings.youragency.com</span> instead of your platform subdomain.
      </p>

      {loading ? (
        <div className="flex justify-center py-4">
          <div className="w-4 h-4 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
        </div>
      ) : (
        <>
          {/* Input row */}
          <div className="flex gap-3 mb-4">
            <input
              type="text"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="listings.yourdomain.com"
              className="input-field flex-1 font-mono text-sm"
            />
            <button onClick={save} disabled={saving || !domain.trim()} className="btn-primary px-6 py-2 text-sm flex-shrink-0">
              {saving ? "Saving…" : current ? "Update" : "Connect Domain"}
            </button>
            {current && (
              <button onClick={remove} disabled={removing}
                className="px-4 py-2 text-sm text-red-500 hover:text-red-700 border border-red-200 rounded-xl transition-colors flex-shrink-0">
                {removing ? "…" : "Remove"}
              </button>
            )}
          </div>

          {msg.text && (
            <div className={`text-sm px-4 py-2.5 rounded-xl mb-4 ${
              msg.type === "success" ? "bg-green-50 border border-green-200 text-green-700" : "bg-red-50 border border-red-200 text-red-700"
            }`}>{msg.text}</div>
          )}

          {/* DNS Instructions */}
          {current && (
            <div className="bg-gray-50 border border-gray-200 rounded-lg p-5 mt-2">
              <p className="text-sm font-semibold text-[#0F172A] mb-3">
                {current.verified ? "✅ Domain is active" : "⚙️ DNS Setup Required"}
              </p>
              <p className="text-sm text-gray-600 mb-4">
                Add the following record to your DNS provider (GoDaddy, Namecheap, Cloudflare, etc.):
              </p>
              <div className="card-section overflow-hidden mb-4">
                <div className="grid grid-cols-3 px-4 py-2 text-xs font-semibold text-gray-500 uppercase tracking-[0.06em]" style={{ background: "var(--bg-subtle)" }}>
                  <span>Type</span><span>Name</span><span>Value</span>
                </div>
                <div className="grid grid-cols-3 px-4 py-3 font-mono text-sm">
                  <span className="text-blue-600 font-semibold">CNAME</span>
                  <span className="text-gray-700">{current.domain.split(".").slice(0, -2).join(".") || "@"}</span>
                  <span className="text-gray-700 break-all">{platformHost}</span>
                </div>
              </div>
              <div className="space-y-2 text-xs text-gray-500">
                <p><span className="font-semibold text-gray-700">1.</span> Log into your DNS provider and navigate to DNS settings for your domain.</p>
                <p><span className="font-semibold text-gray-700">2.</span> Add the CNAME record above. DNS changes can take up to 24 hours to propagate.</p>
                <p><span className="font-semibold text-gray-700">3.</span> If using Vercel hosting, also add the domain in your Vercel project → Settings → Domains.</p>
                <p><span className="font-semibold text-gray-700">4.</span> Once connected, property websites will be accessible at <span className="font-mono bg-gray-100 px-1 rounded">{current.domain}/[bookingId]</span></p>
              </div>
              {current.addedAt && (
                <p className="text-xs text-gray-400 mt-3">Added {new Date(current.addedAt).toLocaleDateString()}</p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const DEFAULT_TERMS = `⚠️ IMPORTANT NOTICE - PLACEHOLDER ONLY
These default terms are provided for reference and convenience only. They are NOT a legal document, do NOT constitute legal advice, and should NOT be used without review by a qualified attorney. Replace this text with terms drafted or approved by your legal counsel before accepting client bookings.
────────────────────────────────────────────

TERMS OF SERVICE - REAL ESTATE MEDIA SERVICES

Last updated: ${new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}

1. BOOKING & SCHEDULING
By submitting a booking request, you agree to the terms outlined below. All bookings are subject to availability and confirmed only after receipt of the required deposit or full payment. We reserve the right to decline any booking at our discretion.

2. PAYMENT
A deposit (as indicated at checkout) is required to hold your booking date. The remaining balance is due upon delivery of final media. Failure to pay the remaining balance may result in media being withheld until payment is received in full.

3. CANCELLATIONS & RESCHEDULING
Cancellations made more than 48 hours before the scheduled shoot will receive a full refund of the deposit. Cancellations within 48 hours of the shoot are non-refundable. Rescheduling requests made more than 24 hours in advance will be accommodated at no charge, subject to availability.

4. PROPERTY ACCESS
The client is responsible for ensuring the property is ready and accessible at the scheduled shoot time. This includes: unlocking all doors and rooms, staging and decluttering, ensuring pets are secured, and arranging for adequate lighting. A trip fee may be charged if the photographer arrives and the property is not accessible or shoot-ready.

5. DELIVERY TIMELINE
Standard delivery is within 24–48 hours for photography and 48–72 hours for video, unless otherwise agreed in writing. Rush delivery options are available for an additional fee.

6. LICENSING & USAGE
Upon receipt of full payment, the client receives a non-exclusive, non-transferable license to use the delivered media for real estate marketing purposes, including MLS listings, social media, and print materials. The media may not be resold, sublicensed, or used for purposes other than marketing the specific property without prior written consent.

7. COPYRIGHT
All media remains the copyright of the photographer/company. We reserve the right to use any images for portfolio, marketing, and promotional purposes unless the client requests otherwise in writing at the time of booking.

8. WEATHER & FORCE MAJEURE
In the event of inclement weather that affects the quality of the shoot, we reserve the right to reschedule at no penalty to either party. We are not liable for delays or cancellations caused by circumstances beyond our control.

9. LIMITATION OF LIABILITY
Our liability is limited to the amount paid for the specific service. We are not responsible for indirect, incidental, or consequential damages arising from the use of our services.

10. GOVERNING LAW
These terms shall be governed by the laws of the state in which services are rendered.

By proceeding with a booking, you acknowledge that you have read, understood, and agreed to these Terms of Service.`;

const DEFAULT_PRIVACY = `PRIVACY POLICY

Last updated: ${new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}

1. INFORMATION WE COLLECT
We collect the following information when you submit a booking: your name, email address, phone number, and property address. We may also collect billing information processed securely through our payment provider (Stripe).

2. HOW WE USE YOUR INFORMATION
Your information is used solely to process your booking, communicate with you about your shoot, and deliver your media. We do not sell or share your personal information with third parties except as necessary to process payment or deliver services.

3. DATA RETENTION
We retain your booking and contact information for up to 3 years for record-keeping purposes. You may request deletion of your data at any time by contacting us.

4. COOKIES
Our booking platform may use cookies to maintain session state. No personally identifiable information is stored in cookies.

5. THIRD-PARTY SERVICES
We use Stripe for payment processing and Resend for email delivery. These services have their own privacy policies and we encourage you to review them.

6. CONTACT
For privacy-related questions or requests, please contact us directly through your booking confirmation email.`;

const DEFAULT_TIERS = [
  { name: "Small",  label: "Under 2,500 sqft",   max: 2500 },
  { name: "Medium", label: "2,501 – 4,000 sqft", max: 4000 },
  { name: "Large",  label: "4,001 – 6,000 sqft", max: 6000 },
  { name: "XL",     label: "6,000+ sqft",         max: 999999 },
];

export default function SettingsPage() {
  const toast = useToast();
  const { refresh: refreshTenantSettings } = useTenantSettings();
  const [tenant,  setTenant]  = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving,  setSaving]  = useState(false);
  // Always show all settings (the Simple/Detailed switch was removed). "detailed"
  // un-hides every "Extra" field via the `.set.detailed` wrapper class.
  const viewMode = "detailed";
  const [viewedSections, setViewedSections] = useState({}); // sections the user has opened to review

  // ─── URL-driven section navigation (?section=<key>) ───────────────────────
  // Renders ONE category at a time; preserves the active category across
  // refresh and browser back/forward via the query string.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const sectionParam = searchParams?.get("section");
  const activeSection = SETTINGS_KEYS.includes(sectionParam) ? sectionParam : "business";
  const goToSection = useCallback((key) => {
    const qs = new URLSearchParams(Array.from(searchParams?.entries?.() || []));
    qs.set("section", key);
    router.push(`${pathname}?${qs.toString()}`, { scroll: false });
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }, [router, pathname, searchParams]);
  const show = (key) => activeSection === key;

  const [openSections, setOpenSections] = useState({
    identity: false,
    pricing:  false,
    booking:  false,
    scheduling: false,
    legal:    false,
    team:     false,
    comms:    false,
    integrations: false,
  });

  const [form, setForm] = useState({
    businessName: "", phone: "", fromZip: "",
    tagline: "", primaryColor: "#3486cf", accentColor: "#c9a96e",
    country: "US", tempUnit: "F", currency: "USD", locale: "en-US", timezone: "",
  });
  const [logoUrl,       setLogoUrl]       = useState("");
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // Pricing config state
  const [tenantLoaded,    setTenantLoaded]    = useState(false);
  const [pricingMode,     setPricingMode]     = useState("sqft");
  const [measurementUnit, setMeasurementUnit] = useState("sqft"); // "sqft" (imperial) | "sqm" (metric)
  const [tiers,           setTiers]           = useState([]);
  const [customGateLabel, setCustomGateLabel] = useState("Custom value");
  const [savingTiers,     setSavingTiers]     = useState(false);
  // Optional hard cap - properties above this value can't be booked online.
  const [capEnabled,      setCapEnabled]      = useState(false);
  const [capMax,          setCapMax]          = useState("");

  // Booking config state
  const [depositType,   setDepositType]   = useState("percent"); // "percent" | "fixed" | "none"
  const [depositValue,  setDepositValue]  = useState(50);
  const [timeSlots,     setTimeSlots]     = useState([
    { value: "morning",   label: "Morning",   desc: "8am – 12pm",     enabled: true },
    { value: "afternoon", label: "Afternoon", desc: "12pm – 5pm",     enabled: true },
    { value: "flexible",  label: "Flexible",  desc: "Any time works", enabled: true },
    { value: "specific",  label: "Specific Time", desc: "Agent enters exact time", enabled: false },
  ]);
  const [customFields,  setCustomFields]  = useState([]); // [{ id, label, type, required }]
  const [enableApn,                setEnableApn]                = useState(false);
  const [requireServiceArea,      setRequireServiceArea]      = useState(false);
  const [autoConvertToListing,    setAutoConvertToListing]    = useState(false);
  const [allowRevisionRequests,   setAllowRevisionRequests]   = useState(false);
  const [requireScheduleApproval, setRequireScheduleApproval] = useState(false);
  const [requireAgentPortal,      setRequireAgentPortal]      = useState(false);
  // Pre-service tipping on checkout. Default OFF; a studio opts in per tenant.
  const [tipsEnabled,             setTipsEnabled]             = useState(false);
  const [savingBooking, setSavingBooking] = useState(false);

  // Global job cost rates
  const [costRates,     setCostRates]     = useState({ shooterHourly: 75, editorPerPhoto: 2, travelPerMile: 0.67, otherFlat: 0 });
  const [savingCosts,   setSavingCosts]   = useState(false);
  const [newFieldLabel, setNewFieldLabel] = useState("");
  const [newFieldType,  setNewFieldType]  = useState("text");

  // Travel fee state
  const [travelEnabled,      setTravelEnabled]      = useState(false);
  const [travelMode,         setTravelMode]         = useState("perMile"); // "perMile" | "flat" | "zones"
  const [travelFlatFee,      setTravelFlatFee]      = useState(50);
  const [travelFreeRadius,   setTravelFreeRadius]   = useState(20);
  const [travelRate,         setTravelRate]         = useState(1.5);
  const [travelMaxRadius,    setTravelMaxRadius]    = useState(0);
  const [usePhotographerZip, setUsePhotographerZip] = useState(false);
  const [savingTravel,       setSavingTravel]       = useState(false);

  // Availability state
  const [availMode,        setAvailMode]        = useState("slots"); // "slots" | "real"
  const [availStart,       setAvailStart]       = useState("08:00");
  const [availEnd,         setAvailEnd]         = useState("18:00");
  const [availDays,        setAvailDays]        = useState(["mon","tue","wed","thu","fri"]);
  const [availInterval,    setAvailInterval]    = useState(30);
  const [availBuffer,      setAvailBuffer]      = useState(30);
  const [availBufferAfter,    setAvailBufferAfter]    = useState(0);
  const [durationAwareSlots,  setDurationAwareSlots]  = useState(true);
  const [savingAvail,               setSavingAvail]               = useState(false);
  const [showWeather,               setShowWeather]               = useState(true);
  const [twilightOffsetMinutes,     setTwilightOffsetMinutes]     = useState(60);
  const [sunriseOffsetMinutes,      setSunriseOffsetMinutes]      = useState(30);
  const [offersTwilightShoots,      setOffersTwilightShoots]      = useState(true);
  const [offersSunriseShoots,       setOffersSunriseShoots]       = useState(false);
  const [allowAgentPhotographerSel, setAllowAgentPhotographerSel] = useState(false);

  // Booking limits state
  const [minNoticeHours,    setMinNoticeHours]    = useState(24);
  const [maxAdvanceDays,    setMaxAdvanceDays]     = useState(90);

  // Integrations
  const [googleReviewUrl,              setGoogleReviewUrl]              = useState("");
  const [requestReviewsAfterDelivery,  setRequestReviewsAfterDelivery]  = useState(false);
  const [zapierWebhooks,               setZapierWebhooks]               = useState([]); // string[]
  const [newZapUrl,                    setNewZapUrl]                    = useState("");
  const [newZapEvent,                  setNewZapEvent]                  = useState("all"); // all | created | paid | delivered
  const [savingIntegrations,           setSavingIntegrations]           = useState(false);

  // Dropbox integration
  const [dropbox,        setDropbox]        = useState(null); // { connected, email, configured }
  const [dropboxBusy,    setDropboxBusy]    = useState(false);

  const loadDropbox = useCallback(async () => {
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/integrations/dropbox/status", { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) setDropbox(await res.json());
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { loadDropbox(); }, [loadDropbox]);

  // Surface the OAuth redirect result (e.g. ?dropbox=connected).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const p = new URLSearchParams(window.location.search).get("dropbox");
    if (!p) return;
    if (p === "connected") { showMsg("Dropbox connected."); loadDropbox(); }
    else if (p === "error") {
      const reason = new URLSearchParams(window.location.search).get("reason");
      showMsg(reason ? `Could not connect Dropbox: ${decodeURIComponent(reason)}` : "Could not connect Dropbox. Please try again.", "error");
    }
    else if (p === "invalid_state") showMsg("Dropbox connection expired. Please try again.", "error");
    window.history.replaceState({}, "", window.location.pathname);
  }, [loadDropbox]);

  async function connectDropbox() {
    setDropboxBusy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/integrations/dropbox/connect", { headers: { Authorization: `Bearer ${token}` } });
      const d = await res.json();
      if (res.ok && d.url) window.location.href = d.url;
      else showMsg(d.error || "Could not start Dropbox connection.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    finally { setDropboxBusy(false); }
  }

  async function disconnectDropbox() {
    setDropboxBusy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/integrations/dropbox/disconnect", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) { showMsg("Dropbox disconnected."); setDropbox({ connected: false, configured: dropbox?.configured }); }
      else showMsg("Failed to disconnect.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    finally { setDropboxBusy(false); }
  }

  // CubiCasa integration
  const [cubicasa,     setCubicasa]     = useState(null); // { connected, email, lastVerifiedAt }
  const [cubicasaBusy, setCubicasaBusy] = useState(false);
  const [ccEmail,      setCcEmail]      = useState("");
  const [ccApiKey,     setCcApiKey]     = useState("");

  const loadCubicasa = useCallback(async () => {
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/integrations/cubicasa/status", { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) setCubicasa(await res.json());
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { loadCubicasa(); }, [loadCubicasa]);

  async function connectCubicasa() {
    if (!ccEmail.trim() || !ccApiKey.trim()) { showMsg("Enter your CubiCasa email and API key.", "error"); return; }
    setCubicasaBusy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/integrations/cubicasa/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ email: ccEmail.trim(), apiKey: ccApiKey.trim() }),
      });
      const d = await res.json();
      if (res.ok) { showMsg("CubiCasa connected."); setCcApiKey(""); loadCubicasa(); }
      else showMsg(d.error || "Could not connect CubiCasa.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    finally { setCubicasaBusy(false); }
  }

  async function testCubicasa() {
    setCubicasaBusy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/integrations/cubicasa/test", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      const d = await res.json();
      if (res.ok) { showMsg("CubiCasa connection is working."); loadCubicasa(); }
      else showMsg(d.error || "CubiCasa test failed.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    finally { setCubicasaBusy(false); }
  }

  async function disconnectCubicasa() {
    setCubicasaBusy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/integrations/cubicasa/disconnect", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) { showMsg("CubiCasa disconnected."); setCubicasa({ connected: false }); }
      else showMsg("Failed to disconnect.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    finally { setCubicasaBusy(false); }
  }

  // Google Calendar integration (owner's personal calendar)
  const [gcal,     setGcal]     = useState(null); // { connected, configured, lastSynced }
  const [gcalBusy, setGcalBusy] = useState(false);

  const loadGcal = useCallback(async () => {
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/integrations/google-calendar/status", { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) setGcal(await res.json());
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { loadGcal(); }, [loadGcal]);

  async function connectGcal() {
    setGcalBusy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const popup = window.open(`/api/calendar/oauth/start?token=${encodeURIComponent(token)}&owner=1`, "gcal", "width=520,height=680");
      const handler = (e) => {
        if (e.data?.type === "gcal-connected") { showMsg("Google Calendar connected."); loadGcal(); cleanup(); }
        else if (e.data?.type === "gcal-error") { showMsg(e.data.error || "Could not connect Google Calendar.", "error"); cleanup(); }
      };
      const cleanup = () => { window.removeEventListener("message", handler); setGcalBusy(false); };
      window.addEventListener("message", handler);
      // Fallback: if the popup is closed without a message, stop the spinner.
      const iv = setInterval(() => { if (popup?.closed) { clearInterval(iv); setGcalBusy(false); loadGcal(); } }, 1000);
    } catch { showMsg("Something went wrong.", "error"); setGcalBusy(false); }
  }

  async function disconnectGcal() {
    setGcalBusy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/integrations/google-calendar/disconnect", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) { showMsg("Google Calendar disconnected."); setGcal({ connected: false, configured: gcal?.configured }); }
      else showMsg("Failed to disconnect.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    finally { setGcalBusy(false); }
  }

  // Vimeo integration (OAuth)
  const [vimeo,     setVimeo]     = useState(null); // { connected, accountName, configured }
  const [vimeoBusy, setVimeoBusy] = useState(false);

  const loadVimeo = useCallback(async () => {
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/integrations/vimeo/status", { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) setVimeo(await res.json());
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { loadVimeo(); }, [loadVimeo]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const p = new URLSearchParams(window.location.search).get("vimeo");
    if (!p) return;
    if (p === "connected") { showMsg("Vimeo connected."); loadVimeo(); }
    else if (p === "error") {
      const reason = new URLSearchParams(window.location.search).get("reason");
      showMsg(reason ? `Could not connect Vimeo: ${decodeURIComponent(reason)}` : "Could not connect Vimeo. Please try again.", "error");
    }
    else if (p === "invalid_state") showMsg("Vimeo connection expired. Please try again.", "error");
    window.history.replaceState({}, "", window.location.pathname);
  }, [loadVimeo]);

  async function connectVimeo() {
    setVimeoBusy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/integrations/vimeo/connect", { headers: { Authorization: `Bearer ${token}` } });
      const d = await res.json();
      if (res.ok && d.url) window.location.href = d.url;
      else showMsg(d.error || "Could not start Vimeo connection.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    finally { setVimeoBusy(false); }
  }

  async function disconnectVimeo() {
    setVimeoBusy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/integrations/vimeo/disconnect", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) { showMsg("Vimeo disconnected."); setVimeo({ connected: false, configured: vimeo?.configured }); }
      else showMsg("Failed to disconnect.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    finally { setVimeoBusy(false); }
  }

  async function saveIntegrations() {
    setSavingIntegrations(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ integrations: {
          googleReviewUrl:             googleReviewUrl.trim(),
          requestReviewsAfterDelivery: !!requestReviewsAfterDelivery,
          zapierWebhooks:              zapierWebhooks
            .filter((h) => h.url && h.url.trim())
            .map((h) => ({ url: h.url.trim(), event: h.event || "all" })),
        } }),
      });
      if (res.ok) showMsg("Integrations saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingIntegrations(false);
  }
  const [maxBookingsPerDay, setMaxBookingsPerDay]  = useState(0);  // 0 = unlimited
  // Whether the owner personally shoots (appears in the photographer schedule).
  const [ownerShoots, setOwnerShoots] = useState(true);
  async function toggleOwnerShoots() {
    const next = !ownerShoots;
    setOwnerShoots(next);
    try {
      const token = await auth.currentUser.getIdToken();
      await fetch("/api/tenants/update", { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ ownerShoots: next }) });
      showMsg(next ? "You'll appear in the photographer schedule." : "You're hidden from the photographer schedule.");
    } catch { showMsg("Couldn't save.", "error"); }
  }
  const [maxWeeklyHours,    setMaxWeeklyHours]     = useState(0);  // 0 = unlimited

  // Booking page trust badges (the reassurance lines under the deposit summary).
  // Default to a single always-true line; tenant can edit/add/remove.
  const [trustBadges, setTrustBadges] = useState(["Secure checkout - only a deposit is due today"]);

  // Which built-in property questions appear on the booking form. Address is
  // always required; these three are optional and default on.
  const [showPropertyType, setShowPropertyType] = useState(true);
  const [showSqftField,    setShowSqftField]    = useState(true);
  const [showNotesField,   setShowNotesField]   = useState(true);
  const [servicesExpanded, setServicesExpanded] = useState(false);
  const [showSavings,      setShowSavings]      = useState(true);
  const [showPackageImages, setShowPackageImages] = useState(true);
  const [showRetainers,     setShowRetainers]     = useState(true);

  // Cancel / reschedule fee state
  const [cancelFeeEnabled,    setCancelFeeEnabled]    = useState(false);
  const [cancelFeePercent,    setCancelFeePercent]    = useState(50);
  const [cancelFeeWindowHrs,  setCancelFeeWindowHrs]  = useState(48);
  const [rescheduleFeeEnabled,  setRescheduleFeeEnabled]   = useState(false);
  const [rescheduleFeePercent,  setRescheduleFeePercent]   = useState(25);
  const [rescheduleFeeWindowHrs, setRescheduleFeeWindowHrs] = useState(24);

  // Service agreement (contract) state
  const [serviceAgreementEnabled, setServiceAgreementEnabled] = useState(false);
  const [serviceAgreementText,    setServiceAgreementText]    = useState("");
  const [savingAgreement,         setSavingAgreement]         = useState(false);

  // Terms of service state
  const [termsText,    setTermsText]    = useState("");
  const [savingTerms,  setSavingTerms]  = useState(false);

  // Privacy policy state
  const [privacyText,   setPrivacyText]   = useState("");
  const [savingPrivacy, setSavingPrivacy] = useState(false);

  // Email template state - gallery delivery (existing)
  const [emailTplSubject, setEmailTplSubject] = useState("Your listing media is ready - {{address}}");
  const [emailTplBody,    setEmailTplBody]    = useState("");
  // Email templates - other transactional emails
  const [bookingReceivedSubject, setBookingReceivedSubject] = useState("");
  const [bookingReceivedBody,    setBookingReceivedBody]    = useState("");
  const [bookingApprovedSubject, setBookingApprovedSubject] = useState("");
  const [bookingApprovedBody,    setBookingApprovedBody]    = useState("");
  const [paymentReminderSubject, setPaymentReminderSubject] = useState("");
  const [paymentReminderBody,    setPaymentReminderBody]    = useState("");
  const [savingTemplate,  setSavingTemplate]  = useState(false);
  const [emailTab,        setEmailTab]        = useState("gallery");

  // SMS template state
  const [smsTab,                       setSmsTab]                       = useState("bookingConfirmedClient");
  const [smsBookingConfirmedClient,    setSmsBookingConfirmedClient]    = useState("");
  const [smsBookingConfirmedPhotog,    setSmsBookingConfirmedPhotog]    = useState("");
  const [smsMediaDeliveredClient,      setSmsMediaDeliveredClient]      = useState("");
  const [smsMediaDeliveredPhotog,      setSmsMediaDeliveredPhotog]      = useState("");
  const [smsShootReminderClient,       setSmsShootReminderClient]       = useState("");
  const [smsShootReminderPhotog,       setSmsShootReminderPhotog]       = useState("");
  const [savingSmsTemplate,            setSavingSmsTemplate]            = useState(false);

  // Gallery settings
  const [viewerTracking,     setViewerTracking]     = useState(true);
  const [autoRenameDownloads, setAutoRenameDownloads] = useState(false);
  const [savingGalleryPrefs, setSavingGalleryPrefs] = useState(false);

  // Charge clients for connecting their own custom property-website domain.
  const [domainChargeEnabled, setDomainChargeEnabled] = useState(false);
  const [domainChargeAmount,  setDomainChargeAmount]  = useState("");
  const [savingDomainCharge,  setSavingDomainCharge]  = useState(false);

  // Notification prefs (merged from Notifications page)
  const [notifPrefs,    setNotifPrefs]    = useState({});
  const [savingNotifs,  setSavingNotifs]  = useState(false);
  const [editingNotif,  setEditingNotif]  = useState(null);

  // Promo codes state
  const [promoCodes,    setPromoCodes]    = useState([]);
  const [promoForm,     setPromoForm]     = useState({ code: "", type: "flat", value: "", description: "", usageLimit: "", minOrder: "", expiresAt: "", firstTimeOnly: false, returningOnly: false, productType: "", productId: "", productName: "" });
  const [showPromoForm, setShowPromoForm] = useState(false);
  const [savingPromo,   setSavingPromo]   = useState(false);
  const [promoError,    setPromoError]    = useState("");
  // Catalog used by the "restrict to a product" selector in the promo form.
  const [promoProducts, setPromoProducts] = useState({ packages: [], services: [], addons: [] });
  const [promoProductsLoaded, setPromoProductsLoaded] = useState(false);

  useEffect(() => {
    auth.currentUser?.getIdToken().then(async (token) => {
      const res = await fetch("/api/dashboard/promo-codes", { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) { const d = await res.json(); setPromoCodes(d.codes || []); }
    });
  }, []);

  function toggleSection(key) {
    setOpenSections((prev) => {
      const next = !prev[key];
      if (next) setViewedSections((v) => ({ ...v, [key]: true }));
      return { ...prev, [key]: next };
    });
  }

  // TOC: open the section (if collapsed) and scroll it into view.
  function openAndScroll(key) {
    setOpenSections((prev) => ({ ...prev, [key]: true }));
    setViewedSections((v) => ({ ...v, [key]: true }));
    if (typeof document !== "undefined") {
      requestAnimationFrame(() => {
        document.getElementById(`set-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  // Persist which sections the user has reviewed so the progress survives refresh.
  useEffect(() => {
    if (!tenant?.id) return;
    try {
      const raw = localStorage.getItem(`ky_settings_viewed_${tenant.id}`);
      if (raw) setViewedSections((v) => ({ ...JSON.parse(raw), ...v }));
    } catch {}
  }, [tenant?.id]);
  useEffect(() => {
    if (!tenant?.id) return;
    try { localStorage.setItem(`ky_settings_viewed_${tenant.id}`, JSON.stringify(viewedSections)); } catch {}
  }, [viewedSections, tenant?.id]);

  useEffect(() => {
    const loadTenant = async (token) => {
      const res = isDemo()
        ? { ok: true, json: async () => ({ tenant: getDemoSettingsTenant() }) }
        : await fetch("/api/dashboard/tenant", { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        setTenant(data.tenant);
        setForm({
          businessName:  data.tenant.businessName || "",
          phone:         data.tenant.phone || "",
          fromZip:       data.tenant.fromZip || "",
          tagline:       data.tenant.branding?.tagline || "",
          primaryColor:  data.tenant.branding?.primaryColor || "#3486cf",
          accentColor:   data.tenant.branding?.accentColor  || "#c9a96e",
          country:       data.tenant.country  || "US",
          timezone:      data.tenant.timezone || "",
          tempUnit:      data.tenant.tempUnit || "F",
          currency:      data.tenant.currency || "USD",
          locale:        data.tenant.locale   || "en-US",
        });
        if (data.tenant.branding?.logoUrl) setLogoUrl(data.tenant.branding.logoUrl);
        // Load pricing config - always pre-populate tiers so Pricing Tiers section is ready
        {
          const pc = data.tenant.pricingConfig;
          setPricingMode(pc?.mode || "sqft");
          setMeasurementUnit(pc?.unit === "sqm" ? "sqm" : "sqft");
          setTiers(pc?.tiers?.length ? pc.tiers : DEFAULT_TIERS);
          if (pc?.customGateLabel) setCustomGateLabel(pc.customGateLabel);
          if (pc?.cap?.enabled) { setCapEnabled(true); setCapMax(pc.cap.max != null ? String(pc.cap.max) : ""); }
          setTenantLoaded(true);
        }
        // Load booking config
        if (data.tenant.bookingConfig) {
          const bc = data.tenant.bookingConfig;
          if (bc.deposit) {
            setDepositType(bc.deposit.type || "percent");
            setDepositValue(bc.deposit.value ?? 50);
          } else if (bc.depositPercent !== undefined) {
            setDepositType("percent");
            setDepositValue(bc.depositPercent);
          }
          if (bc.timeSlots?.length) setTimeSlots(bc.timeSlots);
          if (bc.customFields?.length) setCustomFields(bc.customFields);
          if (bc.enableApn !== undefined) setEnableApn(bc.enableApn);
          if (bc.requireServiceArea !== undefined) setRequireServiceArea(bc.requireServiceArea);
          if (bc.autoConvertToListing !== undefined) setAutoConvertToListing(bc.autoConvertToListing);
          if (bc.allowRevisionRequests !== undefined) setAllowRevisionRequests(bc.allowRevisionRequests);
          if (bc.requireScheduleApproval !== undefined) setRequireScheduleApproval(bc.requireScheduleApproval);
          if (bc.tipsEnabled !== undefined) setTipsEnabled(bc.tipsEnabled === true);
          if (bc.requireAgentPortal !== undefined) setRequireAgentPortal(bc.requireAgentPortal);
          if (bc.serviceAgreement) {
            setServiceAgreementEnabled(bc.serviceAgreement.enabled || false);
            setServiceAgreementText(bc.serviceAgreement.text || "");
          }
          if (bc.terms)   setTermsText(bc.terms);
          if (bc.privacy) setPrivacyText(bc.privacy);
          if (bc.availability) {
            const av = bc.availability;
            if (av.mode)             setAvailMode(av.mode);
            if (av.businessHours?.start) setAvailStart(av.businessHours.start);
            if (av.businessHours?.end)   setAvailEnd(av.businessHours.end);
            if (av.businessHours?.days?.length) setAvailDays(av.businessHours.days);
            if (av.intervalMinutes)  setAvailInterval(av.intervalMinutes);
            if (av.bufferMinutes)      setAvailBuffer(av.bufferMinutes);
            if (av.bufferAfterMinutes) setAvailBufferAfter(av.bufferAfterMinutes);
            if (av.showWeather !== undefined) setShowWeather(av.showWeather);
            if (av.twilightOffsetMinutes !== undefined) setTwilightOffsetMinutes(av.twilightOffsetMinutes);
            if (av.sunriseOffsetMinutes !== undefined) setSunriseOffsetMinutes(av.sunriseOffsetMinutes);
            if (av.offersTwilightShoots !== undefined) setOffersTwilightShoots(av.offersTwilightShoots);
            if (av.offersSunriseShoots !== undefined) setOffersSunriseShoots(av.offersSunriseShoots);
            if (av.allowAgentPhotographerSelection !== undefined) setAllowAgentPhotographerSel(av.allowAgentPhotographerSelection);
            if (av.durationAwareSlots !== undefined) setDurationAwareSlots(av.durationAwareSlots);
            if (av.minNoticeHours    != null) setMinNoticeHours(av.minNoticeHours);
            if (av.maxAdvanceDays    != null) setMaxAdvanceDays(av.maxAdvanceDays);
            if (av.maxBookingsPerDay != null) setMaxBookingsPerDay(av.maxBookingsPerDay);
            if (av.maxWeeklyHours    != null) setMaxWeeklyHours(av.maxWeeklyHours);
          }
          setOwnerShoots(data.tenant.ownerShoots !== false);
          if (Array.isArray(bc.trustBadges)) setTrustBadges(bc.trustBadges.length ? bc.trustBadges : []);
          if (bc.fields) {
            if (bc.fields.propertyType  !== undefined) setShowPropertyType(bc.fields.propertyType);
            if (bc.fields.squareFootage !== undefined) setShowSqftField(bc.fields.squareFootage);
            if (bc.fields.notes         !== undefined) setShowNotesField(bc.fields.notes);
          }
          if (bc.servicesExpanded !== undefined) setServicesExpanded(bc.servicesExpanded);
          if (bc.showSavings !== undefined) setShowSavings(bc.showSavings);
          if (bc.showPackageImages !== undefined) setShowPackageImages(bc.showPackageImages !== false);
          if (bc.showRetainers !== undefined) setShowRetainers(bc.showRetainers !== false);
          if (bc.cancellation) {
            const c = bc.cancellation;
            if (c.feeEnabled    !== undefined) setCancelFeeEnabled(c.feeEnabled);
            if (c.feePercent    != null)       setCancelFeePercent(c.feePercent);
            if (c.feeWindowHrs  != null)       setCancelFeeWindowHrs(c.feeWindowHrs);
            if (c.rescheduleEnabled !== undefined) setRescheduleFeeEnabled(c.rescheduleEnabled);
            if (c.reschedulePercent != null)       setRescheduleFeePercent(c.reschedulePercent);
            if (c.rescheduleWindowHrs != null)     setRescheduleFeeWindowHrs(c.rescheduleWindowHrs);
          }
        }
        if (data.tenant.integrations) {
          const ig = data.tenant.integrations;
          if (ig.googleReviewUrl) setGoogleReviewUrl(ig.googleReviewUrl);
          if (ig.requestReviewsAfterDelivery !== undefined) setRequestReviewsAfterDelivery(ig.requestReviewsAfterDelivery);
          // Normalize legacy plain-string webhooks (which received every event)
          // into { url, event } objects.
          if (Array.isArray(ig.zapierWebhooks)) {
            setZapierWebhooks(ig.zapierWebhooks.map((h) =>
              typeof h === "string" ? { url: h, event: "all" } : { url: h.url, event: h.event || "all" }
            ));
          }
        }
        if (data.tenant.notificationPrefs) setNotifPrefs(data.tenant.notificationPrefs);
        if (data.tenant.gallerySettings?.viewerTracking !== undefined) {
          setViewerTracking(data.tenant.gallerySettings.viewerTracking);
        }
        if (data.tenant.gallerySettings?.autoRenameDownloads !== undefined) {
          setAutoRenameDownloads(data.tenant.gallerySettings.autoRenameDownloads);
        }
        if (data.tenant.customDomainCharge) {
          setDomainChargeEnabled(data.tenant.customDomainCharge.enabled === true);
          if (data.tenant.customDomainCharge.amount != null) {
            setDomainChargeAmount(String(data.tenant.customDomainCharge.amount));
          }
        }

        if (data.tenant.emailTemplate) {
          if (data.tenant.emailTemplate.subject) setEmailTplSubject(data.tenant.emailTemplate.subject);
          if (data.tenant.emailTemplate.body)    setEmailTplBody(data.tenant.emailTemplate.body);
        }
        if (data.tenant.emailTemplates) {
          const t = data.tenant.emailTemplates;
          if (t.bookingReceived?.subject) setBookingReceivedSubject(t.bookingReceived.subject);
          if (t.bookingReceived?.body)    setBookingReceivedBody(t.bookingReceived.body);
          if (t.bookingApproved?.subject) setBookingApprovedSubject(t.bookingApproved.subject);
          if (t.bookingApproved?.body)    setBookingApprovedBody(t.bookingApproved.body);
          if (t.paymentReminder?.subject) setPaymentReminderSubject(t.paymentReminder.subject);
          if (t.paymentReminder?.body)    setPaymentReminderBody(t.paymentReminder.body);
        }
        if (data.tenant.smsTemplates) {
          const s = data.tenant.smsTemplates;
          if (s.bookingConfirmedClient)       setSmsBookingConfirmedClient(s.bookingConfirmedClient);
          if (s.bookingConfirmedPhotographer) setSmsBookingConfirmedPhotog(s.bookingConfirmedPhotographer);
          if (s.mediaDeliveredClient)         setSmsMediaDeliveredClient(s.mediaDeliveredClient);
          if (s.mediaDeliveredPhotographer)   setSmsMediaDeliveredPhotog(s.mediaDeliveredPhotographer);
          if (s.shootReminderClient)          setSmsShootReminderClient(s.shootReminderClient);
          if (s.shootReminderPhotographer)    setSmsShootReminderPhotog(s.shootReminderPhotographer);
        }
        // Load cost rates
        if (data.tenant.costRates) {
          setCostRates((prev) => ({ ...prev, ...data.tenant.costRates }));
        }
        // Load travel fee config
        if (data.tenant.travelFeeConfig) {
          const tf = data.tenant.travelFeeConfig;
          if (tf.enabled           !== undefined) setTravelEnabled(tf.enabled);
          if (tf.mode              !== undefined) setTravelMode(tf.mode);
          if (tf.flatFee           !== undefined) setTravelFlatFee(tf.flatFee);
          if (tf.freeRadius        !== undefined) setTravelFreeRadius(tf.freeRadius);
          if (tf.ratePerMile       !== undefined) setTravelRate(tf.ratePerMile);
          if (tf.maxRadius         !== undefined) setTravelMaxRadius(tf.maxRadius);
          if (tf.usePhotographerZip !== undefined) setUsePhotographerZip(tf.usePhotographerZip);
        }
      }
      setLoading(false);
    };
    if (isDemo()) loadTenant(null);
    else auth.currentUser?.getIdToken().then(loadTenant);
  }, []);

  function set(field) {
    return (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  }

  function showMsg(text, type = "success") {
    toast(text, type === "success" ? "success" : "error");
  }

  async function saveBranding(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          businessName: form.businessName,
          phone:        form.phone,
          fromZip:      form.fromZip,
          country:      form.country,
          timezone:     form.timezone,
          tempUnit:     form.tempUnit,
          currency:     form.currency,
          locale:       form.locale,
          branding: {
            ...(tenant?.branding || {}),
            businessName: form.businessName,
            tagline:      form.tagline,
            primaryColor: form.primaryColor,
            accentColor:  form.accentColor,
            logoUrl:      logoUrl || null,
          },
        }),
      });
      if (res.ok) { showMsg("Settings saved."); refreshTenantSettings(); }
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSaving(false);
  }

  async function uploadLogo(file) {
    if (!file) return;
    setUploadingLogo(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/dashboard/upload-image", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ fileName: file.name, contentType: file.type, folder: "branding" }),
      });
      if (!res.ok) throw new Error("Failed to get upload URL");
      const { uploadUrl, publicUrl } = await res.json();
      await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
      setLogoUrl(publicUrl);
    } catch { showMsg("Logo upload failed.", "error"); }
    setUploadingLogo(false);
  }

  async function savePricingConfig() {
    setSavingTiers(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          pricingConfig: {
            mode: pricingMode, tiers, unit: measurementUnit,
            ...(pricingMode === "custom" ? { customGateLabel } : {}),
            cap: { enabled: capEnabled && Number(capMax) > 0, max: Number(capMax) || 0 },
          },
        }),
      });
      if (res.ok) showMsg("Pricing configuration saved.");
      else showMsg("Failed to save pricing.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingTiers(false);
  }

  function updateTier(i, field, value) {
    setTiers((prev) => prev.map((t, idx) =>
      idx === i ? { ...t, [field]: field === "max" ? Number(value) || 0 : value } : t
    ));
  }

  function addTier() {
    setTiers((prev) => [...prev, { name: `Tier ${prev.length + 1}`, label: "New tier", max: 0 }]);
  }

  function removeTier(i) {
    if (tiers.length <= 2) return;
    setTiers((prev) => prev.filter((_, idx) => idx !== i));
  }

  function switchPricingMode(mode) {
    setPricingMode(mode);
    if (mode === "photos") {
      setTiers([
        { name: "XS", label: "Under 20 photos", max: 20 },
        { name: "S",  label: "21–40 photos",     max: 40 },
        { name: "M",  label: "41–70 photos",     max: 70 },
        { name: "L",  label: "71–100 photos",    max: 100 },
        { name: "XL", label: "100+ photos",      max: 999999 },
      ]);
    } else if (mode === "sqft") {
      setTiers(DEFAULT_TIERS);
    } else if (mode === "custom") {
      setTiers([
        { name: "Tier1", label: "Level 1", max: 0 },
        { name: "Tier2", label: "Level 2", max: 0 },
        { name: "Tier3", label: "Level 3", max: 999999 },
      ]);
    }
    // flat: no tiers needed
  }

  function resetTiers() {
    switchPricingMode(pricingMode);
  }

  // Switch measurement units (Imperial ⇄ Metric) WITHOUT changing the physical
  // size each tier covers. Stored thresholds are plain numbers; if we only flipped
  // the unit flag, a client entering 232 m² would be scored against the 2,500 "sqft"
  // threshold. So we convert the numbers (2,500 sq ft ≈ 232 m²). Custom labels are
  // preserved; only auto-generated range labels (a number + a unit word) are rebuilt.
  const SQFT_PER_SQM = 10.7639104;
  function isDefaultRangeLabel(label) {
    const s = String(label || "");
    return /\d/.test(s) && /(sq\.?\s?ft|sqft|m²|m2|square\s?met|sq\.?\s?met)/i.test(s);
  }
  function changeMeasurementUnit(newUnit) {
    if (newUnit === measurementUnit) return;
    // Only sqft⇄sqm conversion is meaningful here (unit toggle only shows these two).
    const factor = newUnit === "sqm" ? (1 / SQFT_PER_SQM) : SQFT_PER_SQM;
    const w = newUnit === "sqm" ? "m²" : "sqft";
    const convMax = (m) => {
      const n = Number(m);
      if (!Number.isFinite(n) || n <= 0 || n >= 999999) return n; // keep "unlimited"
      return Math.max(1, Math.round(n * factor));
    };
    setTiers((prev) => {
      const converted = prev.map((t) => ({ ...t, max: convMax(t.max) }));
      return converted.map((t, i) => {
        if (!isDefaultRangeLabel(t.label)) return t; // leave custom labels alone
        const isUnlimited = !(Number(t.max) > 0) || Number(t.max) >= 999999;
        let label;
        if (isUnlimited) label = `${Number(converted[i - 1]?.max || 0).toLocaleString()}+ ${w}`;
        else if (i === 0) label = `Under ${Number(t.max).toLocaleString()} ${w}`;
        else label = `${(Number(converted[i - 1].max) + 1).toLocaleString()} – ${Number(t.max).toLocaleString()} ${w}`;
        return { ...t, label };
      });
    });
    setCapMax((prev) => {
      const n = Number(prev);
      if (!Number.isFinite(n) || n <= 0) return prev;
      return String(Math.round(n * factor));
    });
    setMeasurementUnit(newUnit);
    showMsg(`Converted size ranges to ${newUnit === "sqm" ? "square meters" : "square feet"} — review them, then Save.`);
  }

  // ─── Booking config helpers ───────────────────────────────────────────────
  function toggleTimeSlot(value) {
    setTimeSlots((prev) => prev.map((s) => s.value === value ? { ...s, enabled: !s.enabled } : s));
  }

  function updateTimeSlot(value, field, val) {
    setTimeSlots((prev) => prev.map((s) => s.value === value ? { ...s, [field]: val } : s));
  }

  function addCustomField() {
    const label = newFieldLabel.trim();
    if (!label) return;
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 32) + "_" + Date.now().toString(36);
    setCustomFields((prev) => [...prev, { id, label, type: newFieldType, required: false }]);
    setNewFieldLabel(""); setNewFieldType("text");
  }

  function removeCustomField(id) {
    setCustomFields((prev) => prev.filter((f) => f.id !== id));
  }

  function toggleFieldRequired(id) {
    setCustomFields((prev) => prev.map((f) => f.id === id ? { ...f, required: !f.required } : f));
  }

  function buildBookingConfig() {
    return {
      deposit:        { type: depositType, value: Number(depositValue) || 0 },
      depositPercent: depositType === "percent" ? (Number(depositValue) || 0) : undefined,
      timeSlots,
      customFields,
      trustBadges: trustBadges.map((t) => String(t || "").trim()).filter(Boolean),
      fields: { propertyType: showPropertyType, squareFootage: showSqftField, notes: showNotesField },
      servicesExpanded,
      showSavings,
      showPackageImages,
      showRetainers,
      enableApn,
      requireServiceArea,
      autoConvertToListing,
      allowRevisionRequests,
      requireScheduleApproval,
      requireAgentPortal,
      tipsEnabled,
      serviceAgreement: { enabled: serviceAgreementEnabled, text: serviceAgreementText },
      terms:        termsText,
      privacy:      privacyText,
      availability: {
        mode:           availMode,
        businessHours:  { start: availStart, end: availEnd, days: availDays },
        intervalMinutes: Number(availInterval) || 30,
        bufferMinutes:      Number(availBuffer)      || 30,
        bufferAfterMinutes: Number(availBufferAfter) || 0,
        showWeather,
        twilightOffsetMinutes: Number(twilightOffsetMinutes) || 60,
        sunriseOffsetMinutes: Number(sunriseOffsetMinutes) || 30,
        offersTwilightShoots: !!offersTwilightShoots,
        offersSunriseShoots: !!offersSunriseShoots,
        allowAgentPhotographerSelection: allowAgentPhotographerSel,
        minNoticeHours:    Number(minNoticeHours)    || 0,
        maxAdvanceDays:    Number(maxAdvanceDays)    || 0,
        maxBookingsPerDay:  Number(maxBookingsPerDay) || 0,
        maxWeeklyHours:     Number(maxWeeklyHours)    || 0,
        durationAwareSlots,
      },
      cancellation: {
        feeEnabled:           cancelFeeEnabled,
        feePercent:           Number(cancelFeePercent)     || 0,
        feeWindowHrs:         Number(cancelFeeWindowHrs)   || 0,
        rescheduleEnabled:    rescheduleFeeEnabled,
        reschedulePercent:    Number(rescheduleFeePercent)  || 0,
        rescheduleWindowHrs:  Number(rescheduleFeeWindowHrs) || 0,
      },
    };
  }

  async function saveAvailability() {
    setSavingAvail(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ bookingConfig: buildBookingConfig() }),
      });
      if (res.ok) showMsg("Availability settings saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingAvail(false);
  }

  async function saveBookingConfig() {
    setSavingBooking(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ bookingConfig: buildBookingConfig() }),
      });
      if (res.ok) showMsg("Booking settings saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingBooking(false);
  }

  async function saveCostRates() {
    setSavingCosts(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ costRates }),
      });
      if (res.ok) showMsg("Cost rates saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingCosts(false);
  }

  async function savePrivacy() {
    setSavingPrivacy(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ bookingConfig: buildBookingConfig() }),
      });
      if (res.ok) showMsg("Privacy policy saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingPrivacy(false);
  }

  async function saveAgreement() {
    setSavingAgreement(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ bookingConfig: buildBookingConfig() }),
      });
      if (res.ok) showMsg("Service agreement saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingAgreement(false);
  }

  async function saveTerms() {
    setSavingTerms(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ bookingConfig: buildBookingConfig() }),
      });
      if (res.ok) showMsg("Terms saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingTerms(false);
  }

  async function saveTravelFee() {
    setSavingTravel(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          travelFeeConfig: {
            enabled:           travelEnabled,
            mode:              travelMode,
            flatFee:           Number(travelFlatFee) || 0,
            freeRadius:        Number(travelFreeRadius) || 20,
            ratePerMile:       Number(travelRate) || 1.5,
            maxRadius:         Number(travelMaxRadius) || 0,
            usePhotographerZip,
          },
        }),
      });
      if (res.ok) showMsg("Travel fee settings saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingTravel(false);
  }

  async function saveGalleryPrefs() {
    setSavingGalleryPrefs(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ gallerySettings: { viewerTracking, autoRenameDownloads } }),
      });
      if (res.ok) showMsg("Gallery settings saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingGalleryPrefs(false);
  }

  async function saveDomainCharge() {
    setSavingDomainCharge(true);
    try {
      const amount = Math.max(0, Math.round(Number(domainChargeAmount) || 0));
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ customDomainCharge: { enabled: domainChargeEnabled, amount } }),
      });
      if (res.ok) { setDomainChargeAmount(String(amount)); showMsg("Custom domain pricing saved."); }
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingDomainCharge(false);
  }

  async function saveNotifPrefs() {
    setSavingNotifs(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/dashboard/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ prefs: notifPrefs }),
      });
      if (res.ok) showMsg("Notification preferences saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingNotifs(false);
  }

  function toggleNotifChannel(id, channel) {
    setNotifPrefs((prev) => {
      const existing = prev[id] || { channels: { email: true, sms: true } };
      return {
        ...prev,
        [id]: {
          ...existing,
          channels: { ...existing.channels, [channel]: !(existing.channels?.[channel] !== false) },
        },
      };
    });
  }

  function saveNotifTemplate(id, data) {
    setNotifPrefs((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || { channels: { email: true, sms: true } }), ...data },
    }));
    setEditingNotif(null);
  }

  async function saveEmailTemplate() {
    setSavingTemplate(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          emailTemplate: { subject: emailTplSubject, body: emailTplBody },
          emailTemplates: {
            bookingReceived:  { subject: bookingReceivedSubject, body: bookingReceivedBody },
            bookingApproved:  { subject: bookingApprovedSubject, body: bookingApprovedBody },
            paymentReminder:  { subject: paymentReminderSubject, body: paymentReminderBody },
          },
        }),
      });
      if (res.ok) showMsg("Email templates saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingTemplate(false);
  }

  async function saveSmsTemplates() {
    setSavingSmsTemplate(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/tenants/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          smsTemplates: {
            bookingConfirmedClient:       smsBookingConfirmedClient,
            bookingConfirmedPhotographer: smsBookingConfirmedPhotog,
            mediaDeliveredClient:         smsMediaDeliveredClient,
            mediaDeliveredPhotographer:   smsMediaDeliveredPhotog,
            shootReminderClient:          smsShootReminderClient,
            shootReminderPhotographer:    smsShootReminderPhotog,
          },
        }),
      });
      if (res.ok) showMsg("SMS templates saved.");
      else showMsg("Failed to save.", "error");
    } catch { showMsg("Something went wrong.", "error"); }
    setSavingSmsTemplate(false);
  }

  // Lazily load packages/services/add-ons the first time the promo form opens,
  // so a code can be restricted to one product.
  async function loadPromoProducts() {
    if (promoProductsLoaded) return;
    try {
      const token = await auth.currentUser.getIdToken();
      const [pk, sv, ad] = await Promise.all(
        ["packages", "services", "addons"].map((t) =>
          fetch(`/api/dashboard/products?type=${t}`, { headers: { Authorization: `Bearer ${token}` } })
            .then((r) => (r.ok ? r.json() : { items: [] }))
            .catch(() => ({ items: [] }))
        )
      );
      setPromoProducts({
        packages: (pk.items || []).filter((i) => i.active !== false),
        services: (sv.items || []).filter((i) => i.active !== false),
        addons:   (ad.items || []).filter((i) => i.active !== false),
      });
      setPromoProductsLoaded(true);
    } catch { /* non-fatal — selector just stays empty */ }
  }

  async function createPromoCode(e) {
    e.preventDefault();
    if (!promoForm.code.trim() || !promoForm.value) return;
    setSavingPromo(true); setPromoError("");
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/dashboard/promo-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(promoForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create code");
      setPromoCodes((prev) => [{ id: data.id, ...promoForm, code: promoForm.code.trim().toUpperCase(), usageCount: 0, active: true }, ...prev]);
      setPromoForm({ code: "", type: "flat", value: "", description: "", usageLimit: "", minOrder: "", expiresAt: "", firstTimeOnly: false, returningOnly: false, productType: "", productId: "", productName: "" });
      setShowPromoForm(false);
    } catch (err) { setPromoError(err.message); }
    setSavingPromo(false);
  }

  async function togglePromoCode(promo) {
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/promo-codes/${promo.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ active: !promo.active }),
    });
    setPromoCodes((prev) => prev.map((p) => p.id === promo.id ? { ...p, active: !p.active } : p));
  }

  async function deletePromoCode(promo) {
    if (!confirm(`Delete code "${promo.code}"? This cannot be undone.`)) return;
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/promo-codes/${promo.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    setPromoCodes((prev) => prev.filter((p) => p.id !== promo.id));
  }

  if (loading) return (
    <div className="p-8 flex justify-center">
      <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
    </div>
  );

  const APP_URL = getAppUrl();
  const bookingUrl = `${APP_URL}/${tenant?.slug}/book`;

  const modeLabels = {
    sqft:   { unit: "Sq. Ft.", gate: "Square footage" },
    photos: { unit: "Photos",  gate: "Number of photos" },
    custom: { unit: "Value",   gate: "Custom value" },
  };


  // ── Completion signals (drive the setup ring + status pills) ──
  // A section counts as done once the user has opened it to review (or it was
  // already configured). We never require every field to be filled.
  const fieldDone = {
    identity:     !!(form.businessName && form.phone && form.fromZip),
    pricing:      pricingMode === "flat" || (Array.isArray(tiers) && tiers.length > 0),
    booking:      depositType === "none" || Number(depositValue) > 0,
    scheduling:   false,
    team:         false,
    comms:        false,
    integrations: !!tenant?.stripeConnectOnboarded,
  };
  const sectionDone = Object.fromEntries(
    Object.keys(fieldDone).map((k) => [k, !!(fieldDone[k] || viewedSections[k])])
  );

  // Built-in booking-form questions, presented like pre-filled custom questions:
  // each has a type, can be removed, and re-added. Backed by the existing toggles.
  const STD_QS = [
    { label: "Property type", type: "Select box", val: showPropertyType, set: setShowPropertyType },
    { label: "Square footage", type: "Number", val: showSqftField, set: setShowSqftField },
    { label: "Notes for the photographer", type: "Long text", val: showNotesField, set: setShowNotesField },
  ];
  const doneCount   = Object.values(sectionDone).filter(Boolean).length;
  const totalCount  = Object.keys(sectionDone).length;
  const setupPct    = Math.round((doneCount / totalCount) * 100);
  const ringCirc    = 2 * Math.PI * 22; // r=22
  const integConnected = [tenant?.stripeConnectOnboarded, tenant?.customDomain?.verified].filter(Boolean).length;

  function StatusPill({ section }) {
    if (section === "integrations") {
      return <span className="set-pill info">{integConnected} of 4 connected</span>;
    }
    return sectionDone[section]
      ? <span className="set-pill done"><svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>All done</span>
      : <span className="set-pill todo">Needs you</span>;
  }

  const PlainIntro = ({ children }) => (
    <div className="plain">
      <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
      <p>{children}</p>
    </div>
  );

  return (
    <div className={`set ${viewMode} min-h-screen`} style={{ background: "#f7f8fa" }}>
    <style dangerouslySetInnerHTML={{ __html: SETTINGS_CSS }} />
    <div className="max-w-[1440px] mx-auto px-7 pt-8">
      <div className="mb-5">
        <h1 className="page-title mb-1">Settings</h1>
        <p className="page-subtitle">Manage your business and workspace preferences.</p>
      </div>
    </div>

    <div className="set-shell">
      {/* Secondary settings navigation — the global dashboard sidebar/header are kept */}
      <aside className="set-nav">
        {SETTINGS_GROUPS.map((group) => (
          <div className="set-nav-group" key={group.label}>
            <div className="set-nav-label">{group.label}</div>
            {group.items.map((item) => (
              <button key={item.key} type="button"
                className={`set-nav-btn ${activeSection === item.key ? "on" : ""}`}
                onClick={() => goToSection(item.key)}>
                <span className="ic">{SETTINGS_ICONS[item.key]}</span>{item.label}
              </button>
            ))}
          </div>
        ))}
      </aside>

      <div className="set-main2">
        {/* Mobile category selector (desktop uses the sidebar nav above) */}
        <div className="set-mobile-nav">
          <select value={activeSection} onChange={(e) => goToSection(e.target.value)} aria-label="Settings section">
            {SETTINGS_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.items.map((item) => (
                  <option key={item.key} value={item.key}>{item.label}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        {/* Active category heading */}
        {SETTINGS_META[activeSection] && (
          <div className="set-cat-head">
            <div className="ti">{SETTINGS_META[activeSection].title}</div>
            <div className="de">{SETTINGS_META[activeSection].desc}</div>
          </div>
        )}

      {/* ─── BUSINESS INFO & BRANDING ─────────────────────────────────────── */}
      <div className="set-cat-wrap">
        {(show("business") || show("booking") || show("clientportal")) && (
        <div className="pt-2 pb-4">
      {show("booking") && (
      /* Booking URL — relocated into Booking & Checkout */
      <div className="bg-gray-50 rounded-xl border border-gray-200 p-4 mb-4">
        <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Your Booking Page</p>
        <div className="flex items-center gap-2">
          <code className="text-sm text-[#3486cf] flex-1 truncate">{bookingUrl}</code>
          <button onClick={() => { navigator.clipboard.writeText(bookingUrl); showMsg("Copied!"); }}
            className="text-xs text-[#3486cf] border border-[#3486cf]/20 px-2 py-1 rounded hover:bg-[#3486cf]/5">Copy</button>
          <a href={bookingUrl} target="_blank" rel="noopener noreferrer"
            className="text-xs text-[#3486cf] border border-[#3486cf]/20 px-2 py-1 rounded hover:bg-[#3486cf]/5">Open</a>
        </div>
      </div>
      )}

      {show("clientportal") && (
      /* Agent Portal Login — relocated into Client Portal & Delivery */
      <div className="bg-gray-50 rounded-xl border border-gray-200 p-4 mb-4">
        <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Agent Portal Login</p>
        <p className="text-xs text-gray-400 mb-2">
          Add this link to your website so agents can sign in or create an account to access their delivered media, brochures, and QR codes.
        </p>
        <div className="flex items-center gap-2">
          <code className="text-sm text-[#3486cf] flex-1 truncate">{APP_URL}/{tenant?.slug}/agent/login</code>
          <button onClick={() => { navigator.clipboard.writeText(`${APP_URL}/${tenant?.slug}/agent/login`); showMsg("Agent login URL copied!"); }}
            className="text-xs text-[#3486cf] border border-[#3486cf]/20 px-2 py-1 rounded hover:bg-[#3486cf]/5">Copy</button>
          <a href={`/${tenant?.slug}/agent/login`} target="_blank" rel="noopener noreferrer"
            className="text-xs text-[#3486cf] border border-[#3486cf]/20 px-2 py-1 rounded hover:bg-[#3486cf]/5">Open</a>
        </div>
      </div>
      )}

      {show("booking") && (
      /* Embed Code — relocated into Booking & Checkout */
      <div className="bg-gray-50 rounded-xl border border-gray-200 p-4 mb-6">
        <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Embed Booking Form</p>
        <p className="text-xs text-gray-400 mb-3">Paste this snippet into any website to embed your booking form directly. The header and navigation chrome are hidden inside the iframe.</p>
        <div className="relative">
          <pre className="text-[11px] bg-white border border-gray-200 rounded p-3 overflow-x-auto text-gray-700 leading-relaxed whitespace-pre-wrap break-all">{`<iframe\n  src="${bookingUrl}?embed=1"\n  width="100%"\n  height="700"\n  style="border:none;border-radius:12px;box-shadow:0 2px 16px rgba(0,0,0,0.08);"\n  title="Book a Session"\n  allow="payment"\n></iframe>`}</pre>
          <button
            onClick={() => { navigator.clipboard.writeText(`<iframe\n  src="${bookingUrl}?embed=1"\n  width="100%"\n  height="700"\n  style="border:none;border-radius:12px;box-shadow:0 2px 16px rgba(0,0,0,0.08);"\n  title="Book a Session"\n  allow="payment"\n></iframe>`); showMsg("Embed code copied!"); }}
            className="absolute top-2 right-2 text-xs text-[#3486cf] border border-[#3486cf]/20 px-2 py-1 rounded bg-white hover:bg-[#3486cf]/5">
            Copy
          </button>
        </div>
        <p className="text-[10px] text-gray-400 mt-2">Tip: Add this to your website, bio page, or anywhere clients should be able to book directly.</p>
      </div>
      )}

      {show("business") && (
      <form id="settings-branding" onSubmit={saveBranding} className="space-y-6 scroll-mt-24">
        {/* Business info */}
        <div className="card">
          <h2 className="font-semibold text-[#0F172A] text-base mb-1">The basics</h2>
          <p className="field-help">Just the essentials - you can change any of this later.</p>
          <div className="space-y-4 mt-4">
            <div>
              <label className="label-field">What&apos;s your business called?</label>
              <p className="field-help">The name clients will see everywhere.</p>
              <input type="text" value={form.businessName} onChange={set("businessName")} className="input-field w-full" placeholder="e.g. Nova Coast Media" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label-field">Phone number</label>
                <p className="field-help">So clients can call or text you.</p>
                <input type="tel" value={form.phone} onChange={set("phone")} className="input-field w-full" placeholder="e.g. (310) 555-0142" />
              </div>
              <div>
                <label className="label-field">{form.country === "US" ? "Your ZIP code" : "Your postal code"}</label>
                <p className="field-help">We use this to work out how far you travel to a shoot.</p>
                <input type="text" value={form.fromZip} onChange={set("fromZip")} maxLength={10} className="input-field w-full" placeholder="e.g. 90049" />
              </div>
            </div>

            {/* Regional settings - Extra (Detailed view) */}
            <div className="grid grid-cols-2 gap-4 pt-4 border-t border-gray-100 adv">
              <div>
                <label className="label-field">Time zone</label>
                <p className="field-help">Used for calendar events &amp; reminders. Get this right so shoots land at the correct time on Google Calendar.</p>
                <select value={form.timezone} onChange={set("timezone")} className="input-field w-full">
                  <option value="">Auto (from your ZIP)</option>
                  <option value="America/New_York">Eastern (New York)</option>
                  <option value="America/Chicago">Central (Chicago)</option>
                  <option value="America/Denver">Mountain (Denver)</option>
                  <option value="America/Phoenix">Arizona (no DST)</option>
                  <option value="America/Los_Angeles">Pacific (Los Angeles)</option>
                  <option value="America/Anchorage">Alaska (Anchorage)</option>
                  <option value="Pacific/Honolulu">Hawaii (Honolulu)</option>
                </select>
              </div>
              <div>
                <label className="label-field">Country / Region<span className="adv-tag">Extra</span></label>
                <p className="field-help">Sets your address format.</p>
                <select value={form.country} onChange={set("country")} className="input-field w-full">
                  <option value="US">🇺🇸 United States</option>
                  <option value="CA">🇨🇦 Canada</option>
                  <option value="AU">🇦🇺 Australia</option>
                  <option value="GB">🇬🇧 United Kingdom</option>
                  <option value="NZ">🇳🇿 New Zealand</option>
                  <option value="IE">🇮🇪 Ireland</option>
                  <option value="ZA">🇿🇦 South Africa</option>
                  <option value="OTHER">🌍 Other</option>
                </select>
              </div>
              <div>
                <label className="label-field">Temperature<span className="adv-tag">Extra</span></label>
                <p className="field-help">Fahrenheit or Celsius on weather info.</p>
                <div className="flex gap-2">
                  {[{ v: "F", label: "°F  Fahrenheit" }, { v: "C", label: "°C  Celsius" }].map(({ v, label }) => (
                    <button key={v} type="button" onClick={() => setForm((f) => ({ ...f, tempUnit: v }))}
                      className={`flex-1 py-2 px-3 text-sm border rounded-xl transition-colors ${
                        form.tempUnit === v ? "bg-[#3486cf] text-white border-[#3486cf]" : "border-gray-200 text-gray-600 hover:border-[#3486cf]/30"
                      }`}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="label-field">Money type<span className="adv-tag">Extra</span></label>
                <p className="field-help">The currency your prices are shown in.</p>
                <select value={form.currency} onChange={set("currency")} className="input-field w-full">
                  <option value="USD">USD - US Dollar</option>
                  <option value="CAD">CAD - Canadian Dollar</option>
                  <option value="AUD">AUD - Australian Dollar</option>
                  <option value="NZD">NZD - New Zealand Dollar</option>
                  <option value="GBP">GBP - British Pound</option>
                  <option value="EUR">EUR - Euro</option>
                  <option value="ZAR">ZAR - South African Rand</option>
                  <option value="MXN">MXN - Mexican Peso</option>
                  <option value="BRL">BRL - Brazilian Real</option>
                  <option value="JPY">JPY - Japanese Yen</option>
                  <option value="SGD">SGD - Singapore Dollar</option>
                  <option value="HKD">HKD - Hong Kong Dollar</option>
                  <option value="INR">INR - Indian Rupee</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Branding */}
        <div className="card">
          <h2 className="font-semibold text-[#0F172A] text-base mb-1">Your logo &amp; colors</h2>
          <p className="field-help">This makes your booking page and emails look like you.</p>
          <div className="space-y-4 mt-4">
            {/* Logo */}
            <div>
              <label className="label-field">Upload your logo</label>
              <p className="field-help">Drag a picture of your logo into the box below, or click it to pick a file.</p>
              <div className="flex items-center gap-4 mt-1">
                {logoUrl ? (
                  <div className="relative w-24 h-16 border border-gray-200 rounded-xl overflow-hidden bg-gray-50 flex items-center justify-center">
                    <img src={logoUrl} alt="Logo" className="max-w-full max-h-full object-contain p-2" />
                    <button type="button" onClick={() => setLogoUrl("")}
                      className="absolute top-1 right-1 w-5 h-5 bg-white rounded-full shadow flex items-center justify-center text-gray-400 hover:text-red-500 transition-colors border border-gray-200">
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
                    </button>
                  </div>
                ) : (
                  <div className="w-24 h-16 border-2 border-dashed border-gray-200 rounded-xl flex items-center justify-center text-gray-300">
                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909M3 3h18M3 21h18" /></svg>
                  </div>
                )}
                <div className="flex-1">
                  <label className={`inline-flex items-center gap-2 text-sm px-3 py-2 border border-gray-200 rounded-xl cursor-pointer hover:border-[#3486cf]/40 transition-colors ${uploadingLogo ? "opacity-50 pointer-events-none" : ""}`}>
                    <svg className="w-4 h-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" /></svg>
                    {uploadingLogo ? "Uploading…" : logoUrl ? "Replace logo" : "Upload logo"}
                    <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])} />
                  </label>
                  <p className="text-xs text-gray-400 mt-1.5">PNG or SVG recommended. Shown on invoices sent to clients.</p>
                </div>
              </div>
            </div>
            <div>
              <label className="label-field">One-line slogan</label>
              <p className="field-help">A short phrase about what you do.</p>
              <input type="text" value={form.tagline} onChange={set("tagline")} className="input-field w-full"
                placeholder="e.g. Beautiful real estate photos" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label-field">Main color</label>
                <p className="field-help">Tap the square to change it.</p>
                <div className="flex gap-2 items-center">
                  <input type="color" value={form.primaryColor} onChange={set("primaryColor")}
                    className="w-10 h-10 rounded cursor-pointer border border-gray-200" />
                  <input type="text" value={form.primaryColor} onChange={set("primaryColor")}
                    className="input-field flex-1 font-mono text-sm" />
                </div>
              </div>
              <div className="adv">
                <label className="label-field">Second color<span className="adv-tag">Extra</span></label>
                <p className="field-help">Used for buttons and highlights.</p>
                <div className="flex gap-2 items-center">
                  <input type="color" value={form.accentColor} onChange={set("accentColor")}
                    className="w-10 h-10 rounded cursor-pointer border border-gray-200" />
                  <input type="text" value={form.accentColor} onChange={set("accentColor")}
                    className="input-field flex-1 font-mono text-sm" />
                </div>
              </div>
            </div>
            {/* Preview */}
            <div className="rounded-xl overflow-hidden border border-gray-200 mt-2">
              <div style={{ background: form.primaryColor }} className="px-4 py-3">
                <span style={{ color: form.accentColor }} className="font-display text-sm tracking-widest uppercase">
                  {form.businessName || "Your Business"}
                </span>
              </div>
              <div className="px-4 py-3 bg-white text-xs text-gray-500">{form.tagline || "Your tagline"}</div>
            </div>
          </div>
        </div>

        <button type="submit" disabled={saving} className="btn-primary px-8 py-3">
          {saving ? "Saving…" : "Save Settings"}
        </button>
      </form>
      )}
        </div>
        )}
      </div>

      {/* ─── PRICING ─────────────────────────────────────────────────────────── */}
      <div className="set-cat-wrap">
        {show("pricing") && (
        <div className="pt-2 pb-4">
      {/* ─── Pricing Tiers ─────────────────────────────────────────────────────── */}
      <div id="settings-pricing" className="card mt-6 scroll-mt-24">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-display text-[#3486cf] text-base">Pricing Tiers</h2>
          <button onClick={resetTiers} className="text-xs text-gray-400 hover:text-[#3486cf]">Reset to defaults</button>
        </div>
        <p className="text-sm text-gray-500 mb-5">
          Pick how you want to charge, then set your price ranges. We&apos;ll apply this everywhere automatically.
        </p>

        {/* Pricing mode */}
        <div className="mb-5">
          <label className="label-field">How do you want to charge?</label>
          <p className="field-help">Pick one. Most photographers charge by house size, so if that&apos;s you, leave the first one picked. You can switch later.</p>
          {!tenantLoaded ? (
            <div className="choices2">
              {[0,1].map((i) => <div key={i} className="h-20 bg-gray-100 rounded-xl animate-pulse" />)}
            </div>
          ) : (
            <div className="choices2">
              {[
                { value: "sqft",   label: "By house size", desc: "Bigger house = higher price. Most common." },
                { value: "flat",   label: "One flat price", desc: "Same price every time. The simplest." },
                { value: "photos", label: "By photo count", desc: "Price goes up with the number of photos.", adv: true },
                { value: "custom", label: "Your own way", desc: "Make up your own question and ranges.", adv: true },
              ].map((m) => (
                <button key={m.value} type="button" onClick={() => switchPricingMode(m.value)}
                  className={`choice ${pricingMode === m.value ? "on" : ""}${m.adv ? " adv" : ""}`}>
                  <span className="pick" />
                  <span className="ct">{m.label}{m.adv && <span className="adv-tag">Extra</span>}</span>
                  <span className="cs">{m.desc}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Measurement units — only relevant when charging by house size */}
        {pricingMode === "sqft" && (
          <div className="mb-5">
            <label className="label-field">Measurement units</label>
            <p className="field-help">Choose the unit clients enter and see for property size.</p>
            <div className="flex gap-2">
              {[
                { value: "sqft", label: "Imperial", desc: "Square feet (sq ft)" },
                { value: "sqm",  label: "Metric",   desc: "Square meters (m²)" },
              ].map((u) => (
                <button key={u.value} type="button" onClick={() => changeMeasurementUnit(u.value)}
                  className={`flex-1 px-3 py-2.5 rounded-xl border-2 text-left transition-all ${measurementUnit === u.value ? "border-[#3486cf] bg-[#3486cf]/5" : "border-gray-200 hover:border-gray-300"}`}>
                  <p className="text-sm font-semibold text-[#0F172A]">{u.label}</p>
                  <p className="text-[11px] text-gray-400">{u.desc}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Tier table - hidden for flat pricing */}
        {pricingMode === "flat" && (
          <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2 mb-4">
            Flat pricing is active. Clients will not be asked for square footage - every product uses its base price.
          </p>
        )}
        {pricingMode !== "flat" && (
          <div className="mb-2">
            <h3 className="text-sm font-semibold text-[#0F172A] mb-1">Set your size groups</h3>
            <p className="field-help">A property that falls in each range gets that group&apos;s price. The middle name is what clients see.</p>
          </div>
        )}
        <div className={`space-y-2 mb-4 ${pricingMode === "flat" ? "opacity-40 pointer-events-none" : ""}`}>
          <div className="grid grid-cols-12 text-xs text-gray-400 uppercase tracking-wide font-medium px-1 mb-1">
            <div className="col-span-3">Group</div>
            <div className="col-span-4">What the client sees</div>
            <div className="col-span-2 text-right pr-2">Smallest</div>
            <div className="col-span-2">Biggest</div>
            <div className="col-span-1" />
          </div>
          {tiers.map((tier, i) => {
            const prevMax = i === 0 ? 0 : (tiers[i - 1].max === 999999 ? null : tiers[i - 1].max + 1);
            const isLast  = i === tiers.length - 1;
            return (
              <div key={i} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-3">
                  <input type="text" value={tier.name} onChange={(e) => updateTier(i, "name", e.target.value)}
                    className="input-field py-2 text-sm font-mono" placeholder="Tier ID" />
                </div>
                <div className="col-span-4">
                  <input type="text" value={tier.label} onChange={(e) => updateTier(i, "label", e.target.value)}
                    className="input-field py-2 text-sm" placeholder="Shown to client" />
                </div>
                {/* "From" - read-only, derived from previous tier */}
                <div className="col-span-2 text-right pr-2">
                  <span className="text-sm text-gray-400 font-mono">
                    {i === 0 ? "0" : prevMax?.toLocaleString()}
                  </span>
                </div>
                {/* "To" - editable max */}
                <div className="col-span-2">
                  {!isLast ? (
                    <input type="number" value={tier.max === 999999 ? "" : tier.max}
                      onChange={(e) => updateTier(i, "max", e.target.value)}
                      className="input-field py-2 text-sm" placeholder="e.g. 800" min="1" />
                  ) : (
                    <span className="text-sm text-gray-400">unlimited</span>
                  )}
                </div>
                <div className="col-span-1 flex justify-center">
                  {tiers.length > 2 && (
                    <button onClick={() => removeTier(i)} className="text-red-400 hover:text-red-600 text-lg leading-none">×</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {pricingMode === "custom" && (
          <div className="mb-4 p-3 bg-gray-50 rounded border border-gray-200">
            <label className="label-field">Gate question label</label>
            <p className="text-xs text-gray-400 mb-2">What will clients be asked for at booking? (e.g. "Number of rooms", "Project size")</p>
            <input type="text" value={customGateLabel}
              onChange={(e) => setCustomGateLabel(e.target.value)}
              className="input-field w-full text-sm"
              placeholder="e.g. Number of rooms" />
          </div>
        )}

        {/* Maximum cap - turn off "unlimited" and refuse jobs above a size */}
        {pricingMode !== "flat" && (
          <div className="mb-4 p-3 bg-gray-50 rounded-lg border border-gray-200">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-[#0F172A]">Set a maximum I'll accept</p>
                <p className="text-xs text-gray-400">Turn off unlimited. Online bookings above this {pricingMode === "custom" ? (customGateLabel || "value").toLowerCase() : (modeLabels[pricingMode]?.gate?.toLowerCase() || "size")} are blocked (clients are told to contact you).</p>
              </div>
              <button type="button" onClick={() => setCapEnabled((v) => !v)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 ${capEnabled ? "bg-[#3486cf]" : "bg-gray-300"}`}>
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${capEnabled ? "translate-x-6" : "translate-x-1"}`} />
              </button>
            </label>
            {capEnabled && (
              <div className="mt-3 flex items-center gap-2">
                <span className="text-xs text-gray-500">Maximum</span>
                <input type="number" min="1" value={capMax} onChange={(e) => setCapMax(e.target.value)}
                  className="input-field py-2 text-sm w-40" placeholder={pricingMode === "sqft" ? "e.g. 20000" : "e.g. 50"} />
                <span className="text-xs text-gray-500">{pricingMode === "custom" ? (customGateLabel || "") : (modeLabels[pricingMode]?.gate || "")}</span>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-3">
          <button type="button" onClick={addTier}
            className="text-sm text-[#3486cf] border border-[#3486cf]/20 px-3 py-1.5 rounded hover:bg-[#3486cf]/5">
            + Add tier
          </button>
          <p className="text-xs text-gray-400">
            {pricingMode === "flat" ? "With flat pricing, all products use their base price." :
             pricingMode === "custom" ? `Client will be asked: "${customGateLabel}"` :
             `Client will be asked for their ${modeLabels[pricingMode]?.gate?.toLowerCase() || "value"} at booking.`}
          </p>
        </div>

        <div className="mt-5 pt-4 border-t border-gray-100">
          <button onClick={savePricingConfig} disabled={savingTiers} className="btn-primary px-8 py-3">
            {savingTiers ? "Saving…" : "Save Pricing Config"}
          </button>
        </div>
      </div>
        </div>
        )}
      </div>

      {/* ─── BOOKING SETTINGS ────────────────────────────────────────────────── */}
      <div className="set-cat-wrap">
        {show("booking") && (
        <div className="pt-2 pb-4">
      {/* ─── Booking Config ──────────────────────────────────────────────────── */}
      <div id="settings-booking" className="card mt-8 space-y-8 scroll-mt-24">
        <div>
          <h2 className="font-semibold text-[#0F172A] text-base mb-1">Deposit &amp; booking form</h2>
          <p className="text-sm text-gray-500">Set what clients pay up front and what you ask them on the form.</p>
        </div>

        {/* Deposit config */}
        <div id="settings-deposits" className="scroll-mt-24">
          <h3 className="text-sm font-semibold text-[#0F172A] mb-1">Money up front</h3>
          <p className="field-help">Choose how much a client pays to lock in a shoot. The rest is due later. Most studios take a 50% deposit.</p>
          <div className="grid grid-cols-3 gap-2 mb-3">
            {[
              { value: "percent", label: "% of total",  desc: "e.g. 50% deposit" },
              { value: "fixed",   label: "Fixed amount", desc: "e.g. $200 flat deposit" },
              { value: "none",    label: "No deposit",   desc: "Clients pay in full" },
            ].map((m) => (
              <button key={m.value} type="button" onClick={() => {
                if (m.value !== depositType) {
                  setDepositType(m.value);
                  if (m.value === "percent") setDepositValue(50);
                  else if (m.value === "fixed") setDepositValue(200);
                }
              }}
                className={`p-3 border rounded-xl text-left transition-colors ${
                  depositType === m.value ? "border-[#3486cf] bg-[#3486cf]/5" : "border-gray-200 hover:border-[#3486cf]/30"
                }`}>
                <p className={`text-sm font-semibold ${depositType === m.value ? "text-[#3486cf]" : "text-[#0F172A]"}`}>{m.label}</p>
                <p className="text-xs text-gray-400 mt-0.5">{m.desc}</p>
              </button>
            ))}
          </div>

          {depositType !== "none" && (
            <div className="flex items-center gap-3">
              <span className="text-sm text-gray-500">
                {depositType === "percent" ? "Percentage:" : "Amount: $"}
              </span>
              <input
                type="number" value={depositValue}
                onChange={(e) => setDepositValue(e.target.value)}
                min="0" max={depositType === "percent" ? 100 : undefined}
                className="input-field w-28 text-sm"
              />
              {depositType === "percent" && <span className="text-sm text-gray-400">%</span>}
              <span className="text-xs text-gray-400 ml-2">
                {depositType === "percent"
                  ? `On a $1,000 order, deposit = $${Math.round(1000 * (depositValue / 100))}`
                  : `Fixed deposit regardless of order size`}
              </span>
            </div>
          )}
          {depositType === "none" && (
            <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded px-3 py-2">
              Clients will be required to pay the full amount upfront at booking.
            </p>
          )}
        </div>

        {/* Booking form questions (standard + your own) */}
        <div>
          <h3 className="text-sm font-semibold text-[#0F172A] mb-1">Questions on your booking form</h3>
          <p className="field-help mb-3">The address is always asked. Turn off any standard questions you don&apos;t need, or add your own below.</p>

          {/* Unified question list: standard (deletable) + your own */}
          {(STD_QS.some((q) => q.val) || customFields.length > 0) && (
            <div className="space-y-2 mb-3">
              {STD_QS.filter((q) => q.val).map((q) => (
                <div key={q.label} className="flex items-center gap-3 border border-gray-200 rounded-xl px-3 py-2.5 bg-gray-50">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-[#0F172A] truncate">{q.label}</p>
                    <p className="text-xs text-gray-400">{q.type} · standard</p>
                  </div>
                  <button type="button" onClick={() => q.set(false)} title="Remove this question"
                    className="text-red-400 hover:text-red-600 text-lg leading-none">×</button>
                </div>
              ))}
              {customFields.map((f) => (
                <div key={f.id} className="flex items-center gap-3 border border-gray-200 rounded-xl px-3 py-2.5 bg-gray-50">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-[#0F172A] truncate">{f.label}</p>
                    <p className="text-xs text-gray-400">{f.type}{f.required ? " · required" : " · optional"}</p>
                  </div>
                  <button
                    onClick={() => toggleFieldRequired(f.id)}
                    className={`text-xs px-2 py-1 rounded border transition-colors ${
                      f.required ? "bg-[#3486cf]/10 border-[#3486cf]/20 text-[#3486cf]" : "border-gray-200 text-gray-400 hover:border-[#3486cf]/30"
                    }`}
                  >
                    {f.required ? "Required" : "Optional"}
                  </button>
                  <button onClick={() => removeCustomField(f.id)} className="text-red-400 hover:text-red-600 text-lg leading-none">×</button>
                </div>
              ))}
            </div>
          )}

          <div className="flex gap-2">
            <input type="text" value={newFieldLabel}
              onChange={(e) => setNewFieldLabel(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addCustomField()}
              placeholder="Field label (e.g. Gate Code)" className="input-field flex-1 text-sm" />
            <select value={newFieldType} onChange={(e) => setNewFieldType(e.target.value)} className="input-field text-sm w-36">
              <option value="text">Text box</option>
              <option value="textarea">Long text</option>
              <option value="number">Number</option>
              <option value="date">Date</option>
            </select>
            <button onClick={addCustomField} disabled={!newFieldLabel.trim()}
              className="btn-primary px-4 py-2 text-sm">Add</button>
          </div>

          {STD_QS.some((q) => !q.val) && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-gray-400">Add back a standard question:</span>
              {STD_QS.filter((q) => !q.val).map((q) => (
                <button key={q.label} type="button" onClick={() => q.set(true)}
                  className="text-xs border border-gray-200 rounded-full px-3 py-1 text-[#3486cf] hover:bg-[#3486cf]/5 transition-colors">
                  + {q.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Booking trust badges */}
        <div className="pt-4 border-t border-gray-100 mt-2 adv">
          <label className="label-field">Booking page reassurance lines<span className="adv-tag">Extra</span></label>
          <p className="text-xs text-gray-400 mb-3">
            Short trust lines shown under the deposit on the booking page. Only add ones that are true for your studio
            (e.g. your real reschedule or balance policy). Leave empty to hide them entirely.
          </p>
          <div className="space-y-2">
            {trustBadges.map((t, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="text-green-600 flex-shrink-0">✓</span>
                <input type="text" value={t}
                  onChange={(e) => setTrustBadges((prev) => prev.map((x, n) => n === i ? e.target.value : x))}
                  className="input-field flex-1 text-sm" placeholder="e.g. Free reschedule up to 24h before" maxLength={90} />
                <button onClick={() => setTrustBadges((prev) => prev.filter((_, n) => n !== i))}
                  className="text-gray-300 hover:text-red-500 text-lg leading-none px-1">×</button>
              </div>
            ))}
          </div>
          {trustBadges.length < 5 && (
            <button onClick={() => setTrustBadges((prev) => [...prev, ""])}
              className="text-xs font-semibold text-[#3486cf] hover:text-[#2a6dab] mt-2">+ Add a line</button>
          )}
        </div>

        {/* Package step: services expanded by default */}
        <div className="pt-4 border-t border-gray-100 mt-2">
          <div className="flex items-center justify-between">
            <div className="pr-4">
              <span className="text-sm text-[#0F172A]">Show individual services expanded by default</span>
              <p className="text-xs text-gray-400 mt-0.5">
                When on, the “individual services” list on the package step starts open instead of collapsed.
              </p>
            </div>
            <button type="button" onClick={() => setServicesExpanded((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors ${servicesExpanded ? "bg-[#3486cf]" : "bg-gray-200"}`}>
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${servicesExpanded ? "translate-x-4" : "translate-x-0"}`} />
            </button>
          </div>
        </div>

        {/* Package step: savings callout */}
        <div className="pt-4 border-t border-gray-100 mt-2">
          <div className="flex items-center justify-between">
            <div className="pr-4">
              <span className="text-sm text-[#0F172A]">Show “Save $X vs. à la carte” callout</span>
              <p className="text-xs text-gray-400 mt-0.5">
                When on, package cards highlight how much a client saves versus buying the services individually. Turn off if you’d rather not draw attention to the discount.
              </p>
            </div>
            <button type="button" onClick={() => setShowSavings((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors ${showSavings ? "bg-[#3486cf]" : "bg-gray-200"}`}>
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${showSavings ? "translate-x-4" : "translate-x-0"}`} />
            </button>
          </div>
        </div>

        {/* Package step: show images */}
        <div className="pt-4 border-t border-gray-100 mt-2">
          <div className="flex items-center justify-between">
            <div className="pr-4">
              <span className="text-sm text-[#0F172A]">Show photos on package &amp; service cards</span>
              <p className="text-xs text-gray-400 mt-0.5">
                When on, package and service cards show any photos you&apos;ve uploaded for that product. Turn off for a cleaner, text-only layout. (Cards never show a photo unless one is uploaded for the product.)
              </p>
            </div>
            <button type="button" onClick={() => setShowPackageImages((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors ${showPackageImages ? "bg-[#3486cf]" : "bg-gray-200"}`}>
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${showPackageImages ? "translate-x-4" : "translate-x-0"}`} />
            </button>
          </div>
        </div>

        {/* Package step: show ongoing plans */}
        <div className="pt-4 border-t border-gray-100 mt-2">
          <div className="flex items-center justify-between">
            <div className="pr-4">
              <span className="text-sm text-[#0F172A]">Show ongoing plans (retainers) on the booking form</span>
              <p className="text-xs text-gray-400 mt-0.5">
                When on, any active recurring plans appear as an optional section on the services step. Turn off to keep ongoing plans out of the standard booking flow (your plans and subscriptions are not deleted).
              </p>
            </div>
            <button type="button" onClick={() => setShowRetainers((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors ${showRetainers ? "bg-[#3486cf]" : "bg-gray-200"}`}>
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${showRetainers ? "translate-x-4" : "translate-x-0"}`} />
            </button>
          </div>
        </div>

        {/* APN toggle */}
        <div className="pt-4 border-t border-gray-100 mt-2">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => setEnableApn((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors mt-0.5 ${enableApn ? "bg-[#3486cf]" : "bg-gray-200"}`}
            >
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${enableApn ? "translate-x-4" : "translate-x-0"}`} />
            </button>
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Enable APN / Land Parcel Field</p>
              <p className="text-xs text-gray-400 mt-0.5">
                Shows an optional APN (Assessor Parcel Number) field on the booking form.
                Useful if you offer land or vacant lot photography.
              </p>
            </div>
          </div>
        </div>

        {/* Service area gate toggle */}
        <div className="pt-4 border-t border-gray-100">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => setRequireServiceArea((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors mt-0.5 ${requireServiceArea ? "bg-[#3486cf]" : "bg-gray-200"}`}
            >
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${requireServiceArea ? "translate-x-4" : "translate-x-0"}`} />
            </button>
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Require address to be in a service zone</p>
              <p className="text-xs text-gray-400 mt-0.5">
                If enabled, bookings are blocked for addresses outside your defined service areas.
                Clients will see your contact info (phone &amp; email) and be asked to reach out.
                Configure zones in the <a href="/dashboard/service-areas" className="text-[#3486cf] underline">Service Areas</a> page.
              </p>
            </div>
          </div>
        </div>

        {/* Auto-convert to listing toggle */}
        <div className="pt-4 border-t border-gray-100">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => setAutoConvertToListing((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors mt-0.5 ${autoConvertToListing ? "bg-[#3486cf]" : "bg-gray-200"}`}
            >
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${autoConvertToListing ? "translate-x-4" : "translate-x-0"}`} />
            </button>
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Auto-convert bookings to listing workspaces</p>
              <p className="text-xs text-gray-400 mt-0.5">
                When ON, every new booking automatically becomes a listing workspace (gallery, property site, deliverables).
                When OFF, bookings are plain orders - you manually promote them via "Create Listing Workspace" on the booking page.
              </p>
            </div>
          </div>
        </div>

        {/* Revision Requests toggle */}
        <div className="pt-4 border-t border-gray-100">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => setAllowRevisionRequests((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors mt-0.5 ${allowRevisionRequests ? "bg-[#3486cf]" : "bg-gray-200"}`}
            >
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${allowRevisionRequests ? "translate-x-4" : "translate-x-0"}`} />
            </button>
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Allow agent revision requests</p>
              <p className="text-xs text-gray-400 mt-0.5">
                When ON, agents can submit revision requests from their portal. Requests appear in your Revisions inbox.
              </p>
            </div>
          </div>
        </div>

        {/* Schedule approval toggle */}
        <div className="pt-4 border-t border-gray-100">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => setRequireScheduleApproval((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors mt-0.5 ${requireScheduleApproval ? "bg-[#3486cf]" : "bg-gray-200"}`}
            >
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${requireScheduleApproval ? "translate-x-4" : "translate-x-0"}`} />
            </button>
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Require schedule approval</p>
              <p className="text-xs text-gray-400 mt-0.5">
                When ON, the time an agent selects during booking is a preference, not a confirmed appointment.
                You review and confirm (or propose a new time) from the booking detail page.
                The agent is notified by email once the time is confirmed or changed.
              </p>
            </div>
          </div>

          {/* Checkout tipping toggle */}
          <div className="flex items-start gap-3 py-3 border-t border-gray-100">
            <button
              type="button"
              onClick={() => setTipsEnabled((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors mt-0.5 ${tipsEnabled ? "bg-[#3486cf]" : "bg-gray-200"}`}
            >
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${tipsEnabled ? "translate-x-4" : "translate-x-0"}`} />
            </button>
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Offer tipping at checkout</p>
              <p className="text-xs text-gray-400 mt-0.5">
                When ON, customers can add an optional tip on the checkout screen before the shoot.
                Turn OFF to remove the tip selector entirely.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 py-3 border-t border-gray-100">
            <button
              type="button"
              onClick={() => setRequireAgentPortal((v) => !v)}
              className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors mt-0.5 ${requireAgentPortal ? "bg-[#3486cf]" : "bg-gray-200"}`}
            >
              <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${requireAgentPortal ? "translate-x-4" : "translate-x-0"}`} />
            </button>
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Require agent portal signup to download</p>
              <p className="text-xs text-gray-400 mt-0.5">
                When ON, clients can view their gallery freely but must create a free agent portal account before downloading any files.
                When OFF, a subtle sign-up callout is shown at the top and bottom of the gallery instead.
              </p>
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-gray-100">
          <button onClick={saveBookingConfig} disabled={savingBooking} className="btn-primary px-8 py-3">
            {savingBooking ? "Saving…" : "Save Booking Settings"}
          </button>
        </div>
      </div>
        </div>
        )}
      </div>

      {/* ─── SCHEDULING & POLICIES (split out of Booking) ───────────────────── */}
      <div className="set-cat-wrap">
        {(show("scheduling") || show("travel") || show("policies")) && (
        <div className="pt-2 pb-4">

      {/* ─── Availability (Scheduling) ─────────────────────────────────────── */}
      {show("scheduling") && (
      <div id="settings-availability" className="card mt-6 scroll-mt-24">
        <h2 className="font-semibold text-[#0F172A] text-base mb-1">Availability & Scheduling</h2>
        <p className="text-sm text-gray-500 mb-6">
          Control how time slots are offered to clients on the booking schedule step.
        </p>

        {/* Owner shoots? - moved here from the calendar for clarity */}
        <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl mb-6">
          <div>
            <p className="text-sm font-medium text-[#0F172A]">I personally shoot</p>
            <p className="text-xs text-gray-400">When on, you appear as a photographer in the booking schedule and can be assigned shoots. Turn off if you only manage.</p>
          </div>
          <button type="button" onClick={toggleOwnerShoots}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 ${ownerShoots ? "bg-[#3486cf]" : "bg-gray-300"}`}>
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${ownerShoots ? "translate-x-6" : "translate-x-1"}`} />
          </button>
        </div>

        {/* Mode toggle */}
        <div className="mb-5">
          <label className="label-field mb-2">Booking Mode</label>
          <div className="flex gap-2">
            {[
              { value: "slots", label: "Time Grid" },
              { value: "real",  label: "Live Availability" },
              { value: "named", label: "Named Slots" },
            ].map((m) => (
              <button key={m.value} type="button" onClick={() => setAvailMode(m.value)}
                className={`px-4 py-2 border rounded text-sm font-medium transition-colors ${
                  availMode === m.value ? "border-[#3486cf] bg-[#3486cf] text-white" : "border-gray-200 text-gray-600 hover:border-[#3486cf]/40"
                }`}>
                {m.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-400 mt-1.5">
            {availMode === "slots"  && "Fixed intervals within business hours - client picks an exact time."}
            {availMode === "real"   && "Only shows times not already booked, respecting shoot duration and buffer."}
            {availMode === "named"  && "Client picks a named window: Morning, Afternoon, or Flexible."}
          </p>
        </div>

        {/* Business hours - shown for time grid + real availability */}
        <div className={`mb-5 ${availMode === "named" ? "hidden" : ""}`}>
          <div className="mb-3">
            <label className="label-field mb-2">Working Days</label>
            <div className="flex gap-1.5 flex-wrap">
              {[["mon","Mon"],["tue","Tue"],["wed","Wed"],["thu","Thu"],["fri","Fri"],["sat","Sat"],["sun","Sun"]].map(([val, label]) => {
                const active = availDays.includes(val);
                return (
                  <button key={val} type="button"
                    onClick={() => setAvailDays((d) => active ? d.filter((x) => x !== val) : [...d, val])}
                    className={`px-3 py-1.5 rounded text-xs font-semibold border transition-colors ${
                      active ? "bg-[#3486cf] text-white border-[#3486cf]" : "bg-white text-gray-500 border-gray-200 hover:border-gray-400"
                    }`}>
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center gap-4">
            <div>
              <label className="label-field">Start time</label>
              <input type="time" value={availStart} onChange={(e) => setAvailStart(e.target.value)}
                className="input-field text-sm" />
            </div>
            <span className="text-gray-400 mt-5">to</span>
            <div>
              <label className="label-field">End time</label>
              <input type="time" value={availEnd} onChange={(e) => setAvailEnd(e.target.value)}
                className="input-field text-sm" />
            </div>
          </div>
        </div>

        {/* Slot interval - shown for time grid + real availability */}
        <div className={`mb-5 ${availMode === "named" ? "hidden" : ""}`}>
          <label className="label-field mb-2">Timing</label>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label-field text-[11px]">Slot interval</label>
              <select value={availInterval} onChange={(e) => setAvailInterval(e.target.value)} className="input-field w-full text-sm">
                <option value={15}>15 min</option>
                <option value={30}>30 min</option>
                <option value={60}>60 min</option>
              </select>
            </div>
            <div>
              <label className="label-field text-[11px]">Buffer before shoot (min)</label>
              <input type="number" value={availBuffer} min={0} step={15}
                onChange={(e) => setAvailBuffer(e.target.value)}
                className="input-field w-full text-sm" />
              <p className="text-[10px] text-gray-400 mt-0.5">Travel / prep time before each appointment.</p>
            </div>
            <div>
              <label className="label-field text-[11px]">Buffer after shoot (min)</label>
              <input type="number" value={availBufferAfter} min={0} step={15}
                onChange={(e) => setAvailBufferAfter(e.target.value)}
                className="input-field w-full text-sm" />
              <p className="text-[10px] text-gray-400 mt-0.5">Wind-down / editing time after each appointment.</p>
            </div>
          </div>
          {/* Duration-aware blocking only applies to Time Grid mode. Live
              Availability is always duration-aware by design, so the toggle
              would be redundant there. */}
          {availMode === "slots" && (
            <div className="mt-4 flex items-center justify-between gap-4 border border-gray-100 rounded-xl px-4 py-3">
              <div>
                <p className="text-sm font-medium text-[#0F172A]">Duration-aware slot blocking</p>
                <p className="text-xs text-gray-400 mt-0.5">
                  Hide grid slots where the full service duration can&apos;t fit - e.g. a 1-hour service blocks 9:30 AM if 10:00 AM is busy.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDurationAwareSlots((v) => !v)}
                className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full border-2 border-transparent transition-colors ${durationAwareSlots ? "bg-[#3486cf]" : "bg-gray-200"}`}>
                <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform ${durationAwareSlots ? "translate-x-4" : "translate-x-0"}`} />
              </button>
            </div>
          )}
          {availMode === "real" && (
            <p className="mt-4 text-xs text-gray-400 border border-gray-100 rounded-xl px-4 py-3">
              Live Availability always respects shoot duration and buffer - no extra setting needed.
            </p>
          )}
        </div>

        {/* Named time slots - only shown when "named" mode is selected */}
        <div className={`mb-5 ${availMode !== "named" ? "hidden" : ""}`}>
          <label className="label-field mb-2">Named Time Slot Options</label>
          <div className="space-y-2">
            {timeSlots.map((slot) => (
              <div key={slot.value} className={`border rounded-xl px-3 py-2.5 flex items-center gap-3 ${slot.enabled ? "border-gray-200 bg-white" : "border-dashed border-gray-200 bg-gray-50 opacity-60"}`}>
                <div
                  onClick={() => toggleTimeSlot(slot.value)}
                  className={`relative w-9 h-5 rounded-full flex-shrink-0 cursor-pointer transition-colors ${slot.enabled ? "bg-[#3486cf]" : "bg-gray-300"}`}>
                  <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${slot.enabled ? "translate-x-4" : "translate-x-0.5"}`} />
                </div>
                <div className="flex-1 grid grid-cols-2 gap-2">
                  <input type="text" value={slot.label} disabled={!slot.enabled}
                    onChange={(e) => updateTimeSlot(slot.value, "label", e.target.value)}
                    className="input-field py-1.5 text-sm" placeholder="Label" />
                  <input type="text" value={slot.desc} disabled={!slot.enabled}
                    onChange={(e) => updateTimeSlot(slot.value, "desc", e.target.value)}
                    className="input-field py-1.5 text-sm text-gray-500" placeholder="Description" />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Weather Widget */}
        <div className="pt-4 border-t border-gray-100">
          <h3 className="text-sm font-semibold text-[#0F172A] mb-1">Weather Report</h3>
          <p className="text-xs text-gray-400 mb-3">Show a weather forecast (temp, UV, AQI) on each booking for the shoot date and location. Shown to admin only.</p>
          <label className="flex items-center gap-3 cursor-pointer">
            <button type="button" onClick={() => setShowWeather((v) => !v)}
              className={`w-10 h-5 rounded-full transition-colors relative flex-shrink-0 ${showWeather ? "bg-[#3486cf]" : "bg-gray-200"}`}>
              <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${showWeather ? "left-5" : "left-0.5"}`} />
            </button>
            <span className="text-sm text-[#0F172A]">{showWeather ? "Weather widget enabled" : "Weather widget disabled"}</span>
          </label>
        </div>

        {/* Twilight Offset */}
        <div className="pt-4 border-t border-gray-100">
          <label className="flex items-start gap-2.5 cursor-pointer mb-2">
            <input type="checkbox" checked={offersTwilightShoots}
              onChange={(e) => setOffersTwilightShoots(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#3486cf]" />
            <span>
              <span className="text-sm font-semibold text-[#0F172A]">We offer twilight shoots</span>
              <span className="block text-xs text-gray-400">Allow clients to book twilight (around sunset) sessions.</span>
            </span>
          </label>
          {offersTwilightShoots && (
            <div className="pl-7">
              <h3 className="text-sm font-semibold text-[#0F172A] mb-1">Twilight Shoot Offset</h3>
              <p className="text-xs text-gray-400 mb-3">
                The suggested twilight start time is this many minutes before the real sunset for the property&apos;s location.
              </p>
              <div className="flex items-center gap-3">
                <input type="number" value={twilightOffsetMinutes} min={0} max={180} step={5}
                  onChange={(e) => setTwilightOffsetMinutes(e.target.value)}
                  className="input-field w-24 text-sm" />
                <span className="text-sm text-gray-500">minutes before sunset</span>
              </div>
            </div>
          )}
        </div>

        {/* Sunrise Offset */}
        <div className="pt-4 border-t border-gray-100">
          <label className="flex items-start gap-2.5 cursor-pointer mb-2">
            <input type="checkbox" checked={offersSunriseShoots}
              onChange={(e) => setOffersSunriseShoots(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#3486cf]" />
            <span>
              <span className="text-sm font-semibold text-[#0F172A]">We offer sunrise shoots</span>
              <span className="block text-xs text-gray-400">Allow clients to book early-morning (around sunrise) sessions. Leave off if you don&apos;t do morning shoots.</span>
            </span>
          </label>
          {offersSunriseShoots && (
            <div className="pl-7">
              <h3 className="text-sm font-semibold text-[#0F172A] mb-1">Sunrise Shoot Offset</h3>
              <p className="text-xs text-gray-400 mb-3">
                The suggested start time is this many minutes after the real sunrise for the property&apos;s location.
              </p>
              <div className="flex items-center gap-3">
                <input type="number" value={sunriseOffsetMinutes} min={0} max={180} step={5}
                  onChange={(e) => setSunriseOffsetMinutes(e.target.value)}
                  className="input-field w-24 text-sm" />
                <span className="text-sm text-gray-500">minutes after sunrise</span>
              </div>
            </div>
          )}
        </div>

        {/* Booking Limits */}
        <div className="pt-4 border-t border-gray-100">
          <h3 className="text-sm font-semibold text-[#0F172A] mb-1">Booking Limits</h3>
          <p className="text-xs text-gray-400 mb-3">Control how far in advance clients can book and how many shoots your team can take on.</p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-field text-[11px]">Minimum notice (hours)</label>
              <input type="number" value={minNoticeHours} min={0} step={1}
                onChange={(e) => setMinNoticeHours(e.target.value)}
                className="input-field w-full text-sm" />
              <p className="text-[10px] text-gray-400 mt-0.5">How many hours ahead a client must book. 0 = no minimum.</p>
            </div>
            <div>
              <label className="label-field text-[11px]">Max days in advance</label>
              <input type="number" value={maxAdvanceDays} min={0} step={1}
                onChange={(e) => setMaxAdvanceDays(e.target.value)}
                className="input-field w-full text-sm" />
              <p className="text-[10px] text-gray-400 mt-0.5">Furthest date a client can book. 0 = no limit.</p>
            </div>
            <div>
              <label className="label-field text-[11px]">Max bookings per day</label>
              <input type="number" value={maxBookingsPerDay} min={0} step={1}
                onChange={(e) => setMaxBookingsPerDay(e.target.value)}
                className="input-field w-full text-sm" />
              <p className="text-[10px] text-gray-400 mt-0.5">Cap new bookings per day. 0 = unlimited.</p>
            </div>
            <div>
              <label className="label-field text-[11px]">Max team hours per week</label>
              <input type="number" value={maxWeeklyHours} min={0} step={1}
                onChange={(e) => setMaxWeeklyHours(e.target.value)}
                className="input-field w-full text-sm" />
              <p className="text-[10px] text-gray-400 mt-0.5">Weekly capacity limit across all team. 0 = unlimited.</p>
            </div>
          </div>
        </div>

        {/* Cancellation & reschedule fees relocated to Policies & Discounts */}

        {/* Agent Photographer Selection */}
        <div className="pt-4 border-t border-gray-100">
          <h3 className="text-sm font-semibold text-[#0F172A] mb-1">Let clients pick their photographer?</h3>
          <p className="field-help mb-3">
            When on, clients can request a specific photographer or videographer while booking. Leave it off and your team decides who goes.
          </p>
          <label className="flex items-center gap-3 cursor-pointer">
            <button type="button" onClick={() => setAllowAgentPhotographerSel((v) => !v)}
              className={`w-10 h-5 rounded-full transition-colors relative flex-shrink-0 ${allowAgentPhotographerSel ? "bg-[#3486cf]" : "bg-gray-200"}`}>
              <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${allowAgentPhotographerSel ? "left-5" : "left-0.5"}`} />
            </button>
            <span className="text-sm text-[#0F172A]">
              {allowAgentPhotographerSel ? "Agents can select their photographer" : "Team assigns photographer (default)"}
            </span>
          </label>
        </div>

        <div className="pt-4 border-t border-gray-100">
          <button onClick={saveAvailability} disabled={savingAvail} className="btn-primary px-8 py-3">
            {savingAvail ? "Saving…" : "Save Availability Settings"}
          </button>
        </div>
      </div>
      )}

      {/* ─── Cancellation & Rescheduling (Policies) — persisted by the availability save handler ─── */}
      {show("policies") && (
      <div id="settings-cancellation" className="card scroll-mt-24">
        <h2 className="font-semibold text-[#0F172A] text-base mb-1">Cancellation &amp; Rescheduling</h2>
        <p className="field-help mb-3">
          Set a fee for clients who cancel or move a shoot at the last minute. This is just a note for you - you decide whether to actually charge it from the booking.
        </p>

        {/* Cancel fee */}
        <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 mb-3">
          <div className="flex items-center justify-between mb-3">
            <p className="text-sm font-medium text-[#0F172A]">Late Cancellation Fee</p>
            <button type="button" onClick={() => setCancelFeeEnabled((v) => !v)}
              className={`w-10 h-5 rounded-full transition-colors relative flex-shrink-0 ${cancelFeeEnabled ? "bg-[#3486cf]" : "bg-gray-200"}`}>
              <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${cancelFeeEnabled ? "left-5" : "left-0.5"}`} />
            </button>
          </div>
          {cancelFeeEnabled && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label-field text-[11px]">Fee (%)</label>
                <input type="number" value={cancelFeePercent} min={0} max={100} step={5}
                  onChange={(e) => setCancelFeePercent(e.target.value)}
                  className="input-field w-full text-sm" />
              </div>
              <div>
                <label className="label-field text-[11px]">Within (hours of shoot)</label>
                <input type="number" value={cancelFeeWindowHrs} min={1} step={1}
                  onChange={(e) => setCancelFeeWindowHrs(e.target.value)}
                  className="input-field w-full text-sm" />
              </div>
            </div>
          )}
          {cancelFeeEnabled && (
            <p className="text-[10px] text-gray-400 mt-2">
              e.g. {cancelFeePercent}% of booking total if cancelled within {cancelFeeWindowHrs} hours of the scheduled shoot.
            </p>
          )}
        </div>

        {/* Reschedule fee */}
        <div className="bg-gray-50 border border-gray-200 rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <p className="text-sm font-medium text-[#0F172A]">Late Reschedule Fee</p>
            <button type="button" onClick={() => setRescheduleFeeEnabled((v) => !v)}
              className={`w-10 h-5 rounded-full transition-colors relative flex-shrink-0 ${rescheduleFeeEnabled ? "bg-[#3486cf]" : "bg-gray-200"}`}>
              <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${rescheduleFeeEnabled ? "left-5" : "left-0.5"}`} />
            </button>
          </div>
          {rescheduleFeeEnabled && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label-field text-[11px]">Fee (%)</label>
                <input type="number" value={rescheduleFeePercent} min={0} max={100} step={5}
                  onChange={(e) => setRescheduleFeePercent(e.target.value)}
                  className="input-field w-full text-sm" />
              </div>
              <div>
                <label className="label-field text-[11px]">Within (hours of shoot)</label>
                <input type="number" value={rescheduleFeeWindowHrs} min={1} step={1}
                  onChange={(e) => setRescheduleFeeWindowHrs(e.target.value)}
                  className="input-field w-full text-sm" />
              </div>
            </div>
          )}
          {rescheduleFeeEnabled && (
            <p className="text-[10px] text-gray-400 mt-2">
              e.g. {rescheduleFeePercent}% of booking total if rescheduled within {rescheduleFeeWindowHrs} hours of the scheduled shoot.
            </p>
          )}
        </div>

        <div className="pt-4 border-t border-gray-100 mt-4">
          <button onClick={saveAvailability} disabled={savingAvail} className="btn-primary px-8 py-3">
            {savingAvail ? "Saving…" : "Save Policies"}
          </button>
        </div>
      </div>
      )}

      {/* ─── Service Areas (Travel Fees) ───────────────────────────────────── */}
      {show("travel") && (
      <div id="settings-service-areas" className="card mt-6 scroll-mt-24">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-[#0F172A] text-base">Service Areas & Zones</h2>
            <p className="text-sm text-gray-500 mt-0.5">Draw include/exclude zones on a map, assign photographers to regions.</p>
          </div>
          <a href="/dashboard/service-areas" className="btn-outline text-sm px-4 py-2">
            Manage Service Areas →
          </a>
        </div>
      </div>
      )}

      {/* ─── Travel Fees ─────────────────────────────────────────────────────── */}
      {show("travel") && (
      <div id="settings-travel" className="card mt-6 scroll-mt-24">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-semibold text-[#0F172A] text-base">Travel Fees</h2>
          <button
            type="button"
            onClick={() => setTravelEnabled((v) => !v)}
            className={`relative w-10 h-6 rounded-full flex-shrink-0 transition-colors ${travelEnabled ? "bg-[#3486cf]" : "bg-gray-200"}`}>
            <div className={`absolute top-1 w-4 h-4 bg-white rounded-full shadow transition-transform ${travelEnabled ? "translate-x-5" : "translate-x-1"}`} />
          </button>
        </div>
        <p className="text-sm text-gray-500 mb-3">
          Automatically add a travel fee to bookings based on drive distance from the photographer's home base.
          {!travelEnabled && <span className="text-gray-400"> (Currently disabled - clients won't be charged travel fees.)</span>}
        </p>
        <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 mb-5 text-xs text-blue-700 leading-relaxed">
          <strong>Home base ZIP:</strong> Currently using <code className="bg-blue-100 px-1 rounded">{form.fromZip || "not set"}</code> (from Business settings).{" "}
          {form.fromZip ? "" : <span className="text-blue-600">Set your ZIP in Business settings first.</span>}
          {" "}Each team member can also have their own home ZIP (set in Team → edit member) so photographers in different cities charge the right travel rate from their location.
        </div>

        {travelEnabled && (
          <div className="space-y-5">
            {/* Mode selection */}
            <div>
              <label className="label-field">Fee Type</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { value: "perMile", label: "Per Mile",        desc: "Rate × distance beyond free radius" },
                  { value: "flat",    label: "Flat Fee",         desc: "Same amount for all bookings" },
                  { value: "zones",   label: "By Service Area",  desc: "Different fee per geographic zone" },
                ].map((m) => (
                  <button key={m.value} type="button" onClick={() => setTravelMode(m.value)}
                    className={`p-2.5 border rounded-xl text-left transition-colors ${
                      travelMode === m.value ? "border-[#3486cf] bg-[#3486cf]/5" : "border-gray-200 hover:border-[#3486cf]/30"
                    }`}>
                    <p className={`text-xs font-semibold ${travelMode === m.value ? "text-[#3486cf]" : "text-[#0F172A]"}`}>{m.label}</p>
                    <p className="text-xs text-gray-400 mt-0.5">{m.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Flat fee config */}
            {travelMode === "flat" && (
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="label-field">Flat travel fee</label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                    <input type="number" min="0" step="1" value={travelFlatFee}
                      onChange={(e) => setTravelFlatFee(e.target.value)}
                      className="input-field w-full pl-6" />
                  </div>
                  <p className="text-xs text-gray-400 mt-1">Added to every booking</p>
                </div>
                <div>
                  <label className="label-field">Max service radius (miles)</label>
                  <input type="number" min="0" max="500" value={travelMaxRadius}
                    onChange={(e) => setTravelMaxRadius(e.target.value)} className="input-field w-full" />
                  <p className="text-xs text-gray-400 mt-1">0 = no limit</p>
                </div>
              </div>
            )}

            {/* Per-mile config */}
            {travelMode === "perMile" && (
              <>
                <div className="grid grid-cols-3 gap-4">
                  <div>
                    <label className="label-field">Free radius (miles)</label>
                    <input type="number" min="0" max="200" value={travelFreeRadius}
                      onChange={(e) => setTravelFreeRadius(e.target.value)} className="input-field w-full" />
                    <p className="text-xs text-gray-400 mt-1">No charge within this distance</p>
                  </div>
                  <div>
                    <label className="label-field">Rate per mile</label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                      <input type="number" min="0" step="0.25" value={travelRate}
                        onChange={(e) => setTravelRate(e.target.value)} className="input-field w-full pl-6" />
                    </div>
                    <p className="text-xs text-gray-400 mt-1">Per mile beyond free radius</p>
                  </div>
                  <div>
                    <label className="label-field">Max service radius (miles)</label>
                    <input type="number" min="0" max="500" value={travelMaxRadius}
                      onChange={(e) => setTravelMaxRadius(e.target.value)} className="input-field w-full" />
                    <p className="text-xs text-gray-400 mt-1">0 = no limit</p>
                  </div>
                </div>
                <div className="bg-gray-50 rounded-lg border border-gray-200 p-4 text-sm">
                  <p className="font-medium text-[#0F172A] mb-2">Example</p>
                  <div className="space-y-1 text-gray-500 text-xs">
                    <div className="flex justify-between">
                      <span>Within {travelFreeRadius} miles</span>
                      <span className="font-medium text-green-600">Free</span>
                    </div>
                    <div className="flex justify-between">
                      <span>{Number(travelFreeRadius) + 10} miles away</span>
                      <span className="font-medium">${(10 * Number(travelRate)).toFixed(0)} fee</span>
                    </div>
                    <div className="flex justify-between">
                      <span>{Number(travelFreeRadius) + 30} miles away</span>
                      <span className="font-medium">${(30 * Number(travelRate)).toFixed(0)} fee</span>
                    </div>
                    {Number(travelMaxRadius) > 0 && (
                      <div className="flex justify-between text-gray-400">
                        <span>Beyond {travelMaxRadius} miles</span>
                        <span className="font-medium">Outside service area</span>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* Zones config */}
            {travelMode === "zones" && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm">
                <p className="font-medium text-amber-800 mb-1">Zone-based pricing</p>
                <p className="text-amber-700 text-xs">Draw service zones in <a href="/dashboard/service-areas" className="underline">Service Areas</a> and assign a travel fee to each zone. Fees will be applied automatically based on the property address.</p>
              </div>
            )}

            {/* Per-photographer ZIP toggle - only relevant when calculating by distance (not flat fee or zones) */}
            {travelMode === "perMile" && <div className="border border-gray-200 rounded-lg p-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-[#0F172A]">Calculate from photographer's home ZIP</p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    When on, travel fees use each photographer's individual home ZIP instead of the business ZIP. Requires setting a home ZIP on each team member.
                  </p>
                </div>
                <button type="button" onClick={() => setUsePhotographerZip((v) => !v)}
                  className={`relative w-10 h-6 rounded-full flex-shrink-0 ml-4 transition-colors ${usePhotographerZip ? "bg-[#3486cf]" : "bg-gray-200"}`}>
                  <div className={`absolute top-1 w-4 h-4 bg-white rounded-full shadow transition-transform ${usePhotographerZip ? "translate-x-5" : "translate-x-1"}`} />
                </button>
              </div>
              {usePhotographerZip && (
                <p className="text-xs text-[#3486cf]/70 mt-2 bg-[#3486cf]/5 rounded px-3 py-2">
                  A photographer in LA shooting in LA, and one in San Diego shooting in San Diego, will each be charged travel from their own home ZIP - not yours. Set home ZIPs under Team → edit member.
                </p>
              )}
            </div>}
          </div>
        )}

        <div className="mt-5 pt-4 border-t border-gray-100">
          <button onClick={saveTravelFee} disabled={savingTravel} className="btn-primary px-8 py-3">
            {savingTravel ? "Saving…" : "Save Travel Fee Settings"}
          </button>
        </div>
      </div>
      )}

      {/* ─── Promo Codes (Policies) ──────────────────────────────────────────── */}
      {show("policies") && (
      <div id="settings-promos" className="card mt-6 scroll-mt-24">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="font-semibold text-[#0F172A] text-base">Promo Codes</h2>
            <p className="text-sm text-gray-500 mt-0.5">Create discount codes customers can apply at checkout.</p>
          </div>
          <button onClick={() => { setShowPromoForm((v) => { if (!v) loadPromoProducts(); return !v; }); setPromoError(""); }}
            className="btn-primary text-sm px-4 py-2">
            {showPromoForm ? "Cancel" : "+ New Code"}
          </button>
        </div>

        {showPromoForm && (
          <form onSubmit={createPromoCode} className="bg-gray-50 rounded-lg p-4 mb-4 space-y-3 border border-gray-200">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label-field">Code</label>
                <input type="text" value={promoForm.code}
                  onChange={(e) => setPromoForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                  className="input-field w-full font-mono" placeholder="SUMMER20" required />
              </div>
              <div>
                <label className="label-field">Description (optional)</label>
                <input type="text" value={promoForm.description}
                  onChange={(e) => setPromoForm((f) => ({ ...f, description: e.target.value }))}
                  className="input-field w-full" placeholder="Summer promo" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label-field">Discount Type</label>
                <select value={promoForm.type}
                  onChange={(e) => setPromoForm((f) => ({ ...f, type: e.target.value }))}
                  className="input-field w-full">
                  <option value="flat">Flat amount ($ off)</option>
                  <option value="percent">Percentage (% off)</option>
                </select>
              </div>
              <div>
                <label className="label-field">{promoForm.type === "flat" ? "Amount ($)" : "Percent (%)"}</label>
                <input type="number" value={promoForm.value}
                  onChange={(e) => setPromoForm((f) => ({ ...f, value: e.target.value }))}
                  className="input-field w-full" placeholder={promoForm.type === "flat" ? "50" : "20"}
                  min="0.01" max={promoForm.type === "percent" ? "100" : undefined} step="0.01" required />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="label-field">Expiry Date <span className="text-gray-400 font-normal">(optional)</span></label>
                <input type="date" value={promoForm.expiresAt}
                  onChange={(e) => setPromoForm((f) => ({ ...f, expiresAt: e.target.value }))}
                  className="input-field w-full text-sm" min={new Date().toISOString().split("T")[0]} />
              </div>
              <div>
                <label className="label-field">Min. Order <span className="text-gray-400 font-normal">($ optional)</span></label>
                <input type="number" value={promoForm.minOrder}
                  onChange={(e) => setPromoForm((f) => ({ ...f, minOrder: e.target.value }))}
                  className="input-field w-full text-sm" placeholder="0" min="0" step="1" />
              </div>
              <div>
                <label className="label-field">Max Uses <span className="text-gray-400 font-normal">(0 = unlimited)</span></label>
                <input type="number" value={promoForm.usageLimit}
                  onChange={(e) => setPromoForm((f) => ({ ...f, usageLimit: e.target.value }))}
                  className="input-field w-full text-sm" placeholder="0" min="0" step="1" />
              </div>
            </div>
            <label className="flex items-center gap-2.5 cursor-pointer select-none w-fit">
              <input type="checkbox"
                checked={!!promoForm.firstTimeOnly}
                onChange={(e) => setPromoForm((f) => ({ ...f, firstTimeOnly: e.target.checked, returningOnly: e.target.checked ? false : f.returningOnly }))}
                className="w-4 h-4 accent-[#3486cf]" />
              <span className="text-sm text-gray-700">
                First-time clients only
                <span className="text-xs text-gray-400 ml-1">(validates at checkout)</span>
              </span>
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer select-none w-fit">
              <input type="checkbox"
                checked={!!promoForm.returningOnly}
                onChange={(e) => setPromoForm((f) => ({ ...f, returningOnly: e.target.checked, firstTimeOnly: e.target.checked ? false : f.firstTimeOnly }))}
                className="w-4 h-4 accent-[#3486cf]" />
              <span className="text-sm text-gray-700">
                Existing clients only
                <span className="text-xs text-gray-400 ml-1">(requires a prior booking, checked at checkout)</span>
              </span>
            </label>
            {/* Restrict to a single product — e.g. "100% off" + a package makes
                that one package free while the rest of the order is full price. */}
            <div className="pt-1 border-t border-gray-200">
              <label className="label-field">Restrict to a product <span className="text-gray-400 font-normal">(optional)</span></label>
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={promoForm.productType}
                  onChange={(e) => setPromoForm((f) => ({ ...f, productType: e.target.value, productId: "", productName: "" }))}
                  className="input-field w-full text-sm">
                  <option value="">Whole order (no restriction)</option>
                  <option value="package">A package</option>
                  <option value="service">A service</option>
                  <option value="addon">An add-on</option>
                </select>
                {promoForm.productType && (
                  <select
                    value={promoForm.productId}
                    onChange={(e) => {
                      const list = promoProducts[`${promoForm.productType}s`] || [];
                      const sel  = list.find((p) => p.id === e.target.value);
                      setPromoForm((f) => ({ ...f, productId: e.target.value, productName: sel?.name || "" }));
                    }}
                    className="input-field w-full text-sm" required>
                    <option value="">{promoProductsLoaded ? "Choose a product…" : "Loading…"}</option>
                    {(promoProducts[`${promoForm.productType}s`] || []).map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                )}
              </div>
              {promoForm.productType && (
                <p className="text-xs text-gray-400 mt-1.5">
                  The discount applies only to this {promoForm.productType}, and only when it's in the order.
                  {promoForm.type === "percent" && Number(promoForm.value) === 100 && " At 100%, this product becomes free."}
                </p>
              )}
            </div>
            {promoError && <p className="text-xs text-red-500">{promoError}</p>}
            <button type="submit" disabled={savingPromo} className="btn-primary px-6 py-2 text-sm">
              {savingPromo ? "Creating…" : "Create Code"}
            </button>
          </form>
        )}

        {promoCodes.length === 0 ? (
          <p className="text-sm text-gray-400 py-4 text-center border border-dashed border-gray-200 rounded-lg">
            No promo codes yet. Create one above.
          </p>
        ) : (
          <div className="divide-y divide-gray-100 border border-gray-200 rounded-lg overflow-hidden">
            {promoCodes.map((p) => (
              <div key={p.id} className={`flex items-center justify-between px-4 py-3 gap-4 ${p.active ? "bg-white" : "bg-gray-50"}`}>
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`font-mono text-sm font-semibold px-2.5 py-1 rounded ${p.active ? "bg-[#3486cf]/8 text-[#3486cf]" : "bg-gray-200 text-gray-400 line-through"}`}>
                    {p.code}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm text-[#0F172A] font-medium flex items-center gap-1.5 flex-wrap">
                      {p.type === "flat" ? `$${p.value} off` : `${p.value}% off`}
                      {p.firstTimeOnly && (
                        <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded-full font-semibold">1st visit</span>
                      )}
                      {p.returningOnly && (
                        <span className="text-[10px] bg-amber-50 text-amber-700 border border-amber-200 px-1.5 py-0.5 rounded-full font-semibold">Existing clients</span>
                      )}
                      {p.productId && (
                        <span className="text-[10px] bg-violet-50 text-violet-700 border border-violet-200 px-1.5 py-0.5 rounded-full font-semibold">
                          {p.productName ? `${p.productName} only` : `${p.productType} only`}
                        </span>
                      )}
                    </p>
                    {p.description && <p className="text-xs text-gray-400 truncate">{p.description}</p>}
                  </div>
                </div>
                <div className="flex items-center gap-3 flex-shrink-0">
                  <span className="text-xs text-gray-400 hidden sm:block">{p.usageCount || 0} uses</span>
                  <button onClick={() => togglePromoCode(p)} title={p.active ? "Disable" : "Enable"}
                    className={`relative w-8 h-4 rounded-full transition-colors ${p.active ? "bg-[#3486cf]" : "bg-gray-200"}`}>
                    <div className={`absolute top-0.5 w-3 h-3 bg-white rounded-full shadow transition-transform ${p.active ? "translate-x-4" : "translate-x-0.5"}`} />
                  </button>
                  <button onClick={() => deletePromoCode(p)} className="text-gray-300 hover:text-red-400 transition-colors">
                    <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      )}

      {/* ─── Legal Terms (Policies) ──────────────────────────────────────── */}
      {show("policies") && (<>
      {/* ─── Service Agreement ───────────────────────────────────────────────── */}
      <div id="settings-agreement" className="card mt-6 scroll-mt-24">
        <div className="flex items-start justify-between mb-1">
          <div>
            <h2 className="font-semibold text-[#0F172A] text-base">Service Agreement</h2>
            <p className="text-sm text-gray-500 mt-0.5">
              Require clients to read and electronically sign a service agreement before completing a booking.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setServiceAgreementEnabled((v) => !v)}
            className={`relative w-10 h-6 rounded-full flex-shrink-0 transition-colors ml-4 ${serviceAgreementEnabled ? "bg-[#3486cf]" : "bg-gray-200"}`}>
            <div className={`absolute top-1 w-4 h-4 bg-white rounded-full shadow transition-transform ${serviceAgreementEnabled ? "translate-x-5" : "translate-x-1"}`} />
          </button>
        </div>

        {!serviceAgreementEnabled && (
          <p className="text-xs text-gray-400 mb-4">Toggle on to require clients to sign a contract during checkout.</p>
        )}

        {serviceAgreementEnabled && (
          <div className="mt-4 space-y-3">
            <div className="flex items-start gap-2 text-xs bg-blue-50 border border-blue-100 text-blue-800 px-3 py-2.5 rounded">
              <span>ℹ️</span>
              <span>
                When enabled, clients must read the agreement, type their full legal name, and click "I agree and electronically sign" to complete booking.
                The signed agreement text, client name, timestamp, and IP address are recorded on the booking. Your counter-signature is applied automatically.
                Electronic consent collected this way is generally enforceable - have your attorney review the agreement text to ensure it covers your jurisdiction's requirements.
              </span>
            </div>
            <label className="label-field">Agreement Text</label>
            <textarea
              value={serviceAgreementText}
              onChange={(e) => setServiceAgreementText(e.target.value)}
              rows={16}
              placeholder={`REAL ESTATE MEDIA SERVICES AGREEMENT\n\nThis agreement is entered into between [Your Business Name] ("Photographer") and the client ("Client") as identified at the time of booking.\n\n1. SCOPE OF SERVICES\n...\n\n2. PAYMENT TERMS\n...\n\nBy clicking "I agree" below, Client acknowledges they have read and agree to the terms of this agreement.`}
              className="input-field w-full text-sm font-mono leading-relaxed resize-y"
            />
            <p className="text-xs text-gray-400">
              Clients will see this text in full, must scroll through it, and type their name to confirm before payment is processed.
            </p>
          </div>
        )}

        <div className="mt-4 flex items-center gap-4">
          <button onClick={saveAgreement} disabled={savingAgreement} className="btn-primary px-8 py-3">
            {savingAgreement ? "Saving…" : "Save Agreement Settings"}
          </button>
        </div>
      </div>

      {/* ─── Terms of Service ─────────────────────────────────────────────────── */}
      <div id="settings-terms" className="card mt-6 scroll-mt-24">
        <h2 className="font-semibold text-[#0F172A] text-base mb-1">Terms of Service</h2>
        <div className="flex items-center justify-between mb-4">
          <p className="text-sm text-gray-500">
            Clients must agree to these terms before completing a booking. Leave blank to disable the checkbox.
            Shown at <code className="text-xs bg-gray-100 px-1 py-0.5 rounded">/{tenant?.slug}/terms</code>.
          </p>
        </div>
        {!termsText && (
          <div className="mb-3 space-y-2">
            <div className="flex items-start gap-2 text-xs bg-amber-50 border border-amber-200 text-amber-800 px-3 py-2 rounded">
              <span className="text-base leading-none mt-0.5">⚠️</span>
              <span>The default template is a <strong>placeholder only</strong> - not a legal document. Have an attorney review before use. You are responsible for your own terms.</span>
            </div>
            <button type="button" onClick={() => setTermsText(DEFAULT_TERMS)}
              className="text-xs text-[#3486cf] border border-[#3486cf]/20 px-3 py-1.5 rounded hover:bg-[#3486cf]/5 transition-colors">
              Load default template (review before publishing)
            </button>
          </div>
        )}
        <textarea
          value={termsText}
          onChange={(e) => setTermsText(e.target.value)}
          rows={18}
          placeholder="Paste your Terms of Service here…"
          className="input-field w-full text-sm font-mono leading-relaxed resize-y"
        />
        <div className="mt-4 flex items-center gap-4 flex-wrap">
          <button onClick={saveTerms} disabled={savingTerms} className="btn-primary px-8 py-3">
            {savingTerms ? "Saving…" : "Save Terms"}
          </button>
          {termsText && (
            <button type="button" onClick={() => setTermsText("")}
              className="text-xs text-gray-400 hover:text-red-500 transition-colors">
              Clear
            </button>
          )}
          {tenant?.slug && (
            <a href={`/${tenant.slug}/terms`} target="_blank" rel="noopener noreferrer"
              className="text-sm text-[#3486cf] underline underline-offset-2 hover:opacity-70">
              Preview public terms page →
            </a>
          )}
        </div>
      </div>
      {/* ─── Privacy Policy ──────────────────────────────────────────────────── */}
      <div className="card mt-6">
        <h2 className="font-semibold text-[#0F172A] text-base mb-1">Privacy Policy</h2>
        <p className="text-sm text-gray-500 mb-4">
          Shown at <code className="text-xs bg-gray-100 px-1 py-0.5 rounded">/{tenant?.slug}/privacy</code>.
          Linked from the checkout terms checkbox. Leave blank to disable.
        </p>
        {!privacyText && (
          <div className="mb-3">
            <button type="button" onClick={() => setPrivacyText(DEFAULT_PRIVACY)}
              className="text-xs text-[#3486cf] border border-[#3486cf]/20 px-3 py-1.5 rounded hover:bg-[#3486cf]/5 transition-colors">
              Use default template
            </button>
          </div>
        )}
        <textarea
          value={privacyText}
          onChange={(e) => setPrivacyText(e.target.value)}
          rows={14}
          placeholder="Paste your Privacy Policy here…"
          className="input-field w-full text-sm font-mono leading-relaxed resize-y"
        />
        <div className="mt-4 flex items-center gap-4 flex-wrap">
          <button onClick={savePrivacy} disabled={savingPrivacy} className="btn-primary px-8 py-3">
            {savingPrivacy ? "Saving…" : "Save Privacy Policy"}
          </button>
          {privacyText && (
            <button type="button" onClick={() => setPrivacyText("")}
              className="text-xs text-gray-400 hover:text-red-500 transition-colors">
              Clear
            </button>
          )}
          {tenant?.slug && (
            <a href={`/${tenant.slug}/privacy`} target="_blank" rel="noopener noreferrer"
              className="text-sm text-[#3486cf] underline underline-offset-2 hover:opacity-70">
              Preview public privacy page →
            </a>
          )}
        </div>
      </div>
      </>)}

        </div>
        )}
      </div>

      {/* ─── TEAM ────────────────────────────────────────────────────────────── */}
      <div className="set-cat-wrap">
        {show("teamrates") && (
        <div className="pt-2 pb-4">
      {/* ─── Job Cost Rates ──────────────────────────────────────────────────── */}
      <div id="settings-cost-rates" className="card mt-6 scroll-mt-24">
        <h2 className="font-semibold text-[#0F172A] text-base mb-1">What a shoot costs you</h2>
        <p className="text-sm text-gray-500 mb-6">
          Rough numbers so we can show your profit on each job. These fill in automatically on every booking - you can always change them there.
        </p>
        <div className="grid grid-cols-2 gap-4 max-w-lg">
          <div>
            <label className="label-field">Photographer pay</label>
            <p className="field-help">Per hour of shooting.</p>
            <input type="number" min="0" step="1" value={costRates.shooterHourly}
              onChange={(e) => setCostRates((r) => ({ ...r, shooterHourly: Number(e.target.value) || 0 }))}
              className="input-field w-full" placeholder="e.g. 75 / hour" />
          </div>
          <div>
            <label className="label-field">Editor pay</label>
            <p className="field-help">Per finished photo.</p>
            <input type="number" min="0" step="0.25" value={costRates.editorPerPhoto}
              onChange={(e) => setCostRates((r) => ({ ...r, editorPerPhoto: Number(e.target.value) || 0 }))}
              className="input-field w-full" placeholder="e.g. 2.00 / photo" />
          </div>
          <div>
            <label className="label-field">Travel cost</label>
            <p className="field-help">Per mile driven to a shoot.</p>
            <input type="number" min="0" step="0.01" value={costRates.travelPerMile}
              onChange={(e) => setCostRates((r) => ({ ...r, travelPerMile: Number(e.target.value) || 0 }))}
              className="input-field w-full" placeholder="e.g. 0.65 / mile" />
          </div>
          <div>
            <label className="label-field">Anything else</label>
            <p className="field-help">A flat cost added to every job.</p>
            <input type="number" min="0" step="1" value={costRates.otherFlat}
              onChange={(e) => setCostRates((r) => ({ ...r, otherFlat: Number(e.target.value) || 0 }))}
              className="input-field w-full" placeholder="e.g. 0" />
          </div>
        </div>
        <p className="text-xs text-gray-400 mt-3">
          Shooter fee = rate × shoot hours. Editor fee = rate × photo count. Travel = rate × miles (from your ZIP to property).
        </p>
        <div className="pt-4 border-t border-gray-100 mt-4">
          <button onClick={saveCostRates} disabled={savingCosts} className="btn-primary px-8 py-3">
            {savingCosts ? "Saving…" : "Save Cost Rates"}
          </button>
        </div>
      </div>

      {/* ─── Staff Access ────────────────────────────────────────────────────── */}
      <StaffAccessSection tenant={tenant} />

        </div>
        )}
      </div>

      {/* ─── NOTIFICATIONS ───────────────────────────────────────────────────── */}
      <div className="set-cat-wrap">
        {(show("notifications") || show("clientportal")) && (
        <div className="pt-2 pb-4">

      {show("notifications") && (<>
      {/* ─── Email Templates ─────────────────────────────────────────────────── */}
      <div id="settings-email" className="card mt-6 scroll-mt-24">
        <h2 className="font-semibold text-[#0F172A] text-base mb-1">What your emails say</h2>
        <p className="text-sm text-gray-500 mb-4">
          These already read well out of the box - only change them if you want your own wording. Tap an <span className="font-medium text-[#3486cf]">insert field</span> button to drop in things like the client&apos;s name or the address automatically.
        </p>

        {/* Email type tabs */}
        <div className="flex gap-1 mb-6 border-b border-gray-100 overflow-x-auto">
          {[
            { id: "gallery",   label: "Gallery Delivery",  hint: "Sent when you deliver photos" },
            { id: "received",  label: "Booking Received",  hint: "Sent at booking submission" },
            { id: "approved",  label: "Shoot Confirmed",   hint: "Sent when shoot is scheduled" },
            { id: "reminder",  label: "Payment Reminder",  hint: "Sent for unpaid balances" },
          ].map((t) => (
            <button key={t.id} onClick={() => setEmailTab(t.id)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
                emailTab === t.id
                  ? "border-[#3486cf] text-[#3486cf]"
                  : "border-transparent text-gray-400 hover:text-gray-600"
              }`}>
              {t.label}
            </button>
          ))}
        </div>

        {/* Insert field chips - shared for all tabs */}
        {(() => {
          const TAB_VARS = {
            gallery:  [["Client Name","{{clientName}}"],["Property Address","{{address}}"],["Gallery Link","{{websiteUrl}}"],["3D Tour (conditional)","[[and your 3D tour is ready: {{tourUrl}}]]"]],
            received: [["Client Name","{{clientName}}"],["Property Address","{{address}}"],["Preferred Date","{{preferredDate}}"],["Services","{{services}}"]],
            approved: [["Client Name","{{clientName}}"],["Property Address","{{address}}"],["Shoot Date","{{date}}"],["Shoot Time","{{shootTime}}"]],
            reminder: [["Client Name","{{clientName}}"],["Property Address","{{address}}"],["Balance Owed","{{balance}}"],["Pay Link","{{paymentUrl}}"]],
          };
          const vars = TAB_VARS[emailTab] || [];

          function insertInto(setter, value) {
            const el = document.activeElement;
            if (el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT")) {
              const start = el.selectionStart ?? el.value.length;
              const end   = el.selectionEnd   ?? el.value.length;
              const next  = el.value.slice(0, start) + value + el.value.slice(end);
              setter(next);
              requestAnimationFrame(() => {
                el.focus();
                el.setSelectionRange(start + value.length, start + value.length);
              });
            } else {
              setter((v) => v + value);
            }
          }

          const subjectSetter = emailTab === "gallery" ? setEmailTplSubject
            : emailTab === "received" ? setBookingReceivedSubject
            : emailTab === "approved" ? setBookingApprovedSubject
            : setPaymentReminderSubject;
          const bodySetter = emailTab === "gallery" ? setEmailTplBody
            : emailTab === "received" ? setBookingReceivedBody
            : emailTab === "approved" ? setBookingApprovedBody
            : setPaymentReminderBody;

          return (
            <div className="mb-4 p-3 bg-gray-50 border border-gray-200 rounded-lg">
              <p className="text-xs text-gray-500 font-medium mb-2">Insert field - click while cursor is in the field:</p>
              <div className="flex flex-wrap gap-1.5">
                {vars.map(([label, token]) => (
                  <button key={token} type="button"
                    onMouseDown={(e) => { e.preventDefault(); insertInto(document.activeElement?.closest("[data-emailbody]") ? bodySetter : subjectSetter, token); }}
                    className={`text-xs border px-2.5 py-1 rounded-full font-medium transition-colors ${
                      token.startsWith("[[")
                        ? "bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100"
                        : "bg-white border-[#3486cf]/20 text-[#3486cf] hover:bg-[#3486cf]/5"
                    }`}>
                    + {label}
                  </button>
                ))}
              </div>
              {emailTab === "gallery" && (
                <p className="text-[11px] text-gray-400 mt-2">
                  <span className="font-semibold text-amber-600">Conditional fields</span> like &quot;3D Tour&quot; are automatically hidden in the email if that data isn&apos;t available for the listing.
                </p>
              )}
            </div>
          );
        })()}

        {emailTab === "gallery" && (
          <div className="space-y-4">
            <p className="text-xs text-gray-400">Sent when you deliver a gallery. Can be customized per delivery from the gallery editor.</p>
            <div>
              <label className="label-field">Subject Line</label>
              <input type="text" value={emailTplSubject} onChange={(e) => setEmailTplSubject(e.target.value)} onFocus={(e) => { if (!emailTplSubject) setEmailTplSubject(e.target.placeholder); }}
                className="input-field w-full" placeholder="Your listing media is ready - {{address}}" />
            </div>
            <div>
              <label className="label-field">Message Body</label>
              <textarea data-emailbody="1" value={emailTplBody} onChange={(e) => setEmailTplBody(e.target.value)} onFocus={(e) => { if (!emailTplBody) setEmailTplBody(e.target.placeholder); }} rows={8}
                placeholder={"Hi {{clientName}},\n\nYour media for {{address}} is ready to view and download.\n\nLet me know if you need any adjustments.\n\nBest,\n" + (tenant?.businessName || "Your Photographer")}
                className="input-field w-full text-sm leading-relaxed resize-y" />
              <p className="text-xs text-gray-400 mt-1">Appears above the gallery button in the email.</p>
            </div>
          </div>
        )}

        {emailTab === "received" && (
          <div className="space-y-4">
            <p className="text-xs text-gray-400">Sent automatically when a client submits a booking and pays their deposit.</p>
            <div>
              <label className="label-field">Subject Line</label>
              <input type="text" value={bookingReceivedSubject} onChange={(e) => setBookingReceivedSubject(e.target.value)} onFocus={(e) => { if (!bookingReceivedSubject) setBookingReceivedSubject(e.target.placeholder); }}
                className="input-field w-full" placeholder="Booking received - {{address}}" />
            </div>
            <div>
              <label className="label-field">Message Body</label>
              <textarea data-emailbody="1" value={bookingReceivedBody} onChange={(e) => setBookingReceivedBody(e.target.value)} onFocus={(e) => { if (!bookingReceivedBody) setBookingReceivedBody(e.target.placeholder); }} rows={8}
                placeholder={"Hi {{clientName}},\n\nThanks for booking with us! Your shoot request for {{address}} is under review. We'll confirm within 24 hours.\n\nLooking forward to it,\n" + (tenant?.businessName || "Your Photographer")}
                className="input-field w-full text-sm leading-relaxed resize-y" />
              <p className="text-xs text-gray-400 mt-1">Appears above the booking details in the email.</p>
            </div>
          </div>
        )}

        {emailTab === "approved" && (
          <div className="space-y-4">
            <p className="text-xs text-gray-400">Sent when you approve a booking and assign a shoot date.</p>
            <div>
              <label className="label-field">Subject Line</label>
              <input type="text" value={bookingApprovedSubject} onChange={(e) => setBookingApprovedSubject(e.target.value)} onFocus={(e) => { if (!bookingApprovedSubject) setBookingApprovedSubject(e.target.placeholder); }}
                className="input-field w-full" placeholder="Shoot confirmed - {{address}}" />
            </div>
            <div>
              <label className="label-field">Message Body</label>
              <textarea data-emailbody="1" value={bookingApprovedBody} onChange={(e) => setBookingApprovedBody(e.target.value)} onFocus={(e) => { if (!bookingApprovedBody) setBookingApprovedBody(e.target.placeholder); }} rows={8}
                placeholder={"Hi {{clientName}},\n\nGreat news - your shoot at {{address}} is confirmed for {{date}}. We'll be in touch with any details beforehand.\n\nSee you then,\n" + (tenant?.businessName || "Your Photographer")}
                className="input-field w-full text-sm leading-relaxed resize-y" />
            </div>
          </div>
        )}

        {emailTab === "reminder" && (
          <div className="space-y-4">
            <p className="text-xs text-gray-400">Sent manually from the Orders tab when a client has an outstanding balance after gallery delivery.</p>
            <div>
              <label className="label-field">Subject Line</label>
              <input type="text" value={paymentReminderSubject} onChange={(e) => setPaymentReminderSubject(e.target.value)} onFocus={(e) => { if (!paymentReminderSubject) setPaymentReminderSubject(e.target.placeholder); }}
                className="input-field w-full" placeholder="Friendly reminder - balance due for {{address}}" />
            </div>
            <div>
              <label className="label-field">Message Body</label>
              <textarea data-emailbody="1" value={paymentReminderBody} onChange={(e) => setPaymentReminderBody(e.target.value)} onFocus={(e) => { if (!paymentReminderBody) setPaymentReminderBody(e.target.placeholder); }} rows={8}
                placeholder={"Hi {{clientName}},\n\nJust a quick reminder that your remaining balance of ${{balance}} is due for {{address}}. You can pay directly from your gallery - it only takes a minute.\n\nThanks!\n" + (tenant?.businessName || "Your Photographer")}
                className="input-field w-full text-sm leading-relaxed resize-y" />
              <p className="text-xs text-gray-400 mt-1">Appears above the Pay &amp; Download button in the email.</p>
            </div>
          </div>
        )}

        <div className="mt-6 flex justify-end">
          <button onClick={saveEmailTemplate} disabled={savingTemplate} className="btn-primary px-8 py-3">
            {savingTemplate ? "Saving…" : "Save Email Templates"}
          </button>
        </div>
      </div>

      {/* ─── SMS Templates ───────────────────────────────────────────────────── */}
      <div id="settings-sms" className="card mt-6 scroll-mt-24">
        <h2 className="font-semibold text-[#0F172A] text-base mb-1">What your texts say</h2>
        <p className="text-sm text-gray-500 mb-4">
          The text messages clients and photographers get. Leave a box blank to use our default. Tap <span className="font-medium text-[#3486cf]">insert field</span> to drop in details like the name or time automatically.
        </p>

        {/* SMS type tabs */}
        <div className="flex gap-1 mb-6 border-b border-gray-100 overflow-x-auto">
          {[
            { id: "bookingConfirmedClient",    label: "Booking → Client",   hint: "Sent to client on booking confirmation" },
            { id: "bookingConfirmedPhotog",    label: "Booking → Photog",   hint: "Sent to photographer on new assignment" },
            { id: "mediaDeliveredClient",      label: "Media → Client",     hint: "Sent to client when gallery is delivered" },
            { id: "mediaDeliveredPhotog",      label: "Media → Photog",     hint: "Sent to photographer when gallery delivered" },
            { id: "shootReminderClient",       label: "Reminder → Client",  hint: "Day-before shoot reminder to client" },
            { id: "shootReminderPhotog",       label: "Reminder → Photog",  hint: "Day-before shoot reminder to photographer" },
          ].map((t) => (
            <button key={t.id} onClick={() => setSmsTab(t.id)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
                smsTab === t.id
                  ? "border-[#3486cf] text-[#3486cf]"
                  : "border-transparent text-gray-400 hover:text-gray-600"
              }`}>
              {t.label}
            </button>
          ))}
        </div>

        {/* Variable chips */}
        {(() => {
          const SMS_TAB_VARS = {
            bookingConfirmedClient:  [["Business Name","{{bizName}}"],["Property Address","{{address}}"],["Client Name","{{clientName}}"],["Shoot Info (auto)","{{shootInfo}}"]],
            bookingConfirmedPhotog:  [["Business Name","{{bizName}}"],["Property Address","{{address}}"],["Client Name","{{clientName}}"],["Shoot Info (auto)","{{shootInfo}}"]],
            mediaDeliveredClient:    [["Business Name","{{bizName}}"],["Property Address","{{address}}"],["Gallery Link (auto)","{{galleryLink}}"]],
            mediaDeliveredPhotog:    [["Business Name","{{bizName}}"],["Property Address","{{address}}"],["Client Name","{{clientName}}"]],
            shootReminderClient:     [["Business Name","{{bizName}}"],["Property Address","{{address}}"],["Shoot Time (auto)","{{timeStr}}"]],
            shootReminderPhotog:     [["Business Name","{{bizName}}"],["Property Address","{{address}}"],["Client Name","{{clientName}}"],["Client Phone","{{clientPhone}}"],["Shoot Time (auto)","{{timeStr}}"]],
          };
          const smsSetter = {
            bookingConfirmedClient: setSmsBookingConfirmedClient,
            bookingConfirmedPhotog: setSmsBookingConfirmedPhotog,
            mediaDeliveredClient:   setSmsMediaDeliveredClient,
            mediaDeliveredPhotog:   setSmsMediaDeliveredPhotog,
            shootReminderClient:    setSmsShootReminderClient,
            shootReminderPhotog:    setSmsShootReminderPhotog,
          };
          const vars = SMS_TAB_VARS[smsTab] || [];
          const setter = smsSetter[smsTab];

          function insertSms(value) {
            const el = document.activeElement;
            if (el && el.tagName === "TEXTAREA") {
              const start = el.selectionStart ?? el.value.length;
              const end   = el.selectionEnd   ?? el.value.length;
              const next  = el.value.slice(0, start) + value + el.value.slice(end);
              setter(next);
              requestAnimationFrame(() => {
                el.focus();
                el.setSelectionRange(start + value.length, start + value.length);
              });
            } else {
              setter((v) => v + value);
            }
          }

          return (
            <div className="mb-4 p-3 bg-gray-50 border border-gray-200 rounded-lg">
              <p className="text-xs text-gray-500 font-medium mb-2">Insert field - click while cursor is in the message box:</p>
              <div className="flex flex-wrap gap-1.5">
                {vars.map(([label, token]) => (
                  <button key={token} type="button"
                    onMouseDown={(e) => { e.preventDefault(); insertSms(token); }}
                    className="text-xs border px-2.5 py-1 rounded-full font-medium transition-colors bg-white border-[#3486cf]/20 text-[#3486cf] hover:bg-[#3486cf]/5">
                    + {label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-gray-400 mt-2">
                <span className="font-semibold text-gray-500">(auto)</span> fields are omitted automatically when data isn&apos;t available for that booking.
              </p>
            </div>
          );
        })()}

        {/* SMS message textarea per tab */}
        {[
          { id: "bookingConfirmedClient", val: smsBookingConfirmedClient, set: setSmsBookingConfirmedClient,
            desc: "Sent to the client when their booking is confirmed.",
            placeholder: "{{bizName}}: Your booking for {{address}} is confirmed!{{shootInfo}} Reply STOP to unsubscribe." },
          { id: "bookingConfirmedPhotog", val: smsBookingConfirmedPhotog, set: setSmsBookingConfirmedPhotog,
            desc: "Sent to the photographer when a new shoot is assigned.",
            placeholder: "{{bizName}}: New shoot assigned - {{address}}. Client: {{clientName}}.{{shootInfo}} Log in to view details." },
          { id: "mediaDeliveredClient",   val: smsMediaDeliveredClient,   set: setSmsMediaDeliveredClient,
            desc: "Sent to the client when their gallery is delivered.",
            placeholder: "{{bizName}}: Your photos for {{address}} are ready!{{galleryLink}} Reply STOP to unsubscribe." },
          { id: "mediaDeliveredPhotog",   val: smsMediaDeliveredPhotog,   set: setSmsMediaDeliveredPhotog,
            desc: "Sent to the photographer when gallery is delivered to the client.",
            placeholder: "{{bizName}}: Media delivered to {{clientName}} for {{address}}." },
          { id: "shootReminderClient",    val: smsShootReminderClient,    set: setSmsShootReminderClient,
            desc: "Sent the day before the shoot to the client.",
            placeholder: "{{bizName}} reminder: Your photo shoot for {{address}} is tomorrow{{timeStr}}. Reply STOP to unsubscribe." },
          { id: "shootReminderPhotog",    val: smsShootReminderPhotog,    set: setSmsShootReminderPhotog,
            desc: "Sent the day before the shoot to the photographer.",
            placeholder: "{{bizName}} reminder: Shoot tomorrow{{timeStr}} - {{address}}. Client: {{clientName}} ({{clientPhone}})." },
        ].map((tab) => smsTab === tab.id && (
          <div key={tab.id} className="space-y-3">
            <p className="text-xs text-gray-400">{tab.desc}</p>
            <div>
              <label className="label-field">Message</label>
              <textarea
                value={tab.val}
                onChange={(e) => tab.set(e.target.value)}
                onFocus={(e) => { if (!tab.val) tab.set(e.target.placeholder); }}
                rows={4}
                placeholder={tab.placeholder}
                className="input-field w-full text-sm leading-relaxed resize-y font-mono"
              />
              <p className="text-xs text-gray-400 mt-1">
                Leave blank to use the default message shown as placeholder text above.
              </p>
            </div>
          </div>
        ))}

        <div className="mt-6 flex justify-end">
          <button onClick={saveSmsTemplates} disabled={savingSmsTemplate} className="btn-primary px-8 py-3">
            {savingSmsTemplate ? "Saving…" : "Save SMS Templates"}
          </button>
        </div>
      </div>

      {/* Notification channel toggles */}
      <div id="settings-notifications" className="card mt-6 scroll-mt-24">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-semibold text-[#0F172A] text-base">Who gets what, and how</h2>
          <button onClick={saveNotifPrefs} disabled={savingNotifs} className="btn-primary px-5 py-2 text-sm">
            {savingNotifs ? "Saving…" : "Save"}
          </button>
        </div>
        <p className="text-sm text-gray-500 mb-5">Toggle email and SMS delivery for each notification type. SMS requires Studio plan or above.</p>

        {!SMS_PLANS_LIST.includes(getEffectivePlan(tenant)) && (
          <div className="mb-4 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 text-xs text-amber-700">
            SMS notifications require the <strong>Studio plan or above</strong>. Upgrade to enable SMS delivery.
          </div>
        )}

        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Client notifications</p>
        {CUSTOMER_NOTIFICATIONS.map((notif) => (
          <NotifToggleRow key={notif.id} notif={notif}
            pref={notifPrefs[notif.id] || { channels: { email: true, sms: true } }}
            plan={getEffectivePlan(tenant)}
            onToggle={(ch) => toggleNotifChannel(notif.id, ch)} />
        ))}

        <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mt-5 mb-1">Team notifications</p>
        {TEAM_NOTIFICATIONS.map((notif) => (
          <NotifToggleRow key={notif.id} notif={notif}
            pref={notifPrefs[notif.id] || { channels: { email: true, sms: true } }}
            plan={getEffectivePlan(tenant)}
            onToggle={(ch) => toggleNotifChannel(notif.id, ch)} />
        ))}
      </div>
      </>)}

      {show("clientportal") && (
      <>
      {/* ─── Gallery Settings ────────────────────────────────────────────────── */}
      <div className="card mt-6 scroll-mt-24">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-semibold text-[#0F172A] text-base">How clients get their photos</h2>
          <button onClick={saveGalleryPrefs} disabled={savingGalleryPrefs} className="btn-primary px-5 py-2 text-sm">
            {savingGalleryPrefs ? "Saving…" : "Save"}
          </button>
        </div>
        <p className="text-sm text-gray-500 mb-5">Control how client gallery views and downloads are tracked.</p>

        <div className="flex items-start justify-between gap-4 py-3 border-b border-gray-100 last:border-0">
          <div>
            <p className="text-sm font-medium text-[#0F172A]">Enable Viewer Tracking</p>
            <p className="text-xs text-gray-400 mt-0.5">
              When on, every gallery view logs the viewer&apos;s name, email, IP address, and device. Downloads are also recorded.
              Disable if your clients require stricter privacy.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setViewerTracking((v) => !v)}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 mt-0.5 ${viewerTracking ? "bg-[#3486cf]" : "bg-gray-300"}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${viewerTracking ? "translate-x-4" : "translate-x-0.5"}`} />
          </button>
        </div>

        <div className="flex items-start justify-between gap-4 py-3 border-b border-gray-100 last:border-0">
          <div>
            <p className="text-sm font-medium text-[#0F172A]">Auto-rename photos on download</p>
            <p className="text-xs text-gray-400 mt-0.5">
              When on, files in the downloaded package are renamed sequentially by folder
              (e.g. <span className="font-medium">Print Ready Photo 1</span>, <span className="font-medium">Print Ready Photo 2</span>…)
              instead of keeping their original upload filenames. Floor plans are renamed the same way.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAutoRenameDownloads((v) => !v)}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 mt-0.5 ${autoRenameDownloads ? "bg-[#3486cf]" : "bg-gray-300"}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${autoRenameDownloads ? "translate-x-4" : "translate-x-0.5"}`} />
          </button>
        </div>
      </div>
      </>
      )}

        </div>
        )}
      </div>

      {/* ─── INTEGRATIONS ────────────────────────────────────────────────────── */}
      <div className="set-cat-wrap">
        {show("integrations") && (
        <div className="pt-2 pb-4">
      {/* Google Calendar */}
      <details id="settings-google-calendar" className="card mt-6 scroll-mt-24 group">
        <summary className="flex items-center justify-between gap-3 cursor-pointer list-none">
          <div className="flex items-center gap-2">
            <img src="https://www.google.com/s2/favicons?domain=calendar.google.com&sz=64" alt="" className="w-5 h-5 rounded" />
            <h2 className="font-semibold text-[#0F172A] text-base">Google Calendar</h2>
            {gcal?.connected && (
              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 flex-shrink-0">Connected</span>
            )}
          </div>
          <svg className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-90 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
        </summary>
        <p className="text-sm text-gray-500 mb-4 mt-3">
          Connect your Google Calendar so your existing busy times block out availability and shoots can sync to your calendar. We only read free/busy times - never event details.
        </p>

        {gcal?.configured === false ? (
          <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Google Calendar is not configured on the server yet. Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_OAUTH_REDIRECT_URI.
          </p>
        ) : gcal?.connected ? (
          <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl gap-3 flex-wrap">
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Connected{gcal.email ? ` as ${gcal.email}` : ""}</p>
              <p className="text-xs text-gray-400">{gcal.lastSynced ? `Last synced ${new Date(gcal.lastSynced).toLocaleString()}` : "Your busy times now block availability."}</p>
            </div>
            <button type="button" onClick={disconnectGcal} disabled={gcalBusy}
              className="text-sm font-semibold text-red-600 border border-red-200 px-4 py-2 rounded-xl hover:bg-red-50 transition-colors disabled:opacity-50">
              {gcalBusy ? "…" : "Disconnect"}
            </button>
          </div>
        ) : (
          <button type="button" onClick={connectGcal} disabled={gcalBusy}
            className="inline-flex items-center gap-2 text-sm font-semibold text-white px-5 py-2.5 rounded-xl transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{ background: "#4285F4" }}>
            {gcalBusy ? "Connecting…" : "Connect Google Calendar"}
          </button>
        )}
      </details>

      {/* Aryeo Import */}
      <div className="mt-6"><AryeoImport /></div>

      {/* Dropbox */}
      <details id="settings-dropbox" className="card mt-6 scroll-mt-24 group">
        <summary className="flex items-center justify-between gap-3 cursor-pointer list-none">
          <div className="flex items-center gap-2">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="#0061FF"><path d="M6 2L0 5.44l6.4 3.36L12 5.44 6 2zm12 0l-6 3.44 5.6 3.36L24 5.44 18 2zM0 12.16l6.4 3.36L12 12.16 6 8.8 0 12.16zm18-3.36l-6 3.36 5.6 3.36L24 12.16 18 8.8zM6.4 18.56L12 22l5.6-3.44L12 15.2l-5.6 3.36z"/></svg>
            <h2 className="font-semibold text-[#0F172A] text-base">Dropbox</h2>
            {dropbox?.connected && (
              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 flex-shrink-0">Connected</span>
            )}
          </div>
          <svg className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-90 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
        </summary>
        <p className="text-sm text-gray-500 mb-4 mt-3">
          Connect Dropbox to import photos, videos, floor plans, and files into your listing galleries.{" "}
          <a href="/guides/dropbox-import" target="_blank" className="text-[#3486cf] hover:underline">Setup guide →</a>
        </p>

        {dropbox?.configured === false ? (
          <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Dropbox is not configured on the server yet. Add DROPBOX_CLIENT_ID, DROPBOX_CLIENT_SECRET, and DROPBOX_REDIRECT_URI.
          </p>
        ) : dropbox?.connected ? (
          <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl">
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Connected{dropbox.email ? ` as ${dropbox.email}` : ""}</p>
              <p className="text-xs text-gray-400">Import is available from any listing gallery's Add Media menu.</p>
            </div>
            <button type="button" onClick={disconnectDropbox} disabled={dropboxBusy}
              className="text-sm font-semibold text-red-600 border border-red-200 px-4 py-2 rounded-xl hover:bg-red-50 transition-colors disabled:opacity-50">
              {dropboxBusy ? "…" : "Disconnect"}
            </button>
          </div>
        ) : (
          <button type="button" onClick={connectDropbox} disabled={dropboxBusy}
            className="inline-flex items-center gap-2 text-sm font-semibold text-white px-5 py-2.5 rounded-xl transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{ background: "#0061FF" }}>
            {dropboxBusy ? "Connecting…" : "Connect Dropbox"}
          </button>
        )}
      </details>

      {/* CubiCasa */}
      <details id="settings-cubicasa" className="card mt-6 scroll-mt-24 group">
        <summary className="flex items-center justify-between gap-3 cursor-pointer list-none">
          <div className="flex items-center gap-2">
            <img src="https://www.google.com/s2/favicons?domain=cubi.casa&sz=64" alt="" className="w-5 h-5 rounded" />
            <h2 className="font-semibold text-[#0F172A] text-base">CubiCasa</h2>
            {cubicasa?.connected && (
              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 flex-shrink-0">Connected</span>
            )}
          </div>
          <svg className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-90 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
        </summary>
        <p className="text-sm text-gray-500 mb-4 mt-3">
          Connect your CubiCasa company account to import floor plans into your listing galleries.{" "}
          <a href="/guides/cubicasa-import" target="_blank" className="text-[#3486cf] hover:underline">Setup guide →</a>
        </p>

        {cubicasa?.connected ? (
          <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl gap-3 flex-wrap">
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Connected as {cubicasa.email}</p>
              <p className="text-xs text-gray-400">
                {cubicasa.lastVerifiedAt ? `Last verified ${new Date(cubicasa.lastVerifiedAt).toLocaleDateString()}` : "Import is available from any gallery's Add Media menu."}
              </p>
            </div>
            <div className="flex gap-2 flex-shrink-0">
              <button type="button" onClick={testCubicasa} disabled={cubicasaBusy}
                className="text-sm font-semibold text-gray-700 border border-gray-200 px-4 py-2 rounded-xl hover:bg-gray-50 transition-colors disabled:opacity-50">
                {cubicasaBusy ? "…" : "Test connection"}
              </button>
              <button type="button" onClick={disconnectCubicasa} disabled={cubicasaBusy}
                className="text-sm font-semibold text-red-600 border border-red-200 px-4 py-2 rounded-xl hover:bg-red-50 transition-colors disabled:opacity-50">
                Disconnect
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="label-field">CubiCasa account email</label>
              <input type="email" value={ccEmail} onChange={(e) => setCcEmail(e.target.value)}
                className="input-field w-full" placeholder="you@yourcompany.com" />
            </div>
            <div>
              <label className="label-field">CubiCasa API key</label>
              <input type="password" value={ccApiKey} onChange={(e) => setCcApiKey(e.target.value)}
                className="input-field w-full" placeholder="Your CubiCasa API key" autoComplete="off" />
              <p className="text-xs text-gray-400 mt-1">Stored encrypted. Generate this in your CubiCasa company account settings.</p>
            </div>
            <button type="button" onClick={connectCubicasa} disabled={cubicasaBusy}
              className="btn-primary px-6 py-2.5">
              {cubicasaBusy ? "Connecting…" : "Connect CubiCasa"}
            </button>
          </div>
        )}
      </details>

      {/* Vimeo (hidden until approved) */}
      {VIMEO_ENABLED && (
      <details id="settings-vimeo" className="card mt-6 scroll-mt-24 group">
        <summary className="flex items-center justify-between gap-3 cursor-pointer list-none">
          <div className="flex items-center gap-2">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="#1AB7EA"><path d="M23.977 6.416c-.105 2.338-1.739 5.543-4.894 9.609-3.268 4.247-6.026 6.37-8.29 6.37-1.409 0-2.578-1.294-3.553-3.881L5.322 11.4C4.603 8.816 3.834 7.522 3.01 7.522c-.179 0-.806.378-1.881 1.132L0 7.197c1.185-1.044 2.351-2.084 3.501-3.128C5.08 2.701 6.266 1.984 7.055 1.91c1.867-.18 3.016 1.1 3.447 3.838.465 2.953.789 4.789.971 5.507.539 2.45 1.131 3.674 1.776 3.674.502 0 1.256-.796 2.265-2.385 1.004-1.589 1.54-2.797 1.612-3.628.144-1.371-.395-2.061-1.614-2.061-.574 0-1.167.121-1.777.391 1.186-3.868 3.434-5.757 6.762-5.637 2.473.06 3.628 1.664 3.493 4.797l-.013.013z"/></svg>
            <h2 className="font-semibold text-[#0F172A] text-base">Vimeo</h2>
            {vimeo?.connected && (
              <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 flex-shrink-0">Connected</span>
            )}
          </div>
          <svg className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-90 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
        </summary>
        <p className="text-sm text-gray-500 mb-4 mt-3">
          Connect your Vimeo account to import videos into your listing galleries.
        </p>

        {vimeo?.configured === false ? (
          <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Vimeo is not configured on the server yet. Add VIMEO_CLIENT_ID, VIMEO_CLIENT_SECRET, and VIMEO_REDIRECT_URI.
          </p>
        ) : vimeo?.connected ? (
          <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl gap-3 flex-wrap">
            <div>
              <p className="text-sm font-medium text-[#0F172A]">Connected{vimeo.accountName ? ` as ${vimeo.accountName}` : ""}</p>
              <p className="text-xs text-gray-400">Import is available from any gallery's Add Media menu.</p>
            </div>
            <button type="button" onClick={disconnectVimeo} disabled={vimeoBusy}
              className="text-sm font-semibold text-red-600 border border-red-200 px-4 py-2 rounded-xl hover:bg-red-50 transition-colors disabled:opacity-50">
              {vimeoBusy ? "…" : "Disconnect"}
            </button>
          </div>
        ) : (
          <button type="button" onClick={connectVimeo} disabled={vimeoBusy}
            className="inline-flex items-center gap-2 text-sm font-semibold text-white px-5 py-2.5 rounded-xl transition-opacity hover:opacity-90 disabled:opacity-50"
            style={{ background: "#1AB7EA" }}>
            {vimeoBusy ? "Connecting…" : "Connect Vimeo"}
          </button>
        )}
      </details>
      )}

      {/* Google Reviews */}
      <details id="settings-reviews" className="card mt-6 scroll-mt-24 group">
        <summary className="flex items-center justify-between gap-3 cursor-pointer list-none">
          <div className="flex items-center gap-2">
            <img src="https://www.google.com/s2/favicons?domain=google.com&sz=64" alt="" className="w-5 h-5 rounded" />
            <h2 className="font-semibold text-[#0F172A] text-base">Google Reviews</h2>
          </div>
          <svg className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-90 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
        </summary>
        <p className="text-sm text-gray-500 mb-4 mt-3">Ask clients to leave a Google review once their media is delivered.</p>

        <div className="flex items-center justify-between p-3 bg-gray-50 rounded-xl mb-4">
          <div>
            <p className="text-sm font-medium text-[#0F172A]">Request a review after delivery</p>
            <p className="text-xs text-gray-400">Adds a “Leave us a review” button to the gallery delivery email.</p>
          </div>
          <button type="button"
            onClick={() => setRequestReviewsAfterDelivery((v) => !v)}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 ${requestReviewsAfterDelivery ? "bg-[#3486cf]" : "bg-gray-300"}`}>
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${requestReviewsAfterDelivery ? "translate-x-6" : "translate-x-1"}`} />
          </button>
        </div>

        <label className="label-field">Your Google review link</label>
        <input type="url" value={googleReviewUrl} onChange={(e) => setGoogleReviewUrl(e.target.value)}
          className="input-field w-full" placeholder="https://g.page/r/…/review" />
        <p className="text-xs text-gray-400 mt-1">
          Find it in your Google Business Profile → Ask for reviews → copy the short link (g.page/r/…). Paste it here.
        </p>

        <button onClick={saveIntegrations} disabled={savingIntegrations} className="btn-primary mt-4 px-6 py-2.5">
          {savingIntegrations ? "Saving…" : "Save"}
        </button>
      </details>

      {/* Zapier - connect to other apps */}
      <details id="settings-zapier" className="card mt-6 scroll-mt-24 group">
        <summary className="flex items-center justify-between gap-3 cursor-pointer list-none">
          <div className="flex items-center gap-2">
            <img src="https://cdn.simpleicons.org/zapier/FF4F00" alt="Zapier" className="w-5 h-5" />
            <h2 className="font-semibold text-[#0F172A] text-base">Connect to your other apps</h2>
            <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-1 rounded-full bg-[#FF4F00]/10 text-[#FF4F00] flex-shrink-0">via Zapier</span>
          </div>
          <svg className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-90 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
        </summary>
        <p className="text-sm text-gray-500 mb-4 mt-3">
          Automatically send your bookings to the tools you already use - <strong>no coding</strong>. For example:
        </p>
        <div className="grid sm:grid-cols-3 gap-2 mb-5">
          {[
            { icon: "📊", t: "Google Sheets", d: "Log every new booking to a spreadsheet" },
            { icon: "💬", t: "Slack / Email", d: "Get a message when you get paid" },
            { icon: "📇", t: "Your CRM", d: "Add new clients automatically" },
          ].map((x) => (
            <div key={x.t} className="border border-gray-100 rounded-xl p-3">
              <div className="text-lg mb-1">{x.icon}</div>
              <p className="text-xs font-semibold text-[#0F172A]">{x.t}</p>
              <p className="text-[11px] text-gray-400 leading-snug mt-0.5">{x.d}</p>
            </div>
          ))}
        </div>

        {/* Plain-language steps */}
        <div className="bg-[#3486cf]/5 border border-[#3486cf]/15 rounded-xl p-4 mb-4">
          <p className="text-xs font-bold text-[#1E5A8A] uppercase tracking-wide mb-2">How to set it up (5 minutes)</p>
          <ol className="space-y-1.5 text-[13px] text-[#1E5A8A] list-decimal ml-4">
            <li>Create a free account at <a href="https://zapier.com" target="_blank" rel="noopener noreferrer" className="underline font-medium">zapier.com</a>.</li>
            <li>Start a new “Zap”, search for <strong>Webhooks by Zapier</strong>, and pick the <strong>“Catch Hook”</strong> trigger.</li>
            <li>Zapier shows you a web address (starts with <span className="font-mono">hooks.zapier.com</span>). Copy it.</li>
            <li>Paste it in the box below and click <strong>Save</strong>.</li>
            <li>Back in Zapier, choose what happens next - e.g. add a row to Google Sheets.</li>
          </ol>
          <a href="/guides/zapier" target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#3486cf] mt-3 hover:underline">
            Read the full step-by-step guide →
          </a>
        </div>

        <label className="label-field">Paste your Zapier link here</label>
        <div className="space-y-2 mb-3">
          {zapierWebhooks.map((h, i) => (
            <div key={i} className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
              <input readOnly value={h.url} className="input-field flex-1 min-w-[160px] text-xs font-mono bg-gray-50" />
              {/* Which event triggers THIS webhook — lets a delivery Zap fire only on delivery. */}
              <select value={h.event || "all"}
                onChange={(e) => { const v = e.target.value; setZapierWebhooks((w) => w.map((x, idx) => idx === i ? { ...x, event: v } : x)); }}
                className="input-field text-xs flex-shrink-0" style={{ width: "auto" }}>
                <option value="all">Any event</option>
                <option value="created">When created</option>
                <option value="paid">When paid</option>
                <option value="delivered">When delivered</option>
              </select>
              <button onClick={() => setZapierWebhooks((w) => w.filter((_, idx) => idx !== i))}
                className="text-xs text-red-400 hover:text-red-600 flex-shrink-0">Remove</button>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <input type="url" value={newZapUrl} onChange={(e) => setNewZapUrl(e.target.value)}
            className="input-field flex-1 min-w-[160px]" placeholder="https://hooks.zapier.com/hooks/catch/…" />
          <select value={newZapEvent} onChange={(e) => setNewZapEvent(e.target.value)}
            className="input-field text-xs flex-shrink-0" style={{ width: "auto" }}>
            <option value="all">Any event</option>
            <option value="created">When created</option>
            <option value="paid">When paid</option>
            <option value="delivered">When delivered</option>
          </select>
          <button type="button"
            onClick={() => { const u = newZapUrl.trim(); if (u) { setZapierWebhooks((w) => [...w, { url: u, event: newZapEvent }]); setNewZapUrl(""); setNewZapEvent("all"); } }}
            className="btn-outline px-4 py-2 text-sm flex-shrink-0">Add</button>
        </div>
        <p className="text-[11px] text-gray-400 mt-1.5">Pick which booking event triggers each link. For a post-delivery feedback email, choose <strong>When delivered</strong>.</p>
        <button onClick={saveIntegrations} disabled={savingIntegrations} className="btn-primary mt-4 px-6 py-2.5">
          {savingIntegrations ? "Saving…" : "Save"}
        </button>
      </details>

      {/* Custom Domain */}
      <CustomDomainSection />

      {/* Charge clients for connecting their own custom domain */}
      <div className="card mt-6 scroll-mt-24">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-semibold text-[#0F172A] text-base">Charge for custom client domains</h2>
          <button onClick={saveDomainCharge} disabled={savingDomainCharge} className="btn-primary px-5 py-2 text-sm">
            {savingDomainCharge ? "Saving…" : "Save"}
          </button>
        </div>
        <p className="text-sm text-gray-500 mb-5">
          When an agent connects their own domain (e.g. <span className="font-mono bg-gray-100 px-1 rounded">listings.theirbrokerage.com</span>) to a property website, charge them a set fee for it.
        </p>

        <div className="flex items-start justify-between gap-4 py-3 border-b border-gray-100">
          <div>
            <p className="text-sm font-medium text-[#0F172A]">Charge clients for a custom domain</p>
            <p className="text-xs text-gray-400 mt-0.5">When off, agents can connect a custom domain for free.</p>
          </div>
          <button
            type="button"
            onClick={() => setDomainChargeEnabled((v) => !v)}
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 mt-0.5 ${domainChargeEnabled ? "bg-[#3486cf]" : "bg-gray-300"}`}
          >
            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${domainChargeEnabled ? "translate-x-4" : "translate-x-0.5"}`} />
          </button>
        </div>

        {domainChargeEnabled && (
          <div className="flex items-center gap-3 py-3">
            <label className="text-sm font-medium text-[#0F172A]">Fee</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
              <input
                type="number" min="0" step="1"
                value={domainChargeAmount}
                onChange={(e) => setDomainChargeAmount(e.target.value)}
                placeholder="0"
                className="w-32 pl-7 pr-3 py-2 border border-gray-200 rounded-lg text-sm"
              />
            </div>
          </div>
        )}
      </div>

        </div>
        )}
      </div>

      </div>
    </div>
  </div>
  );
}
