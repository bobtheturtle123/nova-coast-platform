"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { useParams } from "next/navigation";
import { auth } from "@/lib/firebase";
import Link from "next/link";
import { useToast } from "@/components/Toast";
import { getAppUrl } from "@/lib/appUrl";
import DropboxImportModal from "@/components/DropboxImportModal";
import CubiCasaImportModal from "@/components/CubiCasaImportModal";
import VimeoImportModal from "@/components/VimeoImportModal";

const APP_URL = getAppUrl();

// Vimeo import is hidden until the Vimeo app is approved (downloads need the
// video_files scope + a paid Vimeo plan). Flip to true to re-enable.
const VIMEO_ENABLED = false;

// CubiCasa floor-plan import is disabled until a CubiCasa partner/integration
// agreement is in place — their API is partner-only and a personal API key is
// rejected. Flip to true once real partner credentials + API docs are wired up.
const CUBICASA_ENABLED = false;

function sanitizeHtml(html) {
  if (typeof window === "undefined") return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,iframe,object,embed,form").forEach((el) => el.remove());
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of [...el.attributes]) {
      if (/^on/i.test(attr.name) || (attr.name === "href" && /^javascript:/i.test(attr.value))) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return doc.body.innerHTML;
}

// ─── Floor plan image with loading skeleton + error fallback ─────────────────
function FloorPlanThumb({ src, alt }) {
  const [loaded,  setLoaded]  = useState(false);
  const [errored, setErrored] = useState(false);

  const fallback = (
    <div className="w-full aspect-[4/3] flex flex-col items-center justify-center bg-gray-100 text-gray-400 gap-1">
      <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
      <span className="text-xs">No preview</span>
    </div>
  );

  if (!src || errored) return fallback;

  return (
    <div className="relative w-full aspect-[4/3] bg-gray-100">
      {!loaded && <div className="absolute inset-0 bg-gray-200 animate-pulse rounded-none" />}
      <img
        src={src} alt={alt}
        onLoad={() => setLoaded(true)}
        onError={() => setErrored(true)}
        className={`w-full h-full object-cover transition-opacity duration-200 ${loaded ? "opacity-100" : "opacity-0"}`}
      />
    </div>
  );
}

// ─── Anchored popover (portal) ────────────────────────────────────────────────
// Renders its children into document.body, positioned next to `anchorRef`, so a
// dropdown/menu is NEVER clipped by a card's overflow:hidden or by neighboring
// cards. Flips above when there's no room below, clamps within the viewport,
// repositions on scroll/resize, and closes on outside-click or Escape. Works the
// same on desktop and mobile (touch fires mousedown → outside-close too).
function AnchoredPopover({ open, anchorRef, onClose, width = 200, align = "right", children }) {
  const ref = useRef(null);
  const [style, setStyle] = useState({ position: "fixed", visibility: "hidden", top: 0, left: 0 });

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const a = anchorRef?.current, m = ref.current;
      if (!a) return;
      const r  = a.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      const mw = Math.min(width, vw - 16);
      const mh = m ? m.offsetHeight : 240;
      let left = align === "right" ? r.right - mw : r.left;
      left = Math.max(8, Math.min(left, vw - mw - 8));
      let top = r.bottom + 6;
      if (top + mh > vh - 8) {
        const above = r.top - 6 - mh;
        top = above >= 8 ? above : Math.max(8, vh - mh - 8);
      }
      setStyle({ position: "fixed", top, left, width: mw, maxHeight: Math.max(160, vh - top - 12), overflowY: "auto" });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, anchorRef, width, align]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (ref.current?.contains(e.target)) return;
      if (anchorRef?.current?.contains(e.target)) return;
      onClose?.();
    };
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open, anchorRef, onClose]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(<div ref={ref} style={style} className="z-[70]">{children}</div>, document.body);
}

