// Customer-record de-duplication for the photographer dashboard Customers page.
//
// PURE functions only (no I/O) so this is fully unit-testable and safe to import
// anywhere. The Firestore reads/writes that use these live in the dashboard
// agents routes.
//
// The problem this solves: a tenant's customer list can accumulate several
// records for the SAME person — e.g. "Sarina" three times with one phone number,
// a malformed `mailto:` email, and two different business emails. These are
// stored as separate agent docs (tenants/{tid}/agents/{agentId}) because the doc
// id is keyed off the raw email, so a `mailto:` prefix or a different address
// produces a different id.
//
// Guardrails baked in here (never relaxed by callers):
//   • Matching is done on NORMALIZED values, but a match only ever FLAGS a
//     potential duplicate — nothing is merged automatically.
//   • A phone-number match alone NEVER grants portal access and NEVER justifies
//     an automatic merge. Merges are admin-initiated and explicit.
//   • A registered portal account (hasAccount === true) is NEVER merged away
//     into a record with a different email — that would conflate two distinct
//     Firebase-Auth identities. Such records are returned as `blocked`.
//   • Bookings / galleries / invoices are keyed by clientEmail, not by the agent
//     doc id, so merging a customer RECORD never deletes or detaches history.
//     Absorbed addresses are preserved as `secondaryEmails` on the survivor.

import { normalizeEmail } from "@/lib/agentIdentity";

// ── Safety switch ─────────────────────────────────────────────────────────
// Destructive customer merging is DISABLED until every historical relationship
// (galleries, bookings, invoices, payment history, download links, portal
// permissions) is verified to survive and be fully restorable. While this is
// false, duplicate detection and the merge PREVIEW remain available (both are
// read-only and informational), but no merge is ever executed — no customer
// record is modified, archived or deleted. Do not flip this to true without an
// explicit, verified go-ahead.
export const CUSTOMER_MERGE_ENABLED = false;

// ── Normalization ───────────────────────────────────────────────────────────

// Does this raw value carry a mailto: prefix (plain or URL-encoded)?
export function hasMailtoPrefix(raw) {
  return /^\s*mailto(:|%3a)/i.test(String(raw || ""));
}

// Strip a leading mailto: (or mailto%3a) prefix and surrounding whitespace.
// Used at the write boundary so a mailto: email can never be saved, and in
// matching so a mailto: record collapses onto its clean twin.
export function stripMailto(raw) {
  return String(raw || "").replace(/^\s*mailto(:|%3a)/i, "").trim();
}

// Canonical email for storage + matching: mailto-stripped, trimmed, lowercased.
export function sanitizeEmail(raw) {
  return normalizeEmail(stripMailto(raw));
}

// Canonical phone for matching only: digits, US country code dropped, last 10.
// Returns "" when there is nothing comparable. We deliberately do NOT use this
// to key or authenticate anything — phone is a flag signal, not an identity.
export function normalizePhone(raw) {
  let d = String(raw || "").replace(/\D+/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  return d;
}

// Canonical name for matching: lowercased, whitespace collapsed, trimmed.
export function normalizeName(raw) {
  return String(raw || "").toLowerCase().replace(/\s+/g, " ").trim();
}

// ── Duplicate-cluster detection ──────────────────────────────────────────────
// Input: records [{ id, email, name, phone, company, hasAccount }].
// Output: clusters of ≥2 records that MIGHT be the same person, each with the
// signals that linked them (`matchedBy`) and a `confidence`. Nothing is merged;
// an administrator reviews and confirms each cluster.
export function findDuplicateClusters(records = []) {
  const items = records.map((r, idx) => ({
    idx,
    id: r.id,
    email: r.email || "",
    name: r.name || "",
    phone: r.phone || "",
    company: r.company || "",
    hasAccount: r.hasAccount === true,
    _email: sanitizeEmail(r.email),
    _phone: normalizePhone(r.phone),
    _name: normalizeName(r.name),
  }));

  // Union-find over records.
  const parent = items.map((_, i) => i);
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };

  const edgeReasons = new Map(); // rootIdx (resolved later) → Set of reasons
  const index = (pick) => {
    const m = new Map();
    for (const it of items) { const k = pick(it); if (!k) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(it.idx); }
    return m;
  };
  const linkByEmail = index((it) => it._email);
  const linkByPhone = index((it) => it._phone);
  const linkByName = index((it) => (it._name.includes(" ") ? it._name : "")); // require first+last to flag by name alone

  const recordReason = (a, reason) => {
    const r = find(a);
    if (!edgeReasons.has(r)) edgeReasons.set(r, new Set());
    edgeReasons.get(r).add(reason);
  };
  const linkAll = (map, reason) => {
    for (const arr of map.values()) {
      for (let i = 1; i < arr.length; i++) union(arr[0], arr[i]);
      if (arr.length > 1) { for (const idx of arr) recordReason(idx, reason); }
    }
  };
  linkAll(linkByEmail, "email");
  linkAll(linkByPhone, "phone");
  linkAll(linkByName, "name");

  // Re-attribute reasons to final roots (union may have moved roots).
  const reasonsByRoot = new Map();
  for (const [oldRoot, reasons] of edgeReasons) {
    const r = find(oldRoot);
    if (!reasonsByRoot.has(r)) reasonsByRoot.set(r, new Set());
    for (const x of reasons) reasonsByRoot.get(r).add(x);
  }

  const groups = new Map();
  for (const it of items) { const r = find(it.idx); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(it); }

  const clusters = [];
  for (const [root, members] of groups) {
    if (members.length < 2) continue;
    const matchedBy = [...(reasonsByRoot.get(root) || [])];
    const confidence =
      matchedBy.includes("email") ? "high"
      : (matchedBy.includes("phone") && matchedBy.includes("name")) ? "high"
      : matchedBy.includes("phone") ? "medium"
      : "low";
    clusters.push({
      matchedBy,
      confidence,
      hasRegistered: members.some((m) => m.hasAccount),
      members: members.map((m) => ({
        id: m.id,
        email: m.email,
        name: m.name,
        phone: m.phone,
        company: m.company,
        hasAccount: m.hasAccount,
        emailHadMailto: hasMailtoPrefix(m.email),
      })),
    });
  }

  const rank = { high: 0, medium: 1, low: 2 };
  clusters.sort((a, b) => (rank[a.confidence] - rank[b.confidence]) || (b.members.length - a.members.length));
  return clusters;
}

