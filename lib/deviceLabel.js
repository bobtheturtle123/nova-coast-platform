// lib/deviceLabel.js
// Turns a raw User-Agent string into a short, human-readable device label
// (e.g. "iPhone", "Mac", "Windows", "Android") so gallery activity can
// distinguish viewers/downloaders by device without collecting any PII.
// Returns null when the UA is missing or unrecognizable.

export function deviceLabel(ua) {
  if (!ua || typeof ua !== "string") return null;
  const s = ua.toLowerCase();

  // Order matters — check the most specific signals first.
  if (/\bipad\b/.test(s)) return "iPad";
  if (/\biphone\b/.test(s)) return "iPhone";
  if (/\bipod\b/.test(s)) return "iPod";
  if (/\bandroid\b/.test(s)) return /\bmobile\b/.test(s) ? "Android phone" : "Android";
  if (/windows phone/.test(s)) return "Windows phone";
  if (/windows nt|\bwin64\b|\bwindows\b/.test(s)) return "Windows";
  if (/\bmacintosh\b|\bmac os x\b|\bmacos\b/.test(s)) return "Mac";
  if (/\bcros\b/.test(s)) return "Chromebook";
  if (/\blinux\b/.test(s)) return "Linux";

  return "Other device";
}

export default deviceLabel;