// ─── Photo tile (V4) ─────────────────────────────────────────────────────────
// 4:3 landscape thumbnail. A single top-left stacked badge column (Cover /
// Hidden) never overlaps the top-right selection check, and every secondary
// action (Set as cover, Show/Hide, category, Delete) is consolidated into one
// three-dot menu rendered through a portal so it can't be clipped by the card.
function MediaThumb({ src, alt, isCover, onSetCover, isDragging, category, categories,
  onDragStart, onDragOver, onDrop, onDragEnd, index, onAssignCategory,
  selected, onSelect, onDelete, selectMode, hidden, onToggleHide, onOpen }) {
  const [loaded,  setLoaded]  = useState(false);
  const [errored, setErrored] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const btnRef = useRef(null);

  return (
    <div className={`rounded-lg overflow-hidden bg-white border transition-all duration-150 group
      ${selected ? "border-[#3486cf] ring-2 ring-[#3486cf]/30" : "border-gray-200"}
      ${isDragging ? "opacity-40 scale-95" : ""}`}>
      {/* Image area */}
      <div
        draggable={!selectMode || selected}
        onDragStart={(!selectMode || selected) ? onDragStart : undefined}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDragEnd={onDragEnd}
        onClick={(e) => {
          if (selectMode) { e.stopPropagation(); onSelect?.(e); }
          else onOpen?.();
        }}
        className={`aspect-[4/3] bg-gray-100 relative
          ${selectMode ? (selected ? "cursor-grab active:cursor-grabbing" : "cursor-pointer") : "cursor-zoom-in"}`}
      >
        {!loaded && !errored && <div className="absolute inset-0 bg-gray-200 animate-pulse" />}
        {errored && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-100 text-gray-400">
            <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
            </svg>
            <span className="text-xs mt-1">No preview</span>
          </div>
        )}
        <img src={src} alt={alt} onLoad={() => setLoaded(true)} onError={() => setErrored(true)} draggable={false}
          className={`w-full h-full object-cover transition-opacity duration-200 ${loaded ? (hidden ? "opacity-40" : "opacity-100") : "opacity-0"}`} />

        {/* Top-left badge column — Cover then Hidden, stacked so they never overlap */}
        <div className="absolute top-1.5 left-1.5 flex flex-col gap-1 items-start pointer-events-none">
          {isCover && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-[#3486cf] text-white shadow-sm">Cover</span>
          )}
          {hidden && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-gray-800/85 text-white shadow-sm">Hidden</span>
          )}
        </div>

        {/* Top-right selection checkbox */}
        <div
          className={`absolute top-1.5 right-1.5 z-10 transition-opacity ${selected || selectMode ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
          onClick={(e) => { e.stopPropagation(); onSelect?.(e); }}
        >
          <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center cursor-pointer
            ${selected ? "bg-[#3486cf] border-[#3486cf]" : "bg-white/85 border-white/70 hover:border-[#3486cf]"}`}>
            {selected && <svg width="10" height="8" viewBox="0 0 10 8" fill="none"><path d="M1 4L3.5 6.5L9 1" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>}
          </div>
        </div>
      </div>

      {/* Meta footer — index, category chip, three-dot menu */}
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <span className="text-[11px] font-semibold text-gray-400 flex-shrink-0">{index + 1}</span>
        {category && (
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#3486cf]/8 text-[#3486cf] truncate">{category}</span>
        )}
        <div className="ml-auto flex-shrink-0">
          <button
            ref={btnRef}
            onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v); }}
            className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors ${menuOpen ? "text-[#3486cf] bg-gray-100" : "text-gray-400 hover:text-[#3486cf] hover:bg-gray-100"}`}
            title="More actions" aria-haspopup="menu" aria-expanded={menuOpen}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
          </button>
          <AnchoredPopover open={menuOpen} anchorRef={btnRef} onClose={() => setMenuOpen(false)} width={200} align="right">
            <div className="bg-white rounded-xl shadow-lg border border-gray-100 py-1 text-sm" role="menu">
              {onSetCover && !isCover && !hidden && (
                <button onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onSetCover(); }}
                  className="w-full text-left px-3 py-2 hover:bg-gray-50 text-[#0F172A] flex items-center gap-2">
                  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M11.48 3.5l2.2 4.46 4.92.72-3.56 3.47.84 4.9L11.48 15l-4.4 2.31.84-4.9L4.36 8.68l4.92-.72 2.2-4.46z"/></svg>
                  Set as cover
                </button>
              )}
              <button onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onToggleHide?.(); }}
                className="w-full text-left px-3 py-2 hover:bg-gray-50 text-[#0F172A] flex items-center gap-2">
                {hidden ? (
                  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path strokeLinecap="round" strokeLinejoin="round" d="M2.46 12C3.73 7.94 7.52 5 12 5s8.27 2.94 9.54 7c-1.27 4.06-5.06 7-9.54 7s-8.27-2.94-9.54-7z"/></svg>
                ) : (
                  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.22A10.48 10.48 0 002.46 12C3.73 16.06 7.52 19 12 19c.99 0 1.95-.14 2.86-.41M6.23 6.23A10.45 10.45 0 0112 5c4.48 0 8.27 2.94 9.54 7a10.52 10.52 0 01-4.29 5.29M6.23 6.23L3 3m3.23 3.23l11.54 11.54M17.25 17.25L21 21M9.88 9.88a3 3 0 104.24 4.24"/></svg>
                )}
                {hidden ? "Show in gallery" : "Hide from gallery"}
              </button>
              {categories.length > 0 && (
                <div className="px-3 py-2 border-t border-gray-100 mt-1">
                  <p className="text-[10px] uppercase tracking-wider text-gray-400 mb-1">Category</p>
                  <select
                    value={category || ""}
                    onChange={(e) => { onAssignCategory(e.target.value || null); setMenuOpen(false); }}
                    onClick={(e) => e.stopPropagation()}
                    className="text-xs border border-gray-200 rounded-lg px-1.5 py-1.5 w-full cursor-pointer">
                    <option value="">No category</option>
                    {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              )}
              <button onClick={(e) => { e.stopPropagation(); setMenuOpen(false); onDelete?.(); }}
                className="w-full text-left px-3 py-2 hover:bg-red-50 text-red-600 border-t border-gray-100 mt-1 flex items-center gap-2">
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.87 12.14A2 2 0 0116.14 21H7.86a2 2 0 01-1.99-1.86L5 7m5 4v6m4-6v6M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3M4 7h16"/></svg>
                Delete photo
              </button>
            </div>
          </AnchoredPopover>
        </div>
      </div>
    </div>
  );
}

// ─── Video card (V4) ──────────────────────────────────────────────────────────
// Reads native <video> metadata to show duration + orientation. Click the poster
// to open the player; Show/Hide + Delete preserved. Underlying media record
// is never modified by this component.
function VideoCard({ media, hidden, onPlay, onToggleHide, onDelete, deleting }) {
  const [meta, setMeta] = useState({ dur: null, w: 0, h: 0 });
  const fmt = (s) => {
    if (s == null || isNaN(s)) return null;
    const m = Math.floor(s / 60), sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, "0")}`;
  };
  const orient = meta.w && meta.h ? (meta.w >= meta.h ? "Landscape" : "Portrait") : null;
  return (
    <div className={`rounded-xl overflow-hidden border bg-white transition-all ${hidden ? "opacity-50 border-gray-200" : "border-gray-200 hover:border-[#3486cf]/40"}`}>
      <button type="button" onClick={onPlay} className="relative block w-full aspect-video bg-black group">
        <video
          src={media.url}
          preload="metadata"
          muted
          playsInline
          onLoadedMetadata={(e) => setMeta({ dur: e.currentTarget.duration, w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
          className="w-full h-full object-contain pointer-events-none"
        />
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="w-12 h-12 rounded-full bg-white/90 group-hover:bg-white flex items-center justify-center shadow-lg transition-colors">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="#3486cf"><path d="M8 5v14l11-7z"/></svg>
          </span>
        </span>
        {fmt(meta.dur) && (
          <span className="absolute bottom-1.5 right-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-black/70 text-white">{fmt(meta.dur)}</span>
        )}
        {hidden && (
          <span className="absolute top-1.5 left-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-gray-800/85 text-white">Hidden</span>
        )}
      </button>
      <div className="flex items-center gap-2 px-2.5 py-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-[#0F172A] truncate">{media.fileName || "Video"}</p>
          {orient && <p className="text-[10px] text-gray-400">{orient}</p>}
        </div>
        <button onClick={onToggleHide} className="text-xs text-gray-400 hover:text-[#3486cf] px-1.5 py-1 rounded hover:bg-gray-100 transition-colors flex-shrink-0">
          {hidden ? "Show" : "Hide"}
        </button>
        <button onClick={onDelete} disabled={deleting} className="text-xs text-red-400 hover:text-red-600 px-1.5 py-1 rounded hover:bg-red-50 transition-colors disabled:opacity-50 flex-shrink-0">
          Delete
        </button>
      </div>
    </div>
  );
}

// ─── Full-screen photo lightbox ────────────────────────────────────────────────
function PhotoLightbox({ items, index, onClose, onIndex }) {
  const item = items[index];
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") onIndex((index + 1) % items.length);
      else if (e.key === "ArrowLeft")  onIndex((index - 1 + items.length) % items.length);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [index, items.length, onClose, onIndex]);
  if (!item) return null;
  return (
    <div className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center" onClick={onClose}>
      <button onClick={onClose} className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-2xl leading-none">×</button>
      {items.length > 1 && (
        <>
          <button onClick={(e) => { e.stopPropagation(); onIndex((index - 1 + items.length) % items.length); }}
            className="absolute left-3 md:left-6 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center">
            <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7"/></svg>
          </button>
          <button onClick={(e) => { e.stopPropagation(); onIndex((index + 1) % items.length); }}
            className="absolute right-3 md:right-6 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center">
            <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7"/></svg>
          </button>
        </>
      )}
      <img src={item.url} alt={item.fileName || ""} onClick={(e) => e.stopPropagation()}
        className="max-w-[92vw] max-h-[88vh] object-contain" />
      <div className="absolute bottom-4 left-0 right-0 text-center text-white/70 text-xs">
        {index + 1} / {items.length}{item.fileName ? ` · ${item.fileName}` : ""}
      </div>
    </div>
  );
}

// ─── Full-screen video player ──────────────────────────────────────────────────
function VideoPlayerModal({ media, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (!media) return null;
  return (
    <div className="fixed inset-0 z-[60] bg-black/90 flex items-center justify-center p-4" onClick={onClose}>
      <button onClick={onClose} className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-2xl leading-none">×</button>
      <video src={media.url} controls autoPlay onClick={(e) => e.stopPropagation()}
        className="max-w-[92vw] max-h-[86vh] bg-black rounded-lg" />
    </div>
  );
}

// Convert a plain-text email template (authored with real newlines) into the HTML
// the rich-text note editor renders. Without this, newlines collapse to spaces and
// the email runs together as one block. If the template already looks like HTML
// (contains tags) we leave it as-is so richer templates aren't double-escaped.
function toHtmlFromTemplate(text) {
  const raw = String(text || "");
  if (/<[a-z][\s\S]*>/i.test(raw)) return raw; // already HTML — trust it
  const escaped = raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  // Normalize CRLF, then every newline becomes a <br> (blank lines → double break).
  return escaped.replace(/\r\n/g, "\n").replace(/\n/g, "<br>");
}

// ─── Email tag input ──────────────────────────────────────────────────────────
// `suggestions` is an optional list of { name, email } (the agents on the listing).
// As the sender types in To/CC, matching agents who aren't already added appear in
// a dropdown; clicking one (or Enter/Tab on the highlighted row) adds its email.
function EmailTagInput({ label, value, onChange, placeholder, suggestions = [] }) {
  const [input, setInput] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const blurTimer = useRef(null);

  function addEmail(raw) {
    const emails = raw.split(/[,;\s]+/).map((e) => e.trim()).filter((e) => e.includes("@"));
    if (emails.length) {
      // De-dupe against what's already on the chip list (case-insensitive).
      const existing = new Set(value.map((e) => e.toLowerCase()));
      const next = [...value];
      for (const e of emails) { if (!existing.has(e.toLowerCase())) { existing.add(e.toLowerCase()); next.push(e); } }
      if (next.length !== value.length) onChange(next);
    }
    setInput("");
    setOpen(false);
  }

  const chosen = new Set(value.map((e) => e.toLowerCase()));
  const q = input.trim().toLowerCase();
  const matches = suggestions
    .filter((s) => s?.email && !chosen.has(s.email.toLowerCase()))
    .filter((s) => !q || s.email.toLowerCase().includes(q) || (s.name || "").toLowerCase().includes(q))
    .slice(0, 6);
  const showMenu = open && matches.length > 0;

  function pick(s) {
    addEmail(s.email);
  }

  return (
    <div className="relative">
      <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">{label}</label>
      <div className="input-field min-h-10 flex flex-wrap gap-1.5 p-2 cursor-text"
        onClick={(e) => e.currentTarget.querySelector("input")?.focus()}>
        {value.map((email, i) => (
          <span key={i} className="inline-flex items-center gap-1 bg-[#3486cf]/10 text-[#3486cf] text-xs px-2 py-0.5 rounded-xl">
            {email}
            <button onClick={() => onChange(value.filter((_, idx) => idx !== i))} className="hover:text-red-500 leading-none text-base">&times;</button>
          </span>
        ))}
        <input type="email" value={input}
          onChange={(e) => { setInput(e.target.value); setOpen(true); setHighlight(0); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (showMenu && e.key === "ArrowDown") { e.preventDefault(); setHighlight((h) => (h + 1) % matches.length); return; }
            if (showMenu && e.key === "ArrowUp")   { e.preventDefault(); setHighlight((h) => (h - 1 + matches.length) % matches.length); return; }
            if (["Enter","Tab",",",";"].includes(e.key)) {
              if (showMenu && matches[highlight] && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); pick(matches[highlight]); return; }
              e.preventDefault(); if (input.trim()) addEmail(input);
            }
            if (e.key === "Escape") setOpen(false);
            if (e.key === "Backspace" && !input && value.length) onChange(value.slice(0,-1));
          }}
          onBlur={() => { blurTimer.current = setTimeout(() => { setOpen(false); if (input.trim()) addEmail(input); }, 150); }}
          placeholder={value.length === 0 ? placeholder : ""}
          className="flex-1 min-w-[120px] bg-transparent outline-none text-sm"
        />
      </div>
      {showMenu && (
        <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden max-h-56 overflow-y-auto"
          onMouseDown={() => { if (blurTimer.current) clearTimeout(blurTimer.current); }}>
          {matches.map((s, i) => (
            <button key={s.email} type="button"
              onMouseEnter={() => setHighlight(i)}
              onClick={() => pick(s)}
              className={`w-full text-left px-3 py-2 flex flex-col ${i === highlight ? "bg-[#3486cf]/10" : "hover:bg-gray-50"}`}>
              {s.name ? <span className="text-sm font-medium text-gray-800 leading-tight">{s.name}</span> : null}
              <span className={`text-xs ${s.name ? "text-gray-500" : "text-gray-800"}`}>{s.email}</span>
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-gray-400 mt-1">Press Enter or comma to add multiple</p>
    </div>
  );
}

// ─── Rich text email editor ───────────────────────────────────────────────────
function RichTextEditor({ value, onChange, placeholder }) {
  const editorRef = useRef(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [showLink, setShowLink] = useState(false);

  // Sync external value on mount so pre-populated HTML renders correctly
  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.innerHTML = value || "";
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function exec(cmd, val = null) {
    editorRef.current?.focus();
    document.execCommand(cmd, false, val);
    handleInput();
  }

  function handleInput() {
    if (editorRef.current) onChange(editorRef.current.innerHTML);
  }

  function insertLink() {
    if (!linkUrl) return;
    const url = linkUrl.startsWith("http") ? linkUrl : `https://${linkUrl}`;
    exec("createLink", url);
    setShowLink(false);
    setLinkUrl("");
  }

  const ToolBtn = ({ cmd, val, title, children, onClick }) => (
    <button type="button" title={title}
      onMouseDown={(e) => { e.preventDefault(); onClick ? onClick() : exec(cmd, val); }}
      className="p-1.5 rounded hover:bg-gray-200 text-[#0F172A] transition-colors text-sm font-medium w-7 h-7 flex items-center justify-center">
      {children}
    </button>
  );

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden">
      {/* Toolbar */}
      <div className="flex items-center gap-0.5 px-2 py-1.5 bg-gray-50 border-b border-gray-200 flex-wrap">
        <ToolBtn cmd="bold"   title="Bold">   <strong>B</strong></ToolBtn>
        <ToolBtn cmd="italic" title="Italic"> <em>I</em></ToolBtn>
        <ToolBtn cmd="strikeThrough" title="Strikethrough">
          <span style={{textDecoration:"line-through"}}>S</span>
        </ToolBtn>
        <div className="w-px h-5 bg-gray-300 mx-1" />
        <ToolBtn cmd="insertUnorderedList" title="Bullet list">
          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h16M4 18h16" />
          </svg>
        </ToolBtn>
        <ToolBtn cmd="insertOrderedList" title="Numbered list">
          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7m2 4H7m2 4H7m2 4H7M5 5v14" />
          </svg>
        </ToolBtn>
        <div className="w-px h-5 bg-gray-300 mx-1" />
        <ToolBtn title="Link" onClick={() => setShowLink((v) => !v)}>
          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
          </svg>
        </ToolBtn>
        <ToolBtn cmd="removeFormat" title="Clear formatting">
          <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </ToolBtn>
      </div>

      {/* Link input */}
      {showLink && (
        <div className="flex items-center gap-2 px-2 py-1.5 bg-blue-50 border-b border-blue-100">
          <input type="url" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && insertLink()}
            placeholder="https://example.com"
            className="flex-1 text-sm bg-white border border-blue-200 rounded px-2 py-1 outline-none focus:border-blue-400" />
          <button type="button" onClick={insertLink}
            className="text-xs text-white bg-blue-500 hover:bg-blue-600 px-2.5 py-1 rounded">
            Insert
          </button>
          <button type="button" onClick={() => setShowLink(false)} className="text-xs text-gray-500 hover:text-gray-700">
            Cancel
          </button>
        </div>
      )}

      {/* Editable area */}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        onInput={handleInput}
        data-placeholder={placeholder}
        className="min-h-[80px] px-3 py-2.5 text-sm text-[#0F172A] outline-none prose prose-sm max-w-none
          [&:empty]:before:content-[attr(data-placeholder)] [&:empty]:before:text-gray-400 [&:empty]:before:pointer-events-none"
        style={{ lineHeight: "1.6" }}
      />
    </div>
  );
}

// ─── Main gallery page ────────────────────────────────────────────────────────
// V4 media workspace: the seven top-level areas. "all" shows every section
// stacked; any other key shows only that section. Counts are derived live.
// Each area carries a compact inline SVG icon (16px, stroke=currentColor) so the
// media navigation reads as an icon+label+count bar on both desktop and mobile.
const MEDIA_AREAS = [
  { id: "all",      label: "All",
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" /> },
  { id: "photos",   label: "Photos",      count: (d) => d.images.length,
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M4 6h16v12H4V6z" /> },
  { id: "videos",   label: "Videos",      count: (d) => d.videos.length,
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 6h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2z" /> },
  { id: "tours",    label: "3D Tours",    count: (d) => (d.matterportUrl ? 1 : 0),
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-9-5-9 5m18 0l-9 5m9-5v9l-9 5m0-9L3 7.5m9 5v9m-9-5v-9" /> },
  { id: "floor",    label: "Floor Plans", count: (d) => d.floorPlans.length,
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M4 4h16v16H4V4zm6 0v8m0 0H4m6 0h10M14 12v8" /> },
  { id: "docs",     label: "Documents",   count: (d) => d.attachedFiles.length,
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /> },
  { id: "activity", label: "Activity",    count: (d) => d.activity.length,
    icon: <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" /> },
];

export default function GalleryDetailPage() {
  const { id }   = useParams();
  const toast    = useToast();
  const [gallery,      setGallery]      = useState(null);
  const [deliveryStatus, setDeliveryStatus] = useState(null); // { phase, ready, label, web, zip }
  const [loading,      setLoading]      = useState(true);
  const [uploading,    setUploading]    = useState(false);
  const [activity,     setActivity]     = useState([]);
  const [progress,     setProgress]     = useState(0);
  const [showDeliver,  setShowDeliver]  = useState(false);
  const [delivering,   setDelivering]   = useState(false);
  const [activeTab,    setActiveTab]    = useState("all");
  // V4 workspace: which media "area" is on screen. "all" shows every section
  // stacked vertically; any other key shows only that section. `activeTab` above
  // stays the photo CATEGORY sub-filter — the two are independent.
  const [activeArea,   setActiveArea]   = useState("all");
  const [showUpload,   setShowUpload]   = useState(false);
  const [photoLightbox, setPhotoLightbox] = useState(null); // { index } into displayImages
  const [videoPlaying, setVideoPlaying] = useState(null);   // media object
  const [dragKey,      setDragKey]      = useState(null);
  const [savingOrder,  setSavingOrder]  = useState(false);
  const [showDropbox,  setShowDropbox]  = useState(false);
  const [showCubicasa, setShowCubicasa] = useState(false);
  const [showVimeo,    setShowVimeo]    = useState(false);
  const fileRef = useRef(null);
  const accessBtnRef = useRef(null);

  // Email state
  const [emailSubject,  setEmailSubject]  = useState("");
  const [emailTo,       setEmailTo]       = useState([]);
  const [emailCc,       setEmailCc]       = useState([]);
  const [emailNote,     setEmailNote]     = useState(""); // HTML string
  const [deliveryMode,  setDeliveryMode]  = useState("now"); // "now" | "later"
  const [scheduledAt,   setScheduledAt]   = useState(""); // datetime-local value
  const [emailAgents,   setEmailAgents]   = useState([]); // [{name, email}] — agents on the listing, for To/CC autocomplete

  // Gallery access
  const [agentCanShare,          setAgentCanShare]          = useState(true);
  const [showPropertyWebsiteLink, setShowPropertyWebsiteLink] = useState(true);
  const [extraAccessEmail, setExtraAccessEmail] = useState("");
  const [showAccessPanel, setShowAccessPanel] = useState(false);
  const [collapsedCats,   setCollapsedCats]   = useState(new Set());

  // Category state
  const [showCatPanel,    setShowCatPanel]    = useState(false);
  const [newCatName,      setNewCatName]      = useState("");
  // categories: { catName: [mediaKey, ...] }
  const [categories,      setCategories]      = useState({});
  const [savingCats,      setSavingCats]      = useState(false);
  const [pastCatNames,    setPastCatNames]    = useState([]);
  // Categories hidden from the public property website (still delivered to client)
  const [websiteHiddenCats, setWebsiteHiddenCats] = useState([]);

  // Bulk selection state
  const [selectedKeys,    setSelectedKeys]    = useState(new Set());
  const [bulkCatTarget,   setBulkCatTarget]   = useState("");
  const [selectMode,      setSelectMode]      = useState(false);
  const [deleting,        setDeleting]        = useState(false);

  // 3D / floor plans / files state
  const [matterportUrl,    setMatterportUrl]    = useState("");
  const [matterportHidden, setMatterportHidden] = useState(false);
  const [cubiCasaOpen,      setCubiCasaOpen]      = useState(false);
  const [cubiCasaConnected, setCubiCasaConnected] = useState(false);
  const [cubiCasaOrders,    setCubiCasaOrders]    = useState(null);
  const [cubiCasaLoading,   setCubiCasaLoading]   = useState(false);
  const [cubiCasaError,     setCubiCasaError]     = useState(null);
  const [cubiCasaEmail,     setCubiCasaEmail]     = useState("");
  const [cubiCasaApiKey,    setCubiCasaApiKey]    = useState("");
  const [cubiCasaSaving,    setCubiCasaSaving]    = useState(false);
  const [syncingOrder,      setSyncingOrder]      = useState(null);
  const [videoUrl,         setVideoUrl]         = useState(""); // YouTube / Vimeo URL
  const [videoUrlHidden,   setVideoUrlHidden]   = useState(false);
  const [virtualLinks,    setVirtualLinks]    = useState([]); // [{label, url}]
  const [floorPlans,      setFloorPlans]      = useState([]); // [{url, key, fileName}]
  const [attachedFiles,   setAttachedFiles]   = useState([]); // [{url, key, fileName, fileType}]
  const [mlsUrl,          setMlsUrl]          = useState("");
  const [savingExtras,    setSavingExtras]    = useState(false);
  const [savingMatterport, setSavingMatterport] = useState(false);
  const [savingVideo,      setSavingVideo]      = useState(false);
  const [uploadingFloor,  setUploadingFloor]  = useState(false);
  const [uploadingFile,   setUploadingFile]   = useState(false);
  const [newLinkLabel,    setNewLinkLabel]    = useState("");
  const [newLinkUrl,      setNewLinkUrl]      = useState("");
  const floorRef = useRef(null);
  const videoUploadRef = useRef(null);
  const fileAttachRef = useRef(null);
  const dragCounter = useRef(0);
  const lastSelectedIdxRef = useRef(null);
  const [isDragOver, setIsDragOver] = useState(false);

  useEffect(() => {
    auth.currentUser?.getIdToken().then(async (token) => {
      const [galleryRes, tenantRes, activityRes] = await Promise.all([
        fetch(`/api/dashboard/galleries/${id}`,          { headers: { Authorization: `Bearer ${token}` } }),
        fetch("/api/dashboard/tenant",                    { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`/api/dashboard/galleries/${id}/activity`, { headers: { Authorization: `Bearer ${token}` } }),
      ]);
      if (galleryRes.ok) {
        const data = await galleryRes.json();
        setGallery(data.gallery);
        setDeliveryStatus(data.deliveryStatus || null);
        // Firestore returns map keys in lexicographic order, not insertion order,
        // so we re-apply the saved categoryOrder to restore the user's intended order.
        const rawCats = data.gallery.categories || {};
        const savedOrder = Array.isArray(data.gallery.categoryOrder) ? data.gallery.categoryOrder : [];
        if (savedOrder.length) {
          const ordered = {};
          for (const c of savedOrder) if (c in rawCats) ordered[c] = rawCats[c];
          for (const c of Object.keys(rawCats)) if (!(c in ordered)) ordered[c] = rawCats[c];
          setCategories(ordered);
        } else {
          setCategories(rawCats);
        }
        setWebsiteHiddenCats(Array.isArray(data.gallery.websiteHiddenCategories) ? data.gallery.websiteHiddenCategories : []);

        // Pre-populate email from template if available, fall back to default subject
        let defaultSubject = `Your listing media is ready — ${data.gallery.bookingAddress || ""}`;
        let defaultNote = "";
        if (tenantRes.ok) {
          const tData = await tenantRes.json();
          const tpl = tData.tenant?.emailTemplate;
          if (tpl?.subject) {
            defaultSubject = tpl.subject.replace("{{address}}", data.gallery.bookingAddress || "");
          }
          if (tpl?.body) {
            // Template bodies are authored as plain text (line breaks = real
            // newlines). The note editor renders HTML, where raw "\n" collapses to a
            // single space — that's the "it doesn't new-line where it should" bug.
            // Convert the template to HTML: escape any HTML-significant characters
            // first (so the text renders literally), then turn newlines into <br>.
            defaultNote = toHtmlFromTemplate(tpl.body.replace(/\{\{clientName\}\}/g, data.gallery.clientName || ""));
          }
          if (tData.tenant?.cubiCasaCredentials?.apiKey || tData.tenant?.cubiCasaToken?.accessToken) setCubiCasaConnected(true);
        }
        const clientName = data.gallery.clientName || "there";
        const address    = data.gallery.bookingAddress || "the property";
        const builtDefault = defaultNote || [
          `Hi ${clientName},`,
          `<br><br>`,
          `Your media for <strong>${address}</strong> is ready to view and download!`,
          `<br><br>`,
          `Let me know if you have any questions or need any adjustments.`,
        ].join("");
        setEmailSubject(defaultSubject);
        setEmailNote(builtDefault);

        // Pre-fill "To" with every agent on the listing (primary client + co-listing
        // agents), deduped — not just the single client email. Autocomplete both
        // To and CC against the same list.
        const agents = Array.isArray(data.agents) ? data.agents.filter((a) => a?.email) : [];
        setEmailAgents(agents);
        const toEmails = agents.length
          ? [...new Set(agents.map((a) => a.email))]
          : (data.gallery.clientEmail ? [data.gallery.clientEmail] : []);
        if (toEmails.length) setEmailTo(toEmails);

        // Gallery access settings
        if (data.gallery.agentCanShare !== undefined) setAgentCanShare(data.gallery.agentCanShare);
        if (data.gallery.showPropertyWebsiteLink !== undefined) setShowPropertyWebsiteLink(data.gallery.showPropertyWebsiteLink);

        // Load extras
        if (data.gallery.matterportUrl)    setMatterportUrl(data.gallery.matterportUrl);
        if (data.gallery.matterportHidden) setMatterportHidden(data.gallery.matterportHidden);
        if (data.gallery.videoUrl)         setVideoUrl(data.gallery.videoUrl);
        if (data.gallery.videoUrlHidden)   setVideoUrlHidden(data.gallery.videoUrlHidden);
        if (data.gallery.virtualLinks)     setVirtualLinks(data.gallery.virtualLinks);
        if (data.gallery.floorPlans)       setFloorPlans(data.gallery.floorPlans);
        if (data.gallery.attachedFiles)    setAttachedFiles(data.gallery.attachedFiles);
        if (data.gallery.mlsUrl)           setMlsUrl(data.gallery.mlsUrl);
      }
      if (activityRes.ok) {
        const aData = await activityRes.json();
        setActivity(aData.events || []);
      }
      setLoading(false);
    });
  }, [id]);

  // Optimistically drop "Ready to deliver" the instant the tenant changes anything
  // that goes into the download — a photo, its order, a category, a linked video, a
  // floor plan, an attached file. "Ready" must never linger while the package no
  // longer matches what's on screen. The poll below then reconciles to the true
  // state: back to Ready once the fresh package finishes, or an honest
  // "Preparing delivery…" until it does. Purely a status hint — never blocks edits.
  const invalidateDelivery = useCallback(() => {
    setDeliveryStatus((s) =>
      s && s.ready ? { ...s, ready: false, phase: "building", label: "Preparing delivery…" } : s
    );
  }, []);

  // Poll the delivery-readiness status so the tenant sees it flip to
  // "Ready to deliver" — or away from it — without a manual refresh. It keeps
  // polling even while ready (slower) so a change made elsewhere, or a rebuild
  // finishing, is always reflected. Status-only: never touches gallery/editor state.
  useEffect(() => {
    if (!deliveryStatus) return;
    let cancelled = false;
    const period = deliveryStatus.ready ? 45000 : 12000;
    const t = setInterval(async () => {
      try {
        const token = await auth.currentUser?.getIdToken();
        if (!token) return;
        const res = await fetch(`/api/dashboard/galleries/${id}`, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data.deliveryStatus) setDeliveryStatus(data.deliveryStatus);
      } catch { /* keep polling */ }
    }, period);
    return () => { cancelled = true; clearInterval(t); };
  }, [id, deliveryStatus?.phase, deliveryStatus?.ready]);

  // ─── Upload ──────────────────────────────────────────────────────────────
  async function uploadFiles(files) {
    setUploading(true); setProgress(0);
    const token = await auth.currentUser.getIdToken();
    const total = files.length;
    let done = 0;
    const errors = [];

    for (const file of files) {
      try {
        // Step 1 — get presigned URL
        const urlRes = await fetch("/api/gallery/upload-url", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ fileName: file.name, fileType: file.type, galleryId: id, fileSize: file.size }),
        });
        if (!urlRes.ok) {
          const errData = await urlRes.json().catch(() => ({}));
          const msg = errData.error || `HTTP ${urlRes.status}`;
          errors.push(`${file.name}: ${msg}`);
          continue;
        }
        const { uploadUrl, publicUrl, key, error: urlError } = await urlRes.json();
        if (urlError || !uploadUrl) {
          errors.push(`${file.name}: ${urlError || "No upload URL returned"}`);
          continue;
        }

        // Step 2 — PUT to R2 (no Content-Type header — avoids signing mismatch)
        const putHeaders = {};
        if (file.type) putHeaders["Content-Type"] = file.type;
        const r2Res = await fetch(uploadUrl, { method: "PUT", body: file, headers: putHeaders });
        if (!r2Res.ok) {
          const r2Body = await r2Res.text().catch(() => "");
          errors.push(`${file.name}: R2 storage error ${r2Res.status}${r2Body ? ` — ${r2Body.slice(0, 120)}` : ""}`);
          continue;
        }

        // Step 3 — save to Firestore
        const saveRes = await fetch(`/api/dashboard/galleries/${id}/media`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ publicUrl, key, fileName: file.name, fileType: file.type, size: file.size }),
        });
        if (!saveRes.ok) {
          const saveData = await saveRes.json().catch(() => ({}));
          errors.push(`${file.name}: Save failed (${saveRes.status}) — ${saveData.error || "check auth"}`);
          continue;
        }

        done++;
        setProgress(Math.round((done / total) * 100));
        setGallery((g) => ({
          ...g,
          media: [...(g.media || []), { url: publicUrl, key, fileName: file.name, fileType: file.type }],
        }));
      } catch (err) {
        errors.push(`${file.name}: ${err.message || "Network error"}`);
      }
    }

    setUploading(false);
    if (done > 0) invalidateDelivery();

    if (done > 0 && errors.length === 0) {
      toast(`${done} file${done !== 1 ? "s" : ""} uploaded.`);
    } else if (done > 0 && errors.length > 0) {
      toast(`${done} uploaded, ${errors.length} failed: ${errors[0]}`, "error");
    } else {
      toast(errors[0] || "Upload failed. Check R2 env vars in Vercel.", "error");
    }
  }

  // ─── Drag reorder ─────────────────────────────────────────────────────────
  // Reorder by media KEY (not display index): thumbnails are indexed against
  // the filtered/category view, so we map back to the real gallery.media array
  // by key. This keeps drag-reorder correct even with videos or category tabs.
  const handleDragStart = useCallback((e, key) => { setDragKey(key); e.dataTransfer.effectAllowed = "move"; }, []);
  const handleDragOver  = useCallback((e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }, []);
  const handleDrop      = useCallback(async (e, toKey) => {
    e.preventDefault();
    if (!dragKey) { setDragKey(null); return; }

    // Bulk reorder: a selected thumb was dragged in select mode → move the whole
    // selected block (keeping its current relative order) to the drop position,
    // and persist immediately (the "Save Order" button is hidden in select mode).
    if (selectMode && selectedKeys.size > 0 && selectedKeys.has(dragKey)) {
      setDragKey(null);
      const sel  = selectedKeys;
      const full = [...(gallery?.media || [])];
      const moving = full.filter((m) => sel.has(m.key));
      const rest   = full.filter((m) => !sel.has(m.key));
      const toIdxFull = full.findIndex((m) => m.key === toKey);
      // Insert before the drop target, counting only non-moving items ahead of it.
      let insertAt = rest.length;
      if (toIdxFull !== -1) {
        insertAt = 0;
        for (let j = 0; j < toIdxFull; j++) if (!sel.has(full[j].key)) insertAt++;
      }
      const newList = [...rest.slice(0, insertAt), ...moving, ...rest.slice(insertAt)];
      const changed = newList.some((m, i) => m.key !== full[i]?.key);
      if (changed) {
        await persistOrder(newList);
        toast(`Moved ${moving.length} photo${moving.length > 1 ? "s" : ""}.`);
      }
      return;
    }

    // Single-thumb reorder (existing behavior — still saved via "Save Order").
    if (dragKey === toKey) { setDragKey(null); return; }
    setGallery((g) => {
      const list = [...(g.media || [])];
      const fi = list.findIndex((m) => m.key === dragKey);
      const ti = list.findIndex((m) => m.key === toKey);
      if (fi === -1 || ti === -1) return g;
      const [moved] = list.splice(fi, 1);
      list.splice(ti, 0, moved);
      return { ...g, media: list };
    });
    setDragKey(null);
  }, [dragKey, selectMode, selectedKeys, gallery]);
  const handleDragEnd = useCallback(() => setDragKey(null), []);

  // Mark one photo as the explicit cover. Resolved live everywhere via
  // gallery.coverKey, so this is the one authoritative "this is the cover"
  // action (independent of photo order). Not a package field — no rebuild.
  async function setCover(mediaKey) {
    if (!mediaKey) return;
    setGallery((g) => ({ ...g, coverKey: mediaKey }));
    try {
      const token = await auth.currentUser.getIdToken();
      await fetch(`/api/dashboard/galleries/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ coverKey: mediaKey }),
      });
      toast("Cover photo updated.");
    } catch { toast("Couldn't update the cover. Try again.", "error"); }
  }

  // Persist a new media order right away (used by bulk reorder / move buttons).
  async function persistOrder(list) {
    setGallery((g) => ({ ...g, media: list }));
    invalidateDelivery();
    try {
      const token = await auth.currentUser.getIdToken();
      await fetch(`/api/dashboard/galleries/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ media: list }),
      });
    } catch { toast("Couldn't save the new order. Try again.", "error"); }
  }

  // Jump every selected photo to the front or back of the gallery (keeps order).
  async function moveSelectedTo(position) {
    if (selectedKeys.size === 0) return;
    const sel  = selectedKeys;
    const full = [...(gallery?.media || [])];
    const moving = full.filter((m) => sel.has(m.key));
    const rest   = full.filter((m) => !sel.has(m.key));
    if (moving.length === 0) return;
    const newList = position === "front" ? [...moving, ...rest] : [...rest, ...moving];
    await persistOrder(newList);
    toast(`Moved ${moving.length} photo${moving.length > 1 ? "s" : ""} to ${position === "front" ? "front" : "back"}.`);
  }

  // Auto-scroll while dragging a thumbnail near the top/bottom edge. Browsers
  // suppress mouse-wheel scrolling during a native HTML5 drag, so without this
  // you can't reach photos off-screen while reordering.
  useEffect(() => {
    const EDGE = 90, SPEED = 20;
    function onWindowDragOver(e) {
      const h = window.innerHeight;
      if (e.clientY < EDGE)          window.scrollBy(0, -SPEED);
      else if (e.clientY > h - EDGE) window.scrollBy(0, SPEED);
    }
    window.addEventListener("dragover", onWindowDragOver);
    return () => window.removeEventListener("dragover", onWindowDragOver);
  }, []);

  async function saveOrder() {
    setSavingOrder(true);
    invalidateDelivery();
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/galleries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ media: gallery.media }),
    });
    setSavingOrder(false);
    toast("Order saved.");
  }

  // ─── Category helpers ─────────────────────────────────────────────────────
  function getMediaCategory(key) {
    for (const [cat, keys] of Object.entries(categories)) {
      if (keys.includes(key)) return cat;
    }
    return null;
  }

  async function assignCategory(mediaKey, catName) {
    const next = {};
    for (const [cat, keys] of Object.entries(categories)) {
      next[cat] = keys.filter((k) => k !== mediaKey);
    }
    if (catName) {
      next[catName] = [...(next[catName] || []), mediaKey];
    }
    setCategories(next);
    invalidateDelivery();
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/galleries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ categories: next, categoryOrder: Object.keys(next) }),
    });
  }

  // ─── Bulk selection helpers ───────────────────────────────────────────────
  function toggleSelect(key) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function handleSelectWithShift(key, idx, e) {
    if (e?.shiftKey && lastSelectedIdxRef.current !== null) {
      const start = Math.min(lastSelectedIdxRef.current, idx);
      const end   = Math.max(lastSelectedIdxRef.current, idx);
      const rangeKeys = [];
      for (let i = start; i <= end; i++) {
        const k = displayImages[i]?.key;
        if (k) rangeKeys.push(k);
      }
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        rangeKeys.forEach((k) => next.add(k));
        return next;
      });
      if (bulkCatTarget && rangeKeys.length > 0) applyKeysToCategory(rangeKeys, bulkCatTarget);
    } else {
      const adding = !selectedKeys.has(key);
      toggleSelect(key);
      lastSelectedIdxRef.current = idx;
      if (bulkCatTarget && adding) applyKeysToCategory([key], bulkCatTarget);
    }
  }

  function selectAll() {
    setSelectedKeys(new Set(displayImages.map((m) => m.key).filter(Boolean)));
  }

  function clearSelection() {
    setSelectedKeys(new Set());
    setBulkCatTarget("");
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedKeys(new Set());
    setBulkCatTarget("");
    lastSelectedIdxRef.current = null;
  }

  async function deleteMedia(keys) {
    if (!keys || keys.length === 0) return;
    const confirmed = window.confirm(`Delete ${keys.length} photo${keys.length !== 1 ? "s" : ""}? This cannot be undone.`);
    if (!confirmed) return;
    setDeleting(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/dashboard/galleries/${id}/media`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ keys }),
      });
      if (res.ok) {
        invalidateDelivery();
        const keySet = new Set(keys);
        setGallery((g) => ({ ...g, media: (g.media || []).filter((m) => !keySet.has(m.key)) }));
        setSelectedKeys((prev) => { const next = new Set(prev); keys.forEach((k) => next.delete(k)); return next; });
        // Strip the deleted keys from every category so counts stay accurate.
        setCategories((prev) => {
          const next = {};
          let changed = false;
          for (const [cat, ks] of Object.entries(prev)) {
            const filtered = (ks || []).filter((k) => !keySet.has(k));
            if (filtered.length !== (ks || []).length) changed = true;
            next[cat] = filtered;
          }
          if (changed) {
            auth.currentUser?.getIdToken().then((tok) =>
              fetch(`/api/dashboard/galleries/${id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
                body: JSON.stringify({ categories: next, categoryOrder: Object.keys(next) }),
              }).catch(() => {})
            );
          }
          return next;
        });
        toast(`Deleted ${keys.length} item${keys.length !== 1 ? "s" : ""}.`);
      } else {
        const d = await res.json();
        toast(d.error || "Delete failed.", "error");
      }
    } catch {
      toast("Delete failed.", "error");
    } finally {
      setDeleting(false);
    }
  }

  async function toggleHideMedia(key) {
    invalidateDelivery();
    let updatedMedia;
    setGallery((g) => {
      updatedMedia = (g.media || []).map((m) =>
        m.key === key ? { ...m, hidden: !m.hidden } : m
      );
      return { ...g, media: updatedMedia };
    });
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/galleries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ media: updatedMedia }),
    });
  }

  async function applyBulkCategory(catOverride) {
    const cat = catOverride || bulkCatTarget;
    if (!cat) return;
    const next = {};
    for (const [c, keys] of Object.entries(categories)) {
      next[c] = keys.filter((k) => !selectedKeys.has(k));
    }
    next[cat] = [...(next[cat] || []), ...Array.from(selectedKeys)];
    setCategories(next);
    invalidateDelivery();
    clearSelection();
    toast(`Assigned ${selectedKeys.size} photos to "${cat}".`);
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/galleries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ categories: next, categoryOrder: Object.keys(next) }),
    });
  }

  async function applyKeysToCategory(keysToAssign, cat) {
    if (!cat || !keysToAssign.length) return;
    const keySet = new Set(keysToAssign);
    const next = {};
    for (const [c, ks] of Object.entries(categories)) {
      next[c] = ks.filter((k) => !keySet.has(k));
    }
    next[cat] = [...new Set([...(next[cat] || []), ...keysToAssign])];
    setCategories(next);
    invalidateDelivery();
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/galleries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ categories: next, categoryOrder: Object.keys(next) }),
    });
  }

  function addCategory() {
    const name = newCatName.trim();
    if (!name || categories[name]) return;
    setCategories((prev) => ({ ...prev, [name]: [] }));
    setNewCatName("");
  }

  function deleteCategory(cat) {
    setCategories((prev) => {
      const next = { ...prev };
      delete next[cat];
      return next;
    });
  }

  // Reorder category folders. Object key order drives both the on-screen tabs
  // and the delivered ZIP folder order, so we rebuild the object with the keys
  // swapped. dir: -1 = up, +1 = down.
  function moveCategory(cat, dir) {
    setCategories((prev) => {
      const keys = Object.keys(prev);
      const i = keys.indexOf(cat);
      const j = i + dir;
      if (i === -1 || j < 0 || j >= keys.length) return prev;
      [keys[i], keys[j]] = [keys[j], keys[i]];
      const next = {};
      for (const k of keys) next[k] = prev[k];
      return next;
    });
  }

  // Toggle whether a category is shown on the public property website.
  // Persists immediately so the change sticks even without opening "Save".
  async function toggleWebsiteHidden(cat) {
    const next = websiteHiddenCats.includes(cat)
      ? websiteHiddenCats.filter((c) => c !== cat)
      : [...websiteHiddenCats, cat];
    setWebsiteHiddenCats(next);
    setGallery((g) => ({ ...g, websiteHiddenCategories: next }));
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/galleries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ websiteHiddenCategories: next }),
    });
  }

  async function saveCategories() {
    setSavingCats(true);
    invalidateDelivery();
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/galleries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ categories, categoryOrder: Object.keys(categories), websiteHiddenCategories: websiteHiddenCats }),
    });
    setSavingCats(false);
    setGallery((g) => ({ ...g, categories, categoryOrder: Object.keys(categories), websiteHiddenCategories: websiteHiddenCats }));
    toast("Categories saved.");
    setShowCatPanel(false);
  }

  // ─── Deliver ──────────────────────────────────────────────────────────────
  async function deliverGallery() {
    if (emailTo.length === 0) { toast("Add at least one recipient.", "error"); return; }
    if (deliveryMode === "later" && !scheduledAt) { toast("Pick a date and time.", "error"); return; }
    if (deliveryMode === "later" && new Date(scheduledAt) <= new Date()) {
      toast("Scheduled time must be in the future.", "error"); return;
    }
    setDelivering(true);
    const token = await auth.currentUser.getIdToken();
    const body  = {
      subject:      emailSubject,
      note:         emailNote,
      to:           emailTo,
      cc:           emailCc,
      agentCanShare,
      ...(deliveryMode === "later" ? { scheduledAt: new Date(scheduledAt).toISOString() } : {}),
    };
    const res = await fetch(`/api/dashboard/galleries/${id}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    setDelivering(false); setShowDeliver(false);
    if (res.ok) {
      // Record all recipient emails as authorized viewers
      const allRecipients = [...new Set([...emailTo, ...emailCc])];
      const updatedEmails = [...new Set([...(gallery.authorizedEmails || []), ...allRecipients])];
      setGallery((g) => ({
        ...g,
        authorizedEmails: updatedEmails,
        agentCanShare,
        ...(deliveryMode === "later"
          ? { scheduledDelivery: { scheduledAt: new Date(scheduledAt), status: "pending" } }
          : { delivered: true, scheduledDelivery: null }),
      }));
      if (deliveryMode === "later") {
        toast(`Delivery scheduled for ${new Date(scheduledAt).toLocaleString()}.`);
      } else {
        toast("Gallery delivered.");
      }
    } else {
      toast("Failed — check settings and try again.", "error");
    }
  }

  async function cancelScheduledDelivery() {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`/api/dashboard/galleries/${id}/send`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      toast("Scheduled delivery cancelled.");
      setGallery((g) => ({ ...g, scheduledDelivery: null }));
    } else {
      toast("Failed to cancel.", "error");
    }
  }

  async function retryScheduledDelivery() {
    const token = await auth.currentUser.getIdToken();
    const res = await fetch(`/api/dashboard/galleries/${id}/send`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      toast("Delivery queued for retry — will send within 15 minutes.");
      setGallery((g) => ({
        ...g,
        scheduledDelivery: { ...g.scheduledDelivery, status: "pending", scheduledAt: new Date(data.retryAt) },
      }));
    } else {
      toast("Failed to retry.", "error");
    }
  }

  async function toggleUnlock() {
    const newVal = !gallery.unlocked;
    // Guard the unlock direction — it's easy to assume you must "unlock" before
    // sending, but delivery handles access on its own and unlocking hands over
    // full-resolution downloads even if the client hasn't paid.
    if (newVal) {
      const ok = window.confirm(
        "Unlock downloads for this gallery?\n\n" +
        "You do NOT need to unlock before sending — delivering the gallery lets the client pay to unlock automatically.\n\n" +
        "Unlocking now makes full-resolution downloads available immediately, even if the balance hasn't been paid. Only do this if you've collected payment another way or are intentionally giving free access."
      );
      if (!ok) return;
    }
    invalidateDelivery();
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/galleries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ unlocked: newVal }),
    });
    setGallery((g) => ({ ...g, unlocked: newVal }));
  }

  async function saveExtras(overrides = {}) {
    setSavingExtras(true);
    invalidateDelivery();
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/dashboard/galleries/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ matterportUrl, matterportHidden, videoUrl, videoUrlHidden, virtualLinks, floorPlans, attachedFiles, mlsUrl, ...overrides }),
      });
      if (res.ok) toast("Saved.");
      else toast("Failed to save.", "error");
    } catch (err) {
      console.error("saveExtras error:", err);
      toast("Failed to save.", "error");
    } finally {
      setSavingExtras(false);
    }
  }

  async function saveMatterport() {
    setSavingMatterport(true);
    invalidateDelivery();
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/dashboard/galleries/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ matterportUrl, matterportHidden }),
      });
      if (res.ok) {
        setGallery((g) => ({ ...g, matterportUrl, matterportHidden }));
        toast("3D tour link saved.");
      } else toast("Failed to save.", "error");
    } catch (err) {
      console.error("saveMatterport error:", err);
      toast("Failed to save.", "error");
    } finally {
      setSavingMatterport(false);
    }
  }

  async function fetchCubiCasaOrders() {
    setCubiCasaLoading(true);
    setCubiCasaError(null);
    try {
      const token = await auth.currentUser.getIdToken();
      const res   = await fetch("/api/dashboard/cubicasa/orders", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Error ${res.status}`);
      }
      setCubiCasaOrders(Array.isArray(data) ? data : (data.orders || data.data || []));
    } catch (e) {
      setCubiCasaError(e.message);
    } finally {
      setCubiCasaLoading(false);
    }
  }

  async function disconnectCubiCasa() {
    const token = await auth.currentUser.getIdToken();
    await fetch("/api/dashboard/cubicasa/connect", {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    setCubiCasaConnected(false);
    setCubiCasaOrders(null);
    setCubiCasaEmail("");
    setCubiCasaApiKey("");
  }

  async function connectCubiCasa(e) {
    e.preventDefault();
    if (!cubiCasaEmail.trim() || !cubiCasaApiKey.trim()) return;
    setCubiCasaSaving(true);
    setCubiCasaError(null);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch("/api/dashboard/cubicasa/connect", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ email: cubiCasaEmail.trim(), apiKey: cubiCasaApiKey.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to connect");
      setCubiCasaConnected(true);
      setCubiCasaEmail("");
      setCubiCasaApiKey("");
    } catch (err) {
      setCubiCasaError(err.message);
    } finally {
      setCubiCasaSaving(false);
    }
  }

  async function syncCubiCasaOrder(order, variant) {
    const key = order.id + "_" + variant;
    setSyncingOrder(key);
    try {
      const fileUrl =
        variant === "dimensions" ? (order.floorPlanWithDimensionsUrl || order.dimensions_url || order.files?.find((f) => f.type?.includes("dimension"))?.url)
        : variant === "all"      ? (order.floorPlanUrl || order.image_url || order.files?.[0]?.url)
        :                          (order.floorPlanUrl || order.image_url || order.files?.[0]?.url);
      if (!fileUrl) throw new Error("No floor plan URL found for this order");
      const proxyRes = await fetch(`/api/dashboard/cubicasa/proxy?url=${encodeURIComponent(fileUrl)}`);
      if (!proxyRes.ok) throw new Error("Failed to download floor plan from CubiCasa");
      const blob = await proxyRes.blob();
      const ext  = blob.type?.includes("pdf") ? ".pdf" : ".png";
      const label = variant === "dimensions" ? " (With Dimensions)" : "";
      const file  = new File([blob], `${order.address || "Floor Plan"}${label}${ext}`, { type: blob.type || "image/png" });
      await uploadFloorPlans([file]);
      toast(`Floor plan synced from CubiCasa`);
    } catch (e) {
      toast("Sync failed: " + e.message, "error");
    } finally {
      setSyncingOrder(null);
    }
  }

  async function saveVideo(overrideHidden) {
    // Allow callers (e.g. the hide/show toggle) to pass the new hidden value
    // explicitly, since setVideoUrlHidden() state hasn't flushed yet.
    const hiddenToSave = typeof overrideHidden === "boolean" ? overrideHidden : videoUrlHidden;
    setSavingVideo(true);
    try {
      const token = await auth.currentUser.getIdToken();
      const res = await fetch(`/api/dashboard/galleries/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ videoUrl, videoUrlHidden: hiddenToSave }),
      });
      if (res.ok) {
        setGallery((g) => ({ ...g, videoUrl, videoUrlHidden: hiddenToSave }));
        toast("Video tour link saved.");
      } else toast("Failed to save.", "error");
    } catch (err) {
      console.error("saveVideo error:", err);
      toast("Failed to save.", "error");
    } finally {
      setSavingVideo(false);
    }
  }

  async function uploadToR2(file, subfolder) {
    const token = await auth.currentUser.getIdToken();
    const urlRes = await fetch("/api/gallery/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fileName: `${subfolder}/${file.name}`, fileType: file.type, galleryId: id }),
    });
    if (!urlRes.ok) { const d = await urlRes.json(); throw new Error(d.error || "Failed to get upload URL"); }
    const { uploadUrl, publicUrl, key } = await urlRes.json();
    const putHeaders = {};
    if (file.type) putHeaders["Content-Type"] = file.type;
    const r2Res = await fetch(uploadUrl, { method: "PUT", body: file, headers: putHeaders });
    if (!r2Res.ok) throw new Error(`R2 upload failed: ${r2Res.status}`);
    return { publicUrl, key, fileName: file.name, fileType: file.type };
  }

  async function uploadFloorPlans(files) {
    setUploadingFloor(true);
    const results = [];
    for (const file of files) {
      try {
        const result = await uploadToR2(file, "floorplans");
        results.push(result);
      } catch (err) {
        toast(`Floor plan upload failed: ${err.message}`, "error");
      }
    }
    const updated = [...floorPlans, ...results];
    setFloorPlans(updated);
    setUploadingFloor(false);
    // Auto-save
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/galleries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ floorPlans: updated }),
    });
    if (results.length) toast(`${results.length} floor plan${results.length !== 1 ? "s" : ""} added.`);
  }

  async function uploadAttachedFile(files) {
    setUploadingFile(true);
    const results = [];
    for (const file of files) {
      try {
        const result = await uploadToR2(file, "attachments");
        results.push(result);
      } catch (err) {
        toast(`File upload failed: ${err.message}`, "error");
      }
    }
    const updated = [...attachedFiles, ...results];
    setAttachedFiles(updated);
    setUploadingFile(false);
    const token = await auth.currentUser.getIdToken();
    await fetch(`/api/dashboard/galleries/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ attachedFiles: updated }),
    });
    if (results.length) toast(`${results.length} file${results.length !== 1 ? "s" : ""} attached.`);
  }

  function addVirtualLink() {
    if (!newLinkUrl) return;
    const label = newLinkLabel.trim() || "Virtual Tour";
    const url   = newLinkUrl.startsWith("http") ? newLinkUrl : `https://${newLinkUrl}`;
    setVirtualLinks((prev) => [...prev, { label, url }]);
    setNewLinkLabel(""); setNewLinkUrl("");
  }

  if (loading) return (
    <div className="p-8 flex justify-center">
      <div className="w-5 h-5 border-2 border-[#3486cf]/30 border-t-[#3486cf] rounded-full animate-spin" />
    </div>
  );
  if (!gallery) return <div className="p-8 text-gray-500">Gallery not found.</div>;

  const allMedia   = gallery.media || [];
  const images     = allMedia.filter((m) => !m.fileType?.startsWith("video/"));
  const videos     = allMedia.filter((m) =>  m.fileType?.startsWith("video/"));
  // Cover = the owner's explicit pick (coverKey) when it still points at a real
  // photo, otherwise the first photo in saved order. Mirrors lib/galleryCover.js
  // so the hero here matches the cover shown everywhere else.
  const coverMedia = (gallery.coverKey && images.find((m) => m.key === gallery.coverKey)) || images[0] || null;
  const coverImg   = coverMedia?.url || null;
  const catNames   = Object.keys(categories);
  const galleryUrl = gallery.accessToken
    ? `${APP_URL}/${gallery.tenantSlug || ""}/gallery/${gallery.accessToken}`
    : null;

  // Determine what images (photos only) to show in current tab
  let displayImages = images;
  if (activeTab !== "all") {
    const catKeys = categories[activeTab] || [];
    displayImages = images.filter((m) => catKeys.includes(m.key));
  }

  // Which media area is visible. "all" reveals every section at once.
  const show = (a) => activeArea === "all" || activeArea === a;

  return (
    <div>
      {/* ── Compact gallery header ──────────────────────────────────────── */}
      <div className="px-6 pt-4 pb-1">
        {/* Row 1 — back link + live status */}
        <div className="flex items-center justify-between gap-2 mb-2.5">
          {gallery?.bookingId ? (
            <Link href={`/dashboard/listings/${gallery.bookingId}`}
              className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-[#3486cf] transition-colors font-medium">
              <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7"/></svg>
              Back to listing
            </Link>
          ) : (
            <Link href="/dashboard/galleries"
              className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-[#3486cf] transition-colors font-medium">
              <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7"/></svg>
              All galleries
            </Link>
          )}
          <span className={`flex-shrink-0 text-[11px] px-2.5 py-0.5 rounded-full font-medium ${
            gallery.delivered ? "bg-green-100 text-green-700" :
            gallery.unlocked  ? "bg-blue-100 text-blue-700" : "bg-amber-100 text-amber-700"
          }`}>
            {gallery.delivered ? "Delivered" : gallery.unlocked ? "Unlocked" : "Draft"}
          </span>
        </div>

        {/* Row 2 — property identity + grouped controls */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            {coverImg && (
              <img src={coverImg} alt="" className="w-12 h-9 rounded-md object-cover flex-shrink-0 border border-gray-200" />
            )}
            <div className="min-w-0">
              <h1 className="font-display text-[#0F172A] text-base leading-tight truncate">{gallery.bookingAddress || "Gallery"}</h1>
              <p className="text-gray-400 text-[11px] mt-0.5">
                {images.length} photo{images.length !== 1 ? "s" : ""}
                {videos.length > 0 && ` · ${videos.length} video${videos.length !== 1 ? "s" : ""}`}
              </p>
            </div>
          </div>

          {/* Secondary controls — access & download lock (primary actions live
              in the gallery management toolbar below the header) */}
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            <button ref={accessBtnRef} onClick={() => setShowAccessPanel((v) => !v)}
              className={`btn-outline text-xs px-2.5 py-1.5 inline-flex items-center gap-1 ${showAccessPanel ? "ring-1 ring-[#3486cf]/40 text-[#3486cf]" : ""}`}
              title="Recipients & resharing" aria-haspopup="dialog" aria-expanded={showAccessPanel}>
              <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-1.13a4 4 0 10-4-4 4 4 0 004 4zm6 0a4 4 0 00-3-6.87"/></svg>
              Access{(gallery.authorizedEmails || []).length > 0 ? ` (${(gallery.authorizedEmails || []).length})` : ""}
            </button>
            <button onClick={toggleUnlock} className="btn-outline text-xs px-2.5 py-1.5"
              title={gallery.unlocked
                ? "Downloads are unlocked — the client can download full-resolution files without paying. Click to re-lock."
                : "Locked: the client pays to unlock downloads. You don't need to unlock to send — delivery handles that automatically. Only unlock to grant free/offline-paid access."}>
              {gallery.unlocked ? "🔓 Unlocked" : "🔒 Locked"}
            </button>
          </div>
        </div>
      </div>

      <div className="pt-4 pb-6">

        {/* Gallery access — popover anchored to the header Access button */}
        <AnchoredPopover open={showAccessPanel} anchorRef={accessBtnRef} onClose={() => setShowAccessPanel(false)} width={340} align="right">
            <div className="bg-white rounded-xl shadow-lg border border-gray-100 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-[#0F172A]">Gallery access</p>
                {gallery.agentCanShare !== false && (
                  <span className="px-1.5 py-0.5 bg-[#3486cf]/10 text-[#3486cf] rounded text-[11px]">resharing on</span>
                )}
              </div>
              {/* Authorized recipients */}
              <div>
                <p className="text-xs text-gray-400 mb-2">Recipients with gallery access</p>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {(gallery.authorizedEmails || []).length === 0
                    ? <span className="text-xs text-gray-300 italic">No additional recipients — delivery adds them automatically.</span>
                    : (gallery.authorizedEmails || []).map((email) => (
                      <span key={email} className="inline-flex items-center gap-1 bg-[#3486cf]/8 text-[#3486cf] text-xs px-2.5 py-1 rounded-full">
                        {email}
                        <button
                          onClick={async () => {
                            const updated = (gallery.authorizedEmails || []).filter((e) => e !== email);
                            setGallery((g) => ({ ...g, authorizedEmails: updated }));
                            const token = await auth.currentUser.getIdToken();
                            await fetch(`/api/dashboard/galleries/${id}`, {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                              body: JSON.stringify({ authorizedEmails: updated }),
                            });
                          }}
                          className="hover:text-red-500 text-[#3486cf]/50 leading-none ml-0.5 text-sm">&times;</button>
                      </span>
                    ))
                  }
                </div>
                <input
                  type="email"
                  value={extraAccessEmail}
                  onChange={(e) => setExtraAccessEmail(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === "Enter" && extraAccessEmail.includes("@")) {
                      const updated = [...new Set([...(gallery.authorizedEmails || []), extraAccessEmail.trim()])];
                      setGallery((g) => ({ ...g, authorizedEmails: updated }));
                      setExtraAccessEmail("");
                      const token = await auth.currentUser.getIdToken();
                      await fetch(`/api/dashboard/galleries/${id}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                        body: JSON.stringify({ authorizedEmails: updated }),
                      });
                    }
                  }}
                  placeholder="Add email and press Enter"
                  className="input-field w-full text-sm py-1.5"
                />
              </div>

              {/* Resharing permission */}
              <div className="flex items-center justify-between pt-2 border-t border-gray-100">
                <div>
                  <p className="text-xs font-medium text-[#0F172A]">Allow client to reshare</p>
                  <p className="text-xs text-gray-400">Client can forward gallery link to others</p>
                </div>
                <button
                  onClick={async () => {
                    const newVal = !gallery.agentCanShare;
                    setGallery((g) => ({ ...g, agentCanShare: newVal }));
                    setAgentCanShare(newVal);
                    const token = await auth.currentUser.getIdToken();
                    await fetch(`/api/dashboard/galleries/${id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                      body: JSON.stringify({ agentCanShare: newVal }),
                    });
                  }}
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 ${gallery.agentCanShare !== false ? "bg-[#3486cf]" : "bg-gray-300"}`}>
                  <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${gallery.agentCanShare !== false ? "translate-x-4" : "translate-x-0.5"}`} />
                </button>
              </div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[#0F172A]">Show property website link in gallery</p>
                  <p className="text-xs text-gray-400">Displays a "View Listing" button when a property website is published</p>
                </div>
                <button
                  onClick={async () => {
                    const newVal = !showPropertyWebsiteLink;
                    setShowPropertyWebsiteLink(newVal);
                    setGallery((g) => ({ ...g, showPropertyWebsiteLink: newVal }));
                    const token = await auth.currentUser.getIdToken();
                    await fetch(`/api/dashboard/galleries/${id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                      body: JSON.stringify({ showPropertyWebsiteLink: newVal }),
                    });
                  }}
                  className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 ${showPropertyWebsiteLink ? "bg-[#3486cf]" : "bg-gray-300"}`}>
                  <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${showPropertyWebsiteLink ? "translate-x-4" : "translate-x-0.5"}`} />
                </button>
              </div>
            </div>
        </AnchoredPopover>

        {/* Scheduled delivery banner */}
        {gallery.scheduledDelivery && ["pending", "processing", "error"].includes(gallery.scheduledDelivery.status) && (() => {
          const status = gallery.scheduledDelivery.status;
          const ts = gallery.scheduledDelivery.scheduledAt;
          const d = ts?.toDate?.() ?? (ts?._seconds ? new Date(ts._seconds * 1000) : new Date(ts));
          const timeStr = isNaN(d?.getTime()) ? null : d.toLocaleString("en-US", {
            month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
          });
          const isPending    = status === "pending";
          const isProcessing = status === "processing";
          const isError      = status === "error";
          const bg     = isError ? "bg-red-50 border-red-200"   : isProcessing ? "bg-amber-50 border-amber-200" : "bg-blue-50 border-blue-200";
          const title  = isError ? "text-red-900"               : isProcessing ? "text-amber-900"               : "text-blue-900";
          const sub    = isError ? "text-red-600"               : isProcessing ? "text-amber-600"               : "text-blue-600";
          return (
            <div className={`mx-6 mb-4 flex items-center justify-between border rounded-lg px-4 py-3 ${bg}`}>
              <div>
                {isProcessing && (
                  <p className={`text-sm font-medium ${title}`}>Sending now…</p>
                )}
                {isPending && (
                  <p className={`text-sm font-medium ${title}`}>
                    Scheduled for {timeStr ?? "—"}
                  </p>
                )}
                {isError && (
                  <p className={`text-sm font-medium ${title}`}>
                    Delivery failed{timeStr ? ` — was scheduled for ${timeStr}` : ""}
                  </p>
                )}
                <p className={`text-xs mt-0.5 ${sub}`}>
                  {isProcessing && "This delivery is being processed — refresh in a moment."}
                  {isPending    && "Email will send automatically at the scheduled time."}
                  {isError      && "An error occurred. Retry to attempt delivery again within 15 min."}
                </p>
              </div>
              <div className="flex gap-2">
                {isPending && (
                  <button onClick={() => {
                    const raw = gallery.scheduledDelivery.scheduledAt;
                    const d = raw?.toDate?.() ?? (raw?._seconds ? new Date(raw._seconds * 1000) : new Date(raw));
                    if (d && !isNaN(d.getTime())) {
                      const p = (n) => String(n).padStart(2, "0");
                      setScheduledAt(`${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`);
                    }
                    setDeliveryMode("later");
                    setShowDeliver(true);
                  }} className="text-xs font-medium text-blue-700 hover:underline">Edit</button>
                )}
                {isError && (
                  <button onClick={retryScheduledDelivery}
                    className="text-xs font-medium text-amber-700 hover:underline">Retry</button>
                )}
                {!isProcessing && (
                  <button onClick={cancelScheduledDelivery}
                    className={`text-xs font-medium hover:underline ${isError ? "text-red-600" : "text-red-500"}`}>Cancel</button>
                )}
              </div>
            </div>
          );
        })()}

        {/* ── Gallery management toolbar — primary actions grouped together ── */}
        <div className="flex items-center justify-end gap-2 mb-3 mx-6 flex-wrap">
          {deliveryStatus && (
            <span
              title={deliveryStatus.ready
                ? "This delivery is fully prepared — the agent's download is ready to go."
                : "We're preparing this delivery. It'll be ready shortly — no action needed."}
              className={`inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-full font-medium mr-auto ${
                deliveryStatus.ready ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
              }`}>
              {deliveryStatus.ready ? (
                <svg width="11" height="11" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
              ) : (
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              )}
              {deliveryStatus.ready ? "Ready to deliver" : (deliveryStatus.label || "Preparing delivery…")}
            </span>
          )}
          <button onClick={() => setShowUpload(true)}
            className="btn-outline text-sm px-4 py-2 flex-shrink-0 whitespace-nowrap min-h-[44px] inline-flex items-center gap-1.5">
            <svg width="15" height="15" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v12m0-12l-4 4m4-4l4 4M4 17v1a2 2 0 002 2h12a2 2 0 002-2v-1"/></svg>
            Upload Media
          </button>
          <button onClick={() => { setDeliveryMode("now"); setScheduledAt(""); setShowDeliver(true); }}
            className="btn-primary text-sm px-4 py-2 flex-shrink-0 whitespace-nowrap min-h-[44px]">
            {gallery.delivered ? "Re-Deliver to Client" : "Deliver to Client"}
          </button>
        </div>

        {/* ── Media navigation (seven areas) — single row on desktop, 2-row grid on mobile ── */}
        <div className="mx-6 mb-3">
          <div className="grid grid-cols-4 gap-1.5 md:flex md:flex-nowrap md:gap-1 md:p-1 md:bg-gray-50 md:rounded-xl md:border md:border-gray-100">
            {MEDIA_AREAS.map((a) => {
              const count = a.count ? a.count({ images, videos, floorPlans, attachedFiles, matterportUrl, videoUrl, activity }) : null;
              const active = activeArea === a.id;
              return (
                <button key={a.id} onClick={() => setActiveArea(a.id)}
                  aria-pressed={active}
                  className={`min-h-[56px] md:min-h-0 flex flex-col md:flex-row items-center justify-center md:justify-center gap-0.5 md:gap-1.5 px-1.5 md:px-2.5 py-2 rounded-lg border md:border-0 transition-colors md:flex-1 min-w-0 ${
                    active
                      ? "bg-[#3486cf]/10 text-[#3486cf] border-[#3486cf]/30 md:bg-[#3486cf]/10"
                      : "text-gray-500 border-transparent hover:text-gray-700 hover:bg-gray-50 md:hover:bg-white"
                  }`}>
                  <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" className="flex-shrink-0 md:w-4 md:h-4">
                    {a.icon}
                  </svg>
                  <span className="text-[11px] md:text-sm font-medium leading-tight text-center md:whitespace-nowrap md:truncate">{a.label}</span>
                  {count != null && count > 0 && (
                    <span className={`text-[10px] md:text-[11px] font-semibold leading-none px-1.5 py-0.5 rounded-full flex-shrink-0 ${
                      active ? "bg-[#3486cf]/20 text-[#3486cf]" : "bg-gray-200 text-gray-500"
                    }`}>{count}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* ── Photos ──────────────────────────────────────────────────────── */}
        {show("photos") && (
        <div className="card shadow-card mb-4 mx-6">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-7 h-7 rounded-xl bg-[#3486cf]/8 flex items-center justify-center flex-shrink-0">
              <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" className="text-[#3486cf]">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M4 6h16v12H4V6z" />
              </svg>
            </div>
            <div>
              <p className="text-sm font-semibold text-[#0F172A]">Photos{images.length > 0 ? ` (${images.length})` : ""}</p>
            </div>
          </div>

        {/* Tabs — photos only; videos have their own section below */}
        {images.length > 0 && (
          <>
            <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
              {/* Compact segmented control: All Photos + each custom category */}
              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-gray-100 rounded-lg">
                {[
                  { id: "all",    label: `All Photos (${images.length})` },
                  // Count only photos that STILL exist — a category array can hold
                  // keys for photos that were later deleted, which inflated the count.
                  ...catNames.map((c) => {
                    const keys = new Set(categories[c] || []);
                    return { id: c, label: `${c} (${images.filter((m) => keys.has(m.key)).length})` };
                  }),
                ].map((t) => (
                  <button key={t.id} onClick={() => setActiveTab(t.id)}
                    className={`px-3 py-1.5 text-sm font-medium rounded-md whitespace-nowrap transition-colors ${
                      activeTab === t.id ? "bg-white text-[#3486cf] shadow-sm" : "text-gray-500 hover:text-gray-700"
                    }`}>
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {/* Categories manager — governs photo categories only, so it lives in the Photos toolbar */}
                {!selectMode && (
                  <button onClick={async () => {
                    setShowCatPanel(true);
                    if (pastCatNames.length === 0) {
                      const token = await auth.currentUser?.getIdToken();
                      const res = await fetch("/api/dashboard/galleries/category-names", { headers: { Authorization: `Bearer ${token}` } });
                      if (res.ok) { const d = await res.json(); setPastCatNames(d.names || []); }
                    }
                  }} className="text-xs btn-outline px-3 py-1 inline-flex items-center gap-1">
                    <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" strokeLinejoin="round" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/></svg>
                    Categories{catNames.length > 0 ? ` (${catNames.length})` : ""}
                  </button>
                )}
                {!selectMode && (
                  <button onClick={saveOrder} disabled={savingOrder} className="text-xs btn-outline px-3 py-1">
                    {savingOrder ? "Saving…" : "Save Order"}
                  </button>
                )}
                <button
                  onClick={() => selectMode ? exitSelectMode() : setSelectMode(true)}
                  className={`text-xs px-3 py-1 rounded-xl border font-medium transition-colors ${
                    selectMode
                      ? "border-[#3486cf] bg-[#3486cf] text-white"
                      : "border-gray-200 text-gray-500 hover:border-[#3486cf]/40 hover:text-[#3486cf]"
                  }`}>
                  {selectMode ? "Done" : "Select"}
                </button>
              </div>
            </div>

                {/* Bulk selection toolbar */}
                {(selectMode || selectedKeys.size > 0) && (
                  <div className="flex items-center gap-3 bg-[#3486cf]/5 border border-[#3486cf]/20 rounded-xl px-3 py-2 mb-3 flex-wrap">
                    <span className="text-sm font-semibold text-[#3486cf]">
                      {selectedKeys.size > 0 ? `${selectedKeys.size} selected` : "Tap photos to select"}
                    </span>
                    {catNames.length > 0 && (
                      bulkCatTarget ? (
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs text-[#3486cf] font-medium">
                            → <strong>{bulkCatTarget}</strong>
                          </span>
                          {selectedKeys.size > 0 && (
                            <button
                              onClick={() => applyBulkCategory(bulkCatTarget)}
                              className="text-xs px-2 py-1 rounded border border-[#3486cf]/30 text-[#3486cf] hover:bg-[#3486cf]/5"
                            >
                              Apply to all
                            </button>
                          )}
                          <button
                            onClick={() => setBulkCatTarget("")}
                            className="text-xs text-gray-400 hover:text-gray-600 px-1"
                            title="Clear category target"
                          >
                            ×
                          </button>
                        </div>
                      ) : (
                        <select
                          value=""
                          onChange={(e) => { const cat = e.target.value; if (cat) setBulkCatTarget(cat); }}
                          className="text-xs input-field py-1 flex-1 max-w-xs"
                        >
                          <option value="">Assign to category…</option>
                          {catNames.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                      )
                    )}
                    {selectedKeys.size > 0 && (
                      <>
                        <button onClick={selectAll} className="text-xs text-[#3486cf] border border-[#3486cf]/20 px-2 py-1 rounded hover:bg-[#3486cf]/5">
                          Select all
                        </button>
                        {/* Bulk reorder */}
                        <span className="text-xs text-gray-400 hidden sm:inline">· drag a selected photo to reposition, or</span>
                        <button onClick={() => moveSelectedTo("front")} className="text-xs text-[#3486cf] border border-[#3486cf]/20 px-2 py-1 rounded hover:bg-[#3486cf]/5">
                          Move to front
                        </button>
                        <button onClick={() => moveSelectedTo("back")} className="text-xs text-[#3486cf] border border-[#3486cf]/20 px-2 py-1 rounded hover:bg-[#3486cf]/5">
                          Move to back
                        </button>
                        <button
                          onClick={() => deleteMedia(Array.from(selectedKeys))}
                          disabled={deleting}
                          className="text-xs text-red-600 border border-red-200 px-2 py-1 rounded hover:bg-red-50 disabled:opacity-50">
                          {deleting ? "Deleting…" : `Delete (${selectedKeys.size})`}
                        </button>
                        <button onClick={clearSelection} className="text-xs text-gray-500 hover:text-gray-700">
                          Deselect all
                        </button>
                      </>
                    )}
                    <button onClick={exitSelectMode} className="text-xs text-gray-400 hover:text-red-500 ml-auto">
                      Exit selection mode
                    </button>
                  </div>
                )}

                {/* In the "all" tab: render grouped sections per category; in category tabs: flat grid */}
                {activeTab === "all" && catNames.length > 0 ? (() => {
                  // Build groups: uncategorized first, then each category
                  const catKeySet = Object.values(categories).flat();
                  const uncategorized = displayImages.filter((m) => !catKeySet.includes(m.key));
                  const groups = [
                    ...(uncategorized.length > 0 ? [{ name: null, items: uncategorized }] : []),
                    ...catNames.map((c) => ({
                      name: c,
                      items: displayImages.filter((m) => (categories[c] || []).includes(m.key)),
                    })),
                  ];

                  return groups.map((group) => {
                    const gKey       = group.name ?? "__uncategorized__";
                    const isCollapsed = collapsedCats.has(gKey);
                    const toggleCollapse = () => setCollapsedCats((prev) => {
                      const next = new Set(prev);
                      if (next.has(gKey)) next.delete(gKey); else next.add(gKey);
                      return next;
                    });

                    return (
                      <div key={gKey} className="mb-5">
                        <button
                          type="button"
                          onClick={toggleCollapse}
                          className="flex items-center gap-2 mb-2 text-sm font-semibold text-[#0F172A] hover:text-[#3486cf] transition-colors group">
                          <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"
                            className={`transition-transform flex-shrink-0 text-gray-400 group-hover:text-[#3486cf] ${isCollapsed ? "" : "rotate-90"}`}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7"/>
                          </svg>
                          <span>{group.name ?? "Uncategorized"}</span>
                          <span className="text-xs font-normal text-gray-400">({group.items.length})</span>
                        </button>
                        {!isCollapsed && (
                          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                            {group.items.map((m, i) => {
                              const globalIdx = displayImages.indexOf(m);
                              return (
                                <MediaThumb
                                  key={m.key || i}
                                  src={m.url} alt={m.fileName || `Photo ${i+1}`}
                                  isCover={!!coverMedia && m.key === coverMedia.key}
                                  onSetCover={() => m.key && setCover(m.key)}
                                  index={globalIdx}
                                  isDragging={dragKey === m.key || (selectMode && !!dragKey && selectedKeys.has(dragKey) && selectedKeys.has(m.key))}
                                  category={getMediaCategory(m.key)}
                                  categories={catNames}
                                  onDragStart={(e) => handleDragStart(e, m.key)}
                                  onDragOver={handleDragOver}
                                  onDrop={(e) => handleDrop(e, m.key)}
                                  onDragEnd={handleDragEnd}
                                  onAssignCategory={(cat) => assignCategory(m.key, cat)}
                                  selected={selectedKeys.has(m.key)}
                                  onSelect={(e) => m.key && handleSelectWithShift(m.key, globalIdx, e)}
                                  onDelete={() => m.key && deleteMedia([m.key])}
                                  selectMode={selectMode}
                                  hidden={!!m.hidden}
                                  onToggleHide={() => m.key && toggleHideMedia(m.key)}
                                  onOpen={() => setPhotoLightbox({ index: globalIdx })}
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  });
                })() : (
                  <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                    {displayImages.map((m, i) => (
                      <MediaThumb
                        key={m.key || i}
                        src={m.url} alt={m.fileName || `Photo ${i+1}`}
                        isCover={!!coverMedia && m.key === coverMedia.key}
                        onSetCover={() => m.key && setCover(m.key)}
                        index={i}
                        isDragging={dragKey === m.key || (selectMode && !!dragKey && selectedKeys.has(dragKey) && selectedKeys.has(m.key))}
                        category={getMediaCategory(m.key)}
                        categories={catNames}
                        onDragStart={(e) => handleDragStart(e, m.key)}
                        onDragOver={handleDragOver}
                        onDrop={(e) => handleDrop(e, m.key)}
                        onDragEnd={handleDragEnd}
                        onAssignCategory={(cat) => assignCategory(m.key, cat)}
                        selected={selectedKeys.has(m.key)}
                        onSelect={(e) => m.key && handleSelectWithShift(m.key, i, e)}
                        onDelete={() => m.key && deleteMedia([m.key])}
                        selectMode={selectMode}
                        hidden={!!m.hidden}
                        onToggleHide={() => m.key && toggleHideMedia(m.key)}
                        onOpen={() => setPhotoLightbox({ index: i })}
                      />
                    ))}
                  </div>
                )}

          </>
        )}
          {images.length === 0 && (
            <p className="text-sm text-gray-400 italic py-6 text-center">
              No photos yet. Use <span className="text-[#3486cf] font-medium">Upload Media</span> to add some.
            </p>
          )}
        </div>
        )}

        {/* ── Videos (consolidated: uploaded files + external tour link) ───── */}
        {show("videos") && (
        <div className="card shadow-card mb-4 mx-6">
          <div className="flex items-center gap-2 mb-4">
            <div className="w-7 h-7 rounded-xl bg-[#3486cf]/8 flex items-center justify-center flex-shrink-0">
              <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" className="text-[#3486cf]">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M3 8a2 2 0 012-2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V8z" />
              </svg>
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#0F172A]">Videos{videos.length > 0 ? ` (${videos.length})` : ""}</p>
              <p className="text-xs text-gray-400">Uploaded video files and an external tour link.</p>
            </div>
            <button onClick={() => videoUploadRef.current?.click()} disabled={uploading}
              className="btn-outline text-xs px-3 py-1.5 ml-auto flex-shrink-0 min-h-[44px]">
              {uploading ? "Uploading…" : "+ Upload Video"}
            </button>
          </div>
          <input ref={videoUploadRef} type="file" accept="video/*,video/mp4,video/quicktime,video/webm" className="hidden"
            onChange={(e) => { if (e.target.files?.[0]) uploadFiles(Array.from(e.target.files)); e.target.value = ""; }} />

          {videos.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-5">
              {videos.map((m, i) => (
                <VideoCard
                  key={m.key || i}
                  media={m}
                  hidden={!!m.hidden}
                  onPlay={() => setVideoPlaying(m)}
                  onToggleHide={() => m.key && toggleHideMedia(m.key)}
                  onDelete={() => m.key && deleteMedia([m.key])}
                  deleting={deleting}
                />
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-400 italic mb-5">No video files uploaded yet. MP4, MOV, or WebM · up to 5 GB.</p>
          )}

          {/* External video tour link (YouTube / Vimeo) */}
          <div className="pt-4 border-t border-gray-100">
            <p className="text-sm font-semibold text-[#0F172A] mb-1">Video Tour Link</p>
            <p className="text-xs text-gray-400 mb-2">YouTube or Vimeo URL — embedded in the client gallery.</p>
            <div className="flex gap-2">
              <input type="url" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)}
                placeholder="https://youtube.com/watch?v=... or https://vimeo.com/..."
                className="input-field flex-1 text-sm" />
              <button onClick={saveVideo} disabled={savingVideo} className="btn-primary px-4 py-2 text-xs whitespace-nowrap">
                {savingVideo ? "Saving…" : "Save"}
              </button>
            </div>
            {videoUrl && (
              <div className="flex items-center justify-between mt-2 gap-2">
                <p className="text-xs text-green-600 flex items-center gap-1 min-w-0">
                  <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" className="flex-shrink-0"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                  <span className="truncate">Video will appear in the client gallery.</span>
                </p>
                <button
                  onClick={() => { const v = !videoUrlHidden; setVideoUrlHidden(v); saveVideo(v); }}
                  className={`text-xs px-2.5 py-1 rounded border transition-colors flex-shrink-0 ${
                    videoUrlHidden
                      ? "border-gray-300 text-gray-500 bg-gray-50 hover:bg-white"
                      : "border-gray-200 text-gray-400 hover:border-[#3486cf]/30 hover:text-[#3486cf]"
                  }`}>
                  {videoUrlHidden ? "Hidden from gallery" : "Hide from gallery"}
                </button>
              </div>
            )}
          </div>
        </div>
        )}
      </div>

      {/* ── Extras: 3D Tours / Floor Plans / Documents ───────────────────── */}
      <div className="px-6 pb-8 space-y-5 max-w-3xl">
        <div className="pt-2">
          {/* 3D / Matterport */}
          {show("tours") && (
          <details open className="group card shadow-card mb-4">
            <summary className="flex items-center justify-between mb-3 cursor-pointer list-none">
              <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-xl bg-[#3486cf]/8 flex items-center justify-center flex-shrink-0">
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" className="text-[#3486cf]">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9" />
                </svg>
              </div>
              <div>
                <p className="text-sm font-semibold text-[#0F172A]">3D Tour Link</p>
                <p className="text-xs text-gray-400">Paste your iGuide, Matterport, Zillow 3D, or similar tour URL — it will be embedded in the client gallery.</p>
              </div>
              </div>
                <svg className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-90 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
            </summary>
            {/* Supported 3D tour providers */}
            <div className="flex items-center gap-3 mb-2">
              <span className="text-[11px] text-gray-400">Works with</span>
              <img src="https://www.google.com/s2/favicons?domain=youriguide.com&sz=64" alt="iGuide" title="iGuide" className="w-4 h-4 rounded-sm" />
              <span className="text-[11px] text-gray-500">iGuide</span>
              <img src="https://www.google.com/s2/favicons?domain=matterport.com&sz=64" alt="Matterport" title="Matterport" className="w-4 h-4 rounded-sm" />
              <span className="text-[11px] text-gray-500">Matterport</span>
              {/iguide|youriguide/i.test(matterportUrl) && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">iGuide detected</span>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="url"
                value={matterportUrl}
                onChange={(e) => setMatterportUrl(e.target.value)}
                placeholder="https://youriguide.com/...  or  https://my.matterport.com/show/?m=..."
                className="input-field flex-1 text-sm"
              />
              <button onClick={saveMatterport} disabled={savingMatterport} className="btn-primary px-4 py-2 text-xs whitespace-nowrap">
                {savingMatterport ? "Saving…" : "Save"}
              </button>
            </div>
            {matterportUrl && (
              <div className="flex items-center justify-between mt-2">
                <p className="text-xs text-green-600 flex items-center gap-1">
                  <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                  3D tour will appear as an interactive embed in the client gallery.
                </p>
                <button
                  onClick={() => { const v = !matterportHidden; setMatterportHidden(v); saveMatterport(); }}
                  className={`text-xs px-2.5 py-1 rounded border transition-colors flex-shrink-0 ${
                    matterportHidden
                      ? "border-gray-300 text-gray-500 bg-gray-50 hover:bg-white"
                      : "border-gray-200 text-gray-400 hover:border-[#3486cf]/30 hover:text-[#3486cf]"
                  }`}>
                  {matterportHidden ? "Hidden from gallery" : "Hide from gallery"}
                </button>
              </div>
            )}
          </details>
          )}

          {/* Floor Plans */}
          {show("floor") && (
          <details open className="group card shadow-card mb-4">
            <summary className="flex items-center justify-between mb-3 cursor-pointer list-none">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-xl bg-[#3486cf]/8 flex items-center justify-center flex-shrink-0">
                  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" className="text-[#3486cf]">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
                  </svg>
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#0F172A]">2D Floor Plans</p>
                  <p className="text-xs text-gray-400">PNG, JPG, or PDF</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {/* CubiCasa import hidden until a partner/integration agreement is
                    in place (their floor-plan API is partner-only). */}
                {CUBICASA_ENABLED && (
                  <button type="button" onClick={(e) => { e.preventDefault(); setCubiCasaOpen(true); if (cubiCasaConnected && !cubiCasaOrders) fetchCubiCasaOrders(); }}
                    className="btn-outline text-xs px-3 py-1.5 flex items-center gap-1.5">
                    <svg width="11" height="11" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                    CubiCasa
                  </button>
                )}
                <button type="button" onClick={(e) => { e.preventDefault(); floorRef.current?.click(); }} disabled={uploadingFloor}
                  className="btn-outline text-xs px-3 py-1.5">
                  {uploadingFloor ? "Uploading…" : "+ Upload"}
                </button>
                <svg className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-90 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </div>
            </summary>
              <input ref={floorRef} type="file" multiple accept="image/*,.pdf" className="hidden"
                onChange={(e) => e.target.files?.length && uploadFloorPlans(Array.from(e.target.files))} />
            {floorPlans.length === 0 ? (
              <p className="text-xs text-gray-400 italic">No floor plans uploaded yet.</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {floorPlans.map((fp, i) => (
                  <div key={fp.key || i} className={`relative group rounded-xl overflow-hidden border border-gray-100 bg-gray-50 ${fp.hidden ? "opacity-50" : ""}`}>
                    {fp.fileType?.includes("pdf") || (fp.publicUrl || fp.url)?.toLowerCase().endsWith(".pdf") ? (
                      <a href={fp.publicUrl || fp.url} target="_blank" rel="noopener noreferrer"
                        className="flex items-center gap-2 p-3 text-xs text-[#3486cf] font-medium hover:bg-gray-100 transition-colors">
                        <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                        </svg>
                        <span className="truncate">{fp.fileName}</span>
                      </a>
                    ) : (
                      <FloorPlanThumb src={fp.publicUrl || fp.url} alt={fp.fileName} />
                    )}
                    {fp.hidden && (
                      <div className="absolute top-1 left-1">
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-xl bg-gray-700/80 text-white">Hidden</span>
                      </div>
                    )}
                    {/* Hide toggle */}
                    <button
                      onClick={async () => {
                        const updated = floorPlans.map((p, idx) => idx === i ? { ...p, hidden: !p.hidden } : p);
                        setFloorPlans(updated);
                        const token = await auth.currentUser.getIdToken();
                        await fetch(`/api/dashboard/galleries/${id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                          body: JSON.stringify({ floorPlans: updated }),
                        });
                      }}
                      className="absolute bottom-1 left-1 text-[10px] px-1.5 py-0.5 bg-black/60 text-white rounded opacity-0 group-hover:opacity-100 transition-opacity">
                      {fp.hidden ? "Show" : "Hide"}
                    </button>
                    <button onClick={async () => {
                        const updated = floorPlans.filter((_, idx) => idx !== i);
                        setFloorPlans(updated);
                        const token = await auth.currentUser.getIdToken();
                        await fetch(`/api/dashboard/galleries/${id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                          body: JSON.stringify({ floorPlans: updated }),
                        });
                      }}
                      className="absolute top-1 right-1 w-5 h-5 bg-black/60 text-white rounded-full text-xs leading-none flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </details>
          )}

          {/* Attached files / documents */}
          {show("docs") && (
          <details open className="group card p-5">
            <summary className="flex items-center justify-between mb-3 cursor-pointer list-none">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-xl bg-[#3486cf]/8 flex items-center justify-center flex-shrink-0">
                  <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" className="text-[#3486cf]">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                  </svg>
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#0F172A]">Documents & Files</p>
                  <p className="text-xs text-gray-400">PDF, Word, ZIP, or any other file</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
              <button onClick={() => fileAttachRef.current?.click()} disabled={uploadingFile}
                className="btn-outline text-xs px-3 py-1.5">
                {uploadingFile ? "Uploading…" : "+ Attach"}
              </button>
                <svg className="w-4 h-4 text-gray-400 transition-transform group-open:rotate-90 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </div>
            </summary>
              <input ref={fileAttachRef} type="file" multiple className="hidden"
                onChange={(e) => e.target.files?.length && uploadAttachedFile(Array.from(e.target.files))} />
            {attachedFiles.length === 0 ? (
              <p className="text-xs text-gray-400 italic">No files attached.</p>
            ) : (
              <div className="space-y-1.5">
                {attachedFiles.map((f, i) => (
                  <div key={f.key || i} className={`flex items-center gap-2 px-3 py-2 bg-gray-50 rounded-xl group ${f.hidden ? "opacity-50" : ""}`}>
                    <svg width="13" height="13" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" className="text-gray-400 flex-shrink-0">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                    </svg>
                    <a href={f.url} target="_blank" rel="noopener noreferrer"
                      className="text-xs text-[#3486cf] hover:underline truncate flex-1">{f.fileName}</a>
                    {f.hidden && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-xl bg-gray-200 text-gray-500 flex-shrink-0">Hidden</span>}
                    <span className="text-[10px] text-gray-300 flex-shrink-0">{f.fileType?.split("/")[1]?.toUpperCase() || "FILE"}</span>
                    <button
                      onClick={async () => {
                        const updated = attachedFiles.map((af, idx) => idx === i ? { ...af, hidden: !af.hidden } : af);
                        setAttachedFiles(updated);
                        const token = await auth.currentUser.getIdToken();
                        await fetch(`/api/dashboard/galleries/${id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                          body: JSON.stringify({ attachedFiles: updated }),
                        });
                      }}
                      className="text-[10px] text-gray-400 hover:text-[#3486cf] opacity-0 group-hover:opacity-100 transition-opacity px-1">
                      {f.hidden ? "Show" : "Hide"}
                    </button>
                    <button onClick={() => setAttachedFiles((p) => p.filter((_, idx) => idx !== i))}
                      className="text-gray-300 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity text-base leading-none ml-1">
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </details>
          )}
        </div>

        {/* ── Activity Log (accordion, starts closed) ───────────────────── */}
        {show("activity") && (
        <details open className="border-t border-gray-100 pt-5 pb-8 max-w-3xl group">
          <summary className="flex items-center justify-between cursor-pointer list-none select-none mb-1">
            <div>
              <h2 className="font-display text-[#3486cf] text-base">Activity Log</h2>
              <p className="text-xs text-gray-400 mt-0.5">Views and downloads — recorded automatically.</p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0 ml-4">
              {activity.length > 0 && (
                <span className="text-xs text-gray-400 font-medium">{activity.length} event{activity.length !== 1 ? "s" : ""}</span>
              )}
              <svg
                className="w-4 h-4 text-gray-400 transition-transform duration-200 group-open:rotate-180"
                fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </div>
          </summary>

          <div className="mt-4">
            {activity.length === 0 ? (
              <p className="text-sm text-gray-400 italic">No activity yet. Views and downloads will appear here once the gallery is opened.</p>
            ) : (
              <div className="space-y-2">
                {activity.map((e) => {
                  const ts = e.timestamp ? new Date(e.timestamp) : null;
                  const dateStr = ts ? ts.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
                  const timeStr = ts ? ts.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "";

                  let icon = "👁";
                  let label = "Viewed gallery";
                  let detail = "";

                  const fmtSched = (iso) => {
                    const d = iso ? new Date(iso) : null;
                    return d && !isNaN(d.getTime())
                      ? d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })
                      : null;
                  };

                  if (e.event === "download_zip") {
                    icon = "📦";
                    label = `Downloaded all photos (${e.format === "print" ? "print quality" : "web/MLS quality"})`;
                    if (e.fileCount) detail = `${e.fileCount} files`;
                  } else if (e.event === "download_video") {
                    icon = "🎬";
                    label = "Downloaded video";
                    if (e.fileName) detail = e.fileName;
                  } else if (e.event === "delivered") {
                    icon = "📬";
                    label = e.scheduled ? "Scheduled delivery sent" : "Gallery delivered";
                    const recips = e.recipients?.length ? e.recipients.join(", ") : null;
                    const schedStr = e.scheduled ? fmtSched(e.scheduledAt) : null;
                    detail = [recips ? `to ${recips}` : null, schedStr ? `scheduled for ${schedStr}` : null].filter(Boolean).join(" · ");
                  } else if (e.event === "scheduled") {
                    icon = "🕐";
                    const schedStr = fmtSched(e.scheduledAt);
                    label = schedStr ? `Delivery scheduled for ${schedStr}` : "Delivery scheduled";
                    if (e.recipients?.length) detail = `to ${e.recipients.join(", ")}`;
                  } else if (e.event === "note") {
                    icon = "📝";
                    label = e.note || "Admin note";
                  }

                  return (
                    <div key={e.id} className="flex items-start gap-3 px-4 py-3 bg-gray-50 rounded-xl text-sm">
                      <span className="text-base mt-0.5 flex-shrink-0">{icon}</span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-[#0F172A]">{label}</span>
                          {detail && <span className="text-gray-400 text-xs">· {detail}</span>}
                        </div>
                        <div className="flex items-center gap-3 mt-0.5 flex-wrap">
                          {(e.viewerName || e.viewerEmail) && (
                            <span className="text-xs text-[#3486cf]">
                              {e.viewerName || e.viewerEmail}
                              {e.viewerName && e.viewerEmail && ` (${e.viewerEmail})`}
                            </span>
                          )}
                          {e.device && <span className="text-xs text-gray-500">{e.device}</span>}
                          {e.ip && <span className="text-xs text-gray-400">IP: {e.ip}</span>}
                          {ts && (
                            <span className="text-xs text-gray-400">{dateStr} at {timeStr}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </details>
        )}
      </div>

      {/* Category panel */}
      {showCatPanel && (
        <div className="modal-backdrop">
          <div className="absolute inset-0" onClick={() => setShowCatPanel(false)} />
          <div className="modal-card relative w-full max-w-md">
            <div className="px-6 py-4 flex items-center justify-between" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
              <h2 className="font-semibold text-[#0F172A] text-base">Manage Categories</h2>
              <button onClick={() => setShowCatPanel(false)} className="text-gray-400 hover:text-gray-600 w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-xl leading-none transition-colors">×</button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-gray-500">Create folders to organize photos. Assign photos to categories from the gallery grid.</p>
              <div className="flex gap-2">
                <input type="text" value={newCatName} onChange={(e) => setNewCatName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addCategory()}
                  placeholder="Category name (e.g. Exterior)" className="input-field flex-1" />
                <button onClick={addCategory} className="btn-primary px-4 py-2.5 text-sm whitespace-nowrap">Add</button>
              </div>
              {/* Previous folder name suggestions */}
              {pastCatNames.filter((n) => !categories[n]).length > 0 && (
                <div>
                  <p className="text-xs text-gray-400 mb-1.5">Previous folders used:</p>
                  <div className="flex flex-wrap gap-1.5">
                    {pastCatNames.filter((n) => !categories[n]).map((n) => (
                      <button key={n} type="button"
                        onClick={() => { setNewCatName(""); setCategories((prev) => ({ ...prev, [n]: [] })); }}
                        className="text-xs px-2.5 py-1 border border-gray-200 rounded-full hover:border-[#3486cf]/40 hover:bg-[#3486cf]/5 text-gray-600 transition-colors">
                        + {n}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {catNames.length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-4">No categories yet.</p>
              ) : (
                <div className="space-y-1">
                  <p className="text-xs text-gray-400">Order sets how folders appear to clients and in the download. Use the arrows to reorder. Toggle the eye to hide a category from the public property website — hidden categories are still delivered to the client.</p>
                  {catNames.map((cat, idx) => {
                    const hidden = websiteHiddenCats.includes(cat);
                    return (
                    <div key={cat} className="flex items-center gap-2 px-3 py-2.5 bg-gray-50 rounded-xl">
                      <div className="flex flex-col">
                        <button onClick={() => moveCategory(cat, -1)} disabled={idx === 0}
                          className="text-gray-400 hover:text-[#3486cf] disabled:opacity-25 leading-none" title="Move up">▲</button>
                        <button onClick={() => moveCategory(cat, 1)} disabled={idx === catNames.length - 1}
                          className="text-gray-400 hover:text-[#3486cf] disabled:opacity-25 leading-none" title="Move down">▼</button>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-[#0F172A] truncate">{cat}</p>
                        <p className="text-xs text-gray-400">{(categories[cat] || []).length} photos{hidden ? " · hidden on website" : ""}</p>
                      </div>
                      <button onClick={() => toggleWebsiteHidden(cat)} className={`text-lg flex-shrink-0 leading-none ${hidden ? "text-gray-300 hover:text-gray-500" : "text-[#3486cf] hover:text-[#256bb0]"}`} title={hidden ? "Hidden on website — click to show" : "Shown on website — click to hide"}>{hidden ? "🚫" : "👁"}</button>
                      <button onClick={() => deleteCategory(cat)} className="text-xs text-red-500 hover:text-red-700 flex-shrink-0">Remove</button>
                    </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-3">
              <button onClick={() => setShowCatPanel(false)} className="btn-outline px-4 py-2 text-sm">Cancel</button>
              <button onClick={saveCategories} disabled={savingCats} className="btn-primary px-6 py-2 text-sm">
                {savingCats ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deliver modal */}
      {showDeliver && (
        <div className="modal-backdrop">
          <div className="absolute inset-0" onClick={() => setShowDeliver(false)} />
          <div className="modal-card relative w-full max-w-lg max-h-[92vh] overflow-y-auto">
            <div className="px-6 py-4 flex items-center justify-between sticky top-0 bg-white z-10" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
              <h2 className="font-semibold text-[#0F172A] text-base">{gallery.delivered ? "Re-Deliver Gallery" : "Deliver Gallery"}</h2>
              <button onClick={() => setShowDeliver(false)} className="text-gray-400 hover:text-gray-600 w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-xl leading-none transition-colors">×</button>
            </div>
            <div className="p-6 space-y-4">
              <EmailTagInput label="To" value={emailTo} onChange={setEmailTo} suggestions={emailAgents}
                placeholder={gallery.clientEmail || "client@example.com"} />
              <EmailTagInput label="CC (optional)" value={emailCc} onChange={setEmailCc} suggestions={emailAgents} placeholder="Add CC recipients…" />
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">Subject</label>
                <input type="text" value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} className="input-field w-full" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                  Email Message
                </label>
                <div style={{ minHeight: 180 }}>
                  <RichTextEditor value={emailNote} onChange={setEmailNote}
                    placeholder="Your message to the client…" />
                </div>
                <p className="text-xs text-gray-400 mt-1">The gallery link button is automatically added below your message.</p>
              </div>

              {/* Send time */}
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">When to Send</label>
                <div className="flex rounded-lg border border-gray-200 overflow-hidden text-sm">
                  {[["now", "Send Now"], ["later", "Schedule"]].map(([val, label]) => (
                    <button key={val} type="button" onClick={() => setDeliveryMode(val)}
                      className={`flex-1 py-2 font-medium transition-colors ${
                        deliveryMode === val
                          ? "bg-[#3486cf] text-white"
                          : "bg-white text-gray-500 hover:bg-gray-50"
                      }`}>
                      {label}
                    </button>
                  ))}
                </div>
                {deliveryMode === "later" && (
                  <div className="mt-3">
                    <input
                      type="datetime-local"
                      value={scheduledAt}
                      min={(() => { const d = new Date(Date.now() + 15 * 60000); const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; })()}
                      onChange={(e) => setScheduledAt(e.target.value)}
                      className="input-field w-full"
                    />
                    <p className="text-xs text-gray-400 mt-1">Email delivers within the hour of the scheduled time. You can cancel it before then.</p>
                  </div>
                )}
              </div>

              {/* Gallery access (subtle, collapsed) */}
              <details className="group">
                <summary className="text-xs text-gray-400 cursor-pointer hover:text-gray-600 select-none list-none flex items-center gap-1.5">
                  <svg width="10" height="10" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5"
                    className="transition-transform group-open:rotate-90 flex-shrink-0">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                  </svg>
                  Access settings
                </summary>
                <div className="mt-2 pl-4 border-l border-gray-100 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-[#0F172A]">Agents can reshare this gallery</p>
                    <p className="text-xs text-gray-400">Shows a copy-link button to the viewer.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAgentCanShare((v) => !v)}
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 ${agentCanShare ? "bg-[#3486cf]" : "bg-gray-300"}`}>
                    <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${agentCanShare ? "translate-x-4" : "translate-x-0.5"}`} />
                  </button>
                </div>
              </details>

            </div>
            <div className="px-6 py-4 border-t border-gray-200 flex justify-end gap-3 sticky bottom-0 bg-white">
              <button onClick={() => setShowDeliver(false)} className="btn-outline px-4 py-2 text-sm">Cancel</button>
              <button
                onClick={deliverGallery}
                disabled={delivering || emailTo.length === 0 || (deliveryMode === "later" && !scheduledAt)}
                className="btn-primary px-6 py-2 text-sm">
                {delivering
                  ? (deliveryMode === "later" ? "Scheduling…" : "Sending…")
                  : deliveryMode === "later"
                    ? "Schedule Delivery →"
                    : `${gallery.delivered ? "Re-Deliver" : "Deliver"} to ${emailTo.length + emailCc.length} →`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CubiCasa Floor Plan Importer */}
      {CUBICASA_ENABLED && cubiCasaOpen && (
        <div className="modal-backdrop">
          <div className="absolute inset-0" onClick={() => { setCubiCasaOpen(false); setCubiCasaOrders(null); setCubiCasaError(null); }} />
          <div className="modal-card relative w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="px-6 py-4 flex items-center justify-between sticky top-0 bg-white z-10" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
              <div>
                <h2 className="font-semibold text-[#0F172A] text-base">CubiCasa Floor Plans</h2>
                <p className="text-xs text-gray-400 mt-0.5">Import floor plans directly from your CubiCasa account.</p>
              </div>
              <button onClick={() => { setCubiCasaOpen(false); setCubiCasaOrders(null); setCubiCasaError(null); }}
                className="text-gray-400 hover:text-gray-600 w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-xl leading-none transition-colors">×</button>
            </div>
            <div className="p-6 space-y-4">
              {!cubiCasaConnected ? (
                <form onSubmit={connectCubiCasa} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">CubiCasa Account Email</label>
                    <input
                      type="email"
                      required
                      value={cubiCasaEmail}
                      onChange={(e) => setCubiCasaEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#3486cf]/30"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">CubiCasa API Key</label>
                    <input
                      type="password"
                      required
                      value={cubiCasaApiKey}
                      onChange={(e) => setCubiCasaApiKey(e.target.value)}
                      placeholder="Paste your API key"
                      className="w-full text-sm border border-gray-200 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#3486cf]/30"
                    />
                    <p className="text-xs text-gray-400 mt-1">Find your API key at app.cubi.casa → Company → Developer.</p>
                  </div>
                  {cubiCasaError && (
                    <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{cubiCasaError}</p>
                  )}
                  <button type="submit" disabled={cubiCasaSaving || !cubiCasaEmail || !cubiCasaApiKey}
                    className="btn-primary px-6 py-2.5 text-sm w-full disabled:opacity-50">
                    {cubiCasaSaving ? "Connecting…" : "Connect CubiCasa"}
                  </button>
                </form>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-green-500 inline-block" />
                      <span className="text-xs text-gray-500 font-medium">CubiCasa connected</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={fetchCubiCasaOrders} disabled={cubiCasaLoading}
                        className="text-xs text-[#3486cf] hover:underline disabled:opacity-50">
                        {cubiCasaLoading ? "Loading…" : "Refresh"}
                      </button>
                      <button onClick={disconnectCubiCasa}
                        className="text-xs text-gray-400 hover:text-red-500 transition-colors">
                        Disconnect
                      </button>
                    </div>
                  </div>
                  {cubiCasaError && (
                    <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{cubiCasaError}</p>
                  )}
                  {cubiCasaOrders === null && !cubiCasaLoading && (
                    <button onClick={fetchCubiCasaOrders}
                      className="btn-outline text-xs px-4 py-2 w-full">
                      Check for Floor Plans
                    </button>
                  )}
                  {cubiCasaOrders !== null && (
                    cubiCasaOrders.length === 0 ? (
                      <p className="text-sm text-gray-400 italic text-center py-4">No floor plans received yet. They appear here automatically when CubiCasa finishes processing your orders.</p>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between mb-1">
                          <p className="text-xs text-gray-500 font-medium">{cubiCasaOrders.length} order{cubiCasaOrders.length !== 1 ? "s" : ""}</p>
                          <button
                            onClick={async () => { for (const order of cubiCasaOrders) await syncCubiCasaOrder(order, "basic"); }}
                            disabled={!!syncingOrder}
                            className="text-xs text-[#3486cf] hover:underline disabled:opacity-50">
                            Sync All
                          </button>
                        </div>
                        {cubiCasaOrders.map((order) => (
                          <div key={order.id} className="flex items-center justify-between gap-3 px-3 py-2.5 bg-gray-50 rounded-xl border border-gray-100">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium text-[#0F172A] truncate">{order.address || order.id}</p>
                              {order.createdAt && <p className="text-xs text-gray-400">{new Date(order.createdAt).toLocaleDateString()}</p>}
                            </div>
                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              <button onClick={() => syncCubiCasaOrder(order, "basic")} disabled={!!syncingOrder}
                                className="text-xs px-2.5 py-1 rounded-lg border border-gray-200 text-gray-600 hover:bg-white hover:border-[#3486cf]/30 hover:text-[#3486cf] transition-colors disabled:opacity-50 whitespace-nowrap">
                                {syncingOrder === order.id + "_basic" ? "Syncing…" : "Sync"}
                              </button>
                              <button onClick={() => syncCubiCasaOrder(order, "dimensions")} disabled={!!syncingOrder}
                                className="text-xs px-2.5 py-1 rounded-lg border border-gray-200 text-gray-600 hover:bg-white hover:border-[#3486cf]/30 hover:text-[#3486cf] transition-colors disabled:opacity-50 whitespace-nowrap">
                                {syncingOrder === order.id + "_dimensions" ? "Syncing…" : "w/ Dimensions"}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Upload Media modal (Browse / drag-drop / Dropbox / CubiCasa) ──── */}
      {showUpload && (
        <div className="modal-backdrop">
          <div className="absolute inset-0" onClick={() => setShowUpload(false)} />
          <div className="modal-card relative w-full max-w-lg">
            <div className="px-6 py-4 flex items-center justify-between" style={{ borderBottom: "1px solid var(--border-subtle)" }}>
              <h2 className="font-semibold text-[#0F172A] text-base">Upload Media</h2>
              <button onClick={() => setShowUpload(false)} className="text-gray-400 hover:text-gray-600 w-7 h-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-xl leading-none transition-colors">×</button>
            </div>
            <div className="p-6 space-y-4">
              {/* Drag & drop + browse */}
              <div
                className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
                  isDragOver ? "border-[#3486cf] bg-[#3486cf]/5" : "border-gray-200 hover:border-[#3486cf]/40 hover:bg-gray-50"
                }`}
                onClick={() => !uploading && fileRef.current?.click()}
                onDragEnter={(e) => { e.preventDefault(); dragCounter.current++; setIsDragOver(true); }}
                onDragOver={(e) => e.preventDefault()}
                onDragLeave={(e) => { e.preventDefault(); dragCounter.current--; if (dragCounter.current === 0) setIsDragOver(false); }}
                onDrop={(e) => {
                  e.preventDefault();
                  dragCounter.current = 0;
                  setIsDragOver(false);
                  const all = Array.from(e.dataTransfer.files);
                  const pdfs  = all.filter((f) => f.type === "application/pdf");
                  const media = all.filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/"));
                  if (pdfs.length)  uploadFloorPlans(pdfs);
                  if (media.length) uploadFiles(media);
                }}>
                <input ref={fileRef} type="file" multiple accept="image/*,video/*" className="hidden"
                  onChange={(e) => e.target.files?.length && uploadFiles(Array.from(e.target.files))} />
                {uploading ? (
                  <div>
                    <div className="w-full bg-gray-200 rounded-full h-2 mb-2 max-w-xs mx-auto">
                      <div className="bg-[#3486cf] h-2 rounded-full transition-all" style={{ width: `${progress}%` }} />
                    </div>
                    <p className="text-sm text-gray-500">Uploading… {progress}%</p>
                  </div>
                ) : isDragOver ? (
                  <>
                    <p className="text-3xl mb-2">📂</p>
                    <p className="text-sm font-semibold text-[#3486cf]">Drop to upload</p>
                    <p className="text-xs text-[#3486cf]/70 mt-1">Photos &amp; videos · PDFs auto-go to Floor Plans</p>
                  </>
                ) : (
                  <>
                    <p className="text-2xl mb-1">☁️</p>
                    <p className="text-sm text-gray-500"><span className="text-[#3486cf] font-medium">Browse files</span> or drag &amp; drop here</p>
                    <p className="text-xs text-gray-400 mt-1">Photos &amp; videos · PDFs auto-go to Floor Plans</p>
                  </>
                )}
              </div>

              {/* Cloud sources */}
              <div>
                <p className="text-xs text-gray-400 mb-2">Or import from</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    onClick={() => { setShowUpload(false); setShowDropbox(true); }}
                    disabled={uploading}
                    className="flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50 min-h-[44px]">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="#0061FF"><path d="M12 14.56l-5.6-3.36L0 14.56 6.4 18l5.6-3.44zM6.4 2L0 5.44l6.4 3.36 5.6-3.36L6.4 2zm5.6 3.36L17.6 2 24 5.44l-5.6 3.36L12 5.36zm0 5.44l5.6 3.36L24 10.44 17.6 7.08 12 10.8zM12 15.2l-5.6 3.44L0 15.2l6.4 3.36L12 22l5.6-3.44L24 15.2l-6.4 3.44L12 15.2z"/></svg>
                    Dropbox
                  </button>
                  <button
                    onClick={() => { setShowUpload(false); setShowCubicasa(true); }}
                    disabled={uploading}
                    className="flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50 min-h-[44px]">
                    <img src="https://www.google.com/s2/favicons?domain=cubi.casa&sz=64" alt="" className="w-[15px] h-[15px] rounded-sm" />
                    CubiCasa
                  </button>
                  {VIMEO_ENABLED && (
                    <button
                      onClick={() => { setShowUpload(false); setShowVimeo(true); }}
                      disabled={uploading}
                      className="flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-gray-200 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50 min-h-[44px]">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="#1AB7EA"><path d="M23.977 6.416c-.105 2.338-1.739 5.543-4.894 9.609-3.268 4.247-6.026 6.37-8.29 6.37-1.409 0-2.578-1.294-3.553-3.881L5.322 11.4C4.603 8.816 3.834 7.522 3.01 7.522c-.179 0-.806.378-1.881 1.132L0 7.197c1.185-1.044 2.351-2.084 3.501-3.128C5.08 2.701 6.266 1.984 7.055 1.91c1.867-.18 3.016 1.1 3.447 3.838.465 2.953.789 4.789.971 5.507.539 2.45 1.131 3.674 1.776 3.674.502 0 1.256-.796 2.265-2.385 1.004-1.589 1.54-2.797 1.612-3.628.144-1.371-.395-2.061-1.614-2.061-.574 0-1.167.121-1.777.391 1.186-3.868 3.434-5.757 6.762-5.637 2.473.06 3.628 1.664 3.493 4.797l-.013.013z"/></svg>
                      Vimeo
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cloud import modals (triggered from Upload Media) */}
      {showDropbox && (
        <DropboxImportModal
          galleryId={id}
          onClose={() => setShowDropbox(false)}
          onImported={(items) => {
            setGallery((g) => ({
              ...g,
              media: [
                ...(g.media || []),
                ...items.map((it) => ({ url: it.url, key: it.key, fileName: it.name, fileType: it.fileType, size: it.size })),
              ],
            }));
            toast(`Imported ${items.length} file${items.length !== 1 ? "s" : ""} from Dropbox.`);
          }}
        />
      )}
      {showCubicasa && (
        <CubiCasaImportModal
          galleryId={id}
          onClose={() => setShowCubicasa(false)}
          onImported={(items) => {
            setFloorPlans((prev) => [
              ...prev,
              ...items.map((it) => ({ url: it.url, key: it.key, fileName: it.fileName, fileType: it.fileType })),
            ]);
            toast(`Imported ${items.length} floor plan${items.length !== 1 ? "s" : ""} from CubiCasa.`);
          }}
        />
      )}
      {VIMEO_ENABLED && showVimeo && (
        <VimeoImportModal
          galleryId={id}
          onClose={() => setShowVimeo(false)}
          onImported={(items) => {
            setGallery((g) => ({
              ...g,
              media: [
                ...(g.media || []),
                ...items.map((it) => ({ url: it.url, key: it.key, fileName: it.fileName, fileType: it.fileType, size: it.size })),
              ],
            }));
            toast(`Imported ${items.length} video${items.length !== 1 ? "s" : ""} from Vimeo.`);
          }}
        />
      )}

      {/* Full-screen photo lightbox */}
      {photoLightbox && displayImages[photoLightbox.index] && (
        <PhotoLightbox
          items={displayImages}
          index={photoLightbox.index}
          onClose={() => setPhotoLightbox(null)}
          onIndex={(i) => setPhotoLightbox({ index: i })}
        />
      )}

      {/* Full-screen video player */}
      {videoPlaying && (
        <VideoPlayerModal media={videoPlaying} onClose={() => setVideoPlaying(null)} />
      )}
    </div>
  );
}