// ── Merge planning (field-level, pure) ───────────────────────────────────────
// Given a chosen `primary` raw doc and the `duplicates` raw docs selected to fold
// in, compute the survivor's merged fields, the ids safe to delete, and any
// records BLOCKED from merging. Timestamps are left to the caller (they are
// Firestore values); this returns only plain, comparable fields.
export function planMerge(primary, duplicates = []) {
  const primaryEmail = sanitizeEmail(primary.email);

  // A registered portal account with a DIFFERENT email is a distinct identity —
  // never merge it away (and never grant the survivor portal access from it).
  const isBlocked = (d) => d.hasAccount === true && sanitizeEmail(d.email) !== primaryEmail;
  const blocked = duplicates.filter(isBlocked).map((d) => ({
    id: d.id, email: d.email, reason: "Registered portal account with a different email — cannot be merged away.",
  }));
  const mergeable = duplicates.filter((d) => !isBlocked(d) && d.id !== primary.id);

  const firstTruthy = (vals) => vals.find((v) => v != null && String(v).trim() !== "");
  const num = (v) => Number(v) || 0;

  // Secondary emails: distinct sanitized addresses from the absorbed records,
  // plus any already on the primary, minus the primary address itself.
  const secSet = new Set(
    (Array.isArray(primary.secondaryEmails) ? primary.secondaryEmails : [])
      .map(sanitizeEmail).filter((e) => e && e !== primaryEmail)
  );
  for (const d of mergeable) {
    const e = sanitizeEmail(d.email);
    if (e && e !== primaryEmail) secSet.add(e);
  }

  const notesParts = [primary.notes, ...mergeable.map((d) => d.notes)]
    .map((n) => String(n || "").trim()).filter(Boolean);
  const notes = [...new Set(notesParts)].join("\n");

  const merged = {
    // Re-sanitize the survivor's own email too (fixes a mailto: primary).
    email: primaryEmail,
    name: firstTruthy([primary.name, ...mergeable.map((d) => d.name)]) || "",
    phone: firstTruthy([primary.phone, ...mergeable.map((d) => d.phone)]) || "",
    company: firstTruthy([primary.company, ...mergeable.map((d) => d.company)]) || "",
    notes,
    secondaryEmails: [...secSet],
    totalOrders: [primary, ...mergeable].reduce((s, d) => s + num(d.totalOrders), 0),
    totalSpent: [primary, ...mergeable].reduce((s, d) => s + num(d.totalSpent), 0),
    // NOTE: hasAccount / accessToken are intentionally NOT copied from duplicates.
    // Portal access is tied to the survivor's own email identity only.
  };

  return {
    primaryId: primary.id,
    merged,
    secondaryEmails: [...secSet],
    mergeableIds: mergeable.map((d) => d.id),
    blocked,
  };
}
