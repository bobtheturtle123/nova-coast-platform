// lib/vercelDomains.js
// Thin wrapper around Vercel's Registrar + Project Domains REST API.
//
// This powers the tenant-side "buy a domain for your property website" flow
// (Aryeo model): the tenant searches for an available domain, pays at-cost via
// Stripe on the PLATFORM account, and the webhook registers the domain through
// the platform's own Vercel account and attaches it to this project. Because
// the domain lives in our Vercel account, Vercel manages DNS automatically —
// there is NO CNAME/DNS step for anyone.
//
// The whole feature is GATED: until VERCEL_TOKEN + VERCEL_PROJECT_ID are set as
// env vars (and a payment method exists on the Vercel account), isConfigured()
// returns false and the UI shows a clear "not enabled yet" state. Domain SEARCH
// works without a token, so availability/pricing can be previewed any time.

const API = "https://api.vercel.com";

function cfg() {
  return {
    token: process.env.VERCEL_TOKEN || "",
    projectId: process.env.VERCEL_PROJECT_ID || "",
    teamId: process.env.VERCEL_TEAM_ID || "",
  };
}

/** True once buying is actually wired up (token + project present). */
export function isConfigured() {
  const { token, projectId } = cfg();
  return !!(token && projectId);
}

function teamQuery(prefix = "?") {
  const { teamId } = cfg();
  return teamId ? `${prefix}teamId=${encodeURIComponent(teamId)}` : "";
}

async function vfetch(path, { method = "GET", body, auth = true } = {}) {
  const { token } = cfg();
  const headers = { "Content-Type": "application/json" };
  if (auth) {
    if (!token) throw new Error("VERCEL_TOKEN is not configured");
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const msg =
      json?.error?.message || json?.message || `Vercel API error ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.code = json?.error?.code || json?.code || null;
    err.body = json;
    throw err;
  }
  return json;
}

/**
 * Search a single domain for availability + price.
 * No auth required. Returns the raw result object or null.
 * Shape: { domain, available, years, price, renewalPrice, premium }
 */
export async function searchDomain(domain) {
  const json = await vfetch(`/v1/registrar/domains/search${teamQuery()}`, {
    method: "POST",
    body: { domains: [domain] },
    auth: false,
  });
  const results = json?.results || json?.domains || [];
  return results[0] || null;
}

/**
 * Register a domain through the platform's Vercel account.
 * `expectedPrice` guards against the price having moved since search.
 * `contact` must be the ICANN registrant contact (see buildContact()).
 */
export async function buyDomain({ domain, years = 1, expectedPrice, contact }) {
  return vfetch(`/v1/registrar/domains/buy${teamQuery()}`, {
    method: "POST",
    body: {
      domains: [
        {
          domainName: domain,
          autoRenew: false, // 1-year, manual renewal per product decision
          years,
          ...(expectedPrice != null ? { expectedPrice } : {}),
        },
      ],
      contactInformation: contact,
    },
  });
}

/** Attach an owned domain to this Vercel project (triggers auto DNS + SSL). */
export async function addDomainToProject(domain) {
  const { projectId } = cfg();
  return vfetch(
    `/v10/projects/${encodeURIComponent(projectId)}/domains${teamQuery()}`,
    { method: "POST", body: { name: domain } }
  );
}

/** Current attach/verification status of a domain on this project. */
export async function getProjectDomainStatus(domain) {
  const { projectId } = cfg();
  return vfetch(
    `/v9/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(
      domain
    )}${teamQuery()}`
  );
}

/**
 * Normalize a US-style registrant contact into the shape Vercel expects.
 * Phone is coerced to E.164 (+1XXXXXXXXXX for 10-digit US numbers).
 */
export function buildContact(input = {}) {
  const digits = String(input.phone || "").replace(/[^\d+]/g, "");
  let phone = digits;
  if (!phone.startsWith("+")) {
    const d = phone.replace(/\D/g, "");
    phone = d.length === 10 ? `+1${d}` : d ? `+${d}` : "";
  }
  const contact = {
    firstName: (input.firstName || "").trim(),
    lastName: (input.lastName || "").trim(),
    email: (input.email || "").trim(),
    phone,
    address1: (input.address1 || "").trim(),
    city: (input.city || "").trim(),
    state: (input.state || "").trim(),
    zip: (input.zip || "").trim(),
    country: (input.country || "US").trim().toUpperCase(),
  };
  if (input.address2) contact.address2 = String(input.address2).trim();
  if (input.companyName) contact.companyName = String(input.companyName).trim();
  return contact;
}

/** Validate a registrant contact; returns an array of missing/invalid fields. */
export function validateContact(contact = {}) {
  const errors = [];
  const required = [
    "firstName",
    "lastName",
    "email",
    "phone",
    "address1",
    "city",
    "state",
    "zip",
    "country",
  ];
  for (const f of required) {
    if (!contact[f] || !String(contact[f]).trim()) errors.push(f);
  }
  if (contact.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact.email)) {
    errors.push("email");
  }
  if (contact.phone && !/^\+\d{10,15}$/.test(contact.phone)) {
    errors.push("phone");
  }
  if (contact.country && !/^[A-Z]{2}$/.test(contact.country)) {
    errors.push("country");
  }
  return [...new Set(errors)];
}

/** Basic domain-name sanity check (label.tld, no scheme/path). */
export function isValidDomainName(domain) {
  if (!domain || typeof domain !== "string") return false;
  const d = domain.trim().toLowerCase();
  return /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.[a-z]{2,63})+$/.test(d);
}
