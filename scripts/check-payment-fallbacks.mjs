#!/usr/bin/env node
// Repository guard: fails CI when a new platform-only tenant-customer payment
// path is introduced.
//
// Rules enforced:
//  1. Direct `stripe.paymentIntents.create` / `stripe.checkout.sessions.create`
//     calls are only allowed in the explicit allowlist below. Tenant client
//     payments must go through createConnectedPaymentIntent /
//     buildConnectedSessionPaymentData (lib/stripe.js), which attach the
//     verified destination + canonical fee.
//  2. Files that create tenant-client payments must call
//     requireTenantPaymentAccount (fail-closed validation).
//  3. Any route that resolves a NEW payment context
//     (resolveNewPaymentContext) must also assert the tenant is allowed to use
//     the resolved architecture (assertNewTenantPaymentAllowed) — so a new
//     paying tenant can never silently take a platform-funded legacy charge.
//     Any route resolving an EXISTING-booking context and routing LEGACY must
//     gate it behind isLegacyGrandfatheredTenant.

import { readFileSync, readdirSync, statSync } from "fs";
import { join, relative } from "path";

const ROOT = process.cwd();

// Files allowed to call stripe payment-creation APIs directly:
const CREATE_ALLOWLIST = new Set([
  // Canonical connected helpers — the ONLY place tenant client PIs are made.
  "lib/stripe.js",
  // Platform revenue (KyoriaOS's own products — subscriptions/topups/seats/AgentPro):
  "app/api/billing/subscribe/route.js",
  "app/api/billing/topup/route.js",
  "app/api/billing/seats/route.js",
  "app/api/billing/agent-pro/route.js",
  "app/api/[slug]/agent/billing/route.js",
  // Platform revenue — domain purchase funds the PLATFORM account (Vercel
  // registrar resale), not a tenant-client connected charge.
  "app/api/dashboard/listings/[id]/domain/route.js",
  // Tenant-client CHECKOUT SESSION creators — must also pass rule 2 below:
  "app/api/dashboard/bookings/[id]/send-invoice/route.js",
  "app/api/dashboard/bookings/[id]/send-reminder/route.js",
  "app/api/dashboard/bookings/[id]/send-deposit/route.js",
]);

// Tenant-client payment files that MUST contain fail-closed validation:
const MUST_VALIDATE = [
  "app/api/[slug]/bookings/create/route.js",
  "app/api/[slug]/payment/create-balance-intent/route.js",
  "app/api/payment/create-balance-intent/route.js",
  "app/api/dashboard/bookings/[id]/send-invoice/route.js",
  "app/api/dashboard/bookings/[id]/send-reminder/route.js",
  "app/api/dashboard/bookings/[id]/send-deposit/route.js",
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === ".git") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".js") || name.endsWith(".mjs")) out.push(p);
  }
  return out;
}

const failures = [];
const files = [...walk(join(ROOT, "app")), ...walk(join(ROOT, "lib"))];

for (const file of files) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  const src = readFileSync(file, "utf8");
  if (/paymentIntents\.create|checkout\.sessions\.create|charges\.create\(/.test(src)) {
    if (!CREATE_ALLOWLIST.has(rel)) {
      failures.push(`${rel}: creates a Stripe payment outside the allowlist — tenant client payments must use the connected helpers in lib/stripe.js (see scripts/check-payment-fallbacks.mjs).`);
    }
  }
}

for (const rel of MUST_VALIDATE) {
  try {
    const src = readFileSync(join(ROOT, rel), "utf8");
    if (!src.includes("requireTenantPaymentAccount")) {
      failures.push(`${rel}: tenant client payment route is missing requireTenantPaymentAccount (fail-closed Connect validation).`);
    }
  } catch {
    // File removed/renamed — fine; the allowlist above still guards creation.
  }
}

// Rule 3: routing-policy guard on tenant-client payment-CREATION paths only.
// (Verification/finalization paths — webhook, verify-payment, verify-session,
// reconcile — resolve a booking context only to VERIFY an existing charge and
// are intentionally excluded.)
for (const rel of MUST_VALIDATE) {
  let src;
  try {
    src = readFileSync(join(ROOT, rel), "utf8");
  } catch {
    continue; // handled by rule 2's own try/catch
  }
  // NEW payment context → must assert new-tenant routing policy.
  if (src.includes("resolveNewPaymentContext(") && !src.includes("assertNewTenantPaymentAllowed")) {
    failures.push(`${rel}: resolves a NEW payment context but never calls assertNewTenantPaymentAllowed — a new tenant could silently take a platform-funded legacy charge (see scripts/check-payment-fallbacks.mjs rule 3).`);
  }
  // EXISTING-booking context → any legacy routing must be gated to grandfathered tenants.
  if (src.includes("resolveBookingPaymentContext(") && !src.includes("isLegacyGrandfatheredTenant")) {
    failures.push(`${rel}: resolves an existing-booking payment context but never gates legacy routing behind isLegacyGrandfatheredTenant (see scripts/check-payment-fallbacks.mjs rule 3).`);
  }
}

if (failures.length) {
  console.error("✖ Payment-fallback guard failed:\n" + failures.map((f) => `  - ${f}`).join("\n"));
  process.exit(1);
}
console.log(`✓ Payment-fallback guard passed (${files.length} files scanned).`);
