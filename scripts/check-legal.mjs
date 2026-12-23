#!/usr/bin/env node
// scripts/check-legal.mjs
// ─────────────────────────────────────────────────────────────────────────────
// Legal-content build gate (V2 legal package, START-HERE section 1).
//
// Refuses to let a PUBLISHED legal document ship while it still contains:
//   • `[[PLACEHOLDER]]` tokens (unfilled checklist fields)
//   • explicit DRAFT / TODO / FIXME markers
//   • an obvious dead internal link (href to a /legal path that has no page)
//
// It also REPORTS (non-fatally) the legal-entity resolution status so a release
// manager can see which operator fields are still undecided. Reporting is not a
// failure: the operator is intentionally undecided until the owner sets env.
//
// Exit non-zero only on a hard content defect, so this is safe to run in CI
// alongside the existing payment-fallbacks gate without blocking normal builds.
// ─────────────────────────────────────────────────────────────────────────────

import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// Directories whose page.js files are public legal documents.
const LEGAL_DIRS = [
  "app/legal",
  "app/terms",
  "app/privacy",
  "app/cookies",
  "app/sms-consent",
];

const PLACEHOLDER_RE = /\[\[[^\]]+\]\]/g;
const DRAFT_RE = /\b(DRAFT|TODO|FIXME|XXX-LEGAL)\b/g;
const LEGAL_HREF_RE = /href=["'](\/legal\/[a-z0-9-]+)["']/gi;

async function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out; // directory may not exist in a given checkout
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(full)));
    else if (/\.(js|jsx|ts|tsx|mdx?)$/.test(e.name)) out.push(full);
  }
  return out;
}

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const files = [];
  for (const d of LEGAL_DIRS) files.push(...(await walk(join(ROOT, d))));

  const errors = [];
  const knownLegalPaths = new Set();

  // First pass: collect which /legal/<slug> pages actually exist.
  for (const f of files) {
    const rel = relative(ROOT, f).replace(/\\/g, "/");
    const m = rel.match(/^app\/legal\/([a-z0-9-]+)\/page\.(js|jsx|ts|tsx)$/);
    if (m) knownLegalPaths.add(`/legal/${m[1]}`);
  }

  // Second pass: scan content.
  for (const f of files) {
    const rel = relative(ROOT, f).replace(/\\/g, "/");
    const text = await readFile(f, "utf8");

    for (const m of text.matchAll(PLACEHOLDER_RE)) {
      errors.push(`${rel}: unresolved placeholder ${m[0]}`);
    }
    for (const m of text.matchAll(DRAFT_RE)) {
      errors.push(`${rel}: draft/TODO marker "${m[0]}"`);
    }
    for (const m of text.matchAll(LEGAL_HREF_RE)) {
      const target = m[1];
      if (!knownLegalPaths.has(target)) {
        errors.push(`${rel}: dead internal legal link ${target}`);
      }
    }
  }

  // Non-fatal entity report.
  let status = null;
  try {
    const mod = await import(new URL("../lib/legal/entity.js", import.meta.url));
    status = mod.entityStatus();
  } catch (e) {
    console.warn(`[check-legal] could not load entity config: ${e.message}`);
  }

  // Versioned registry validation (published docs must be complete).
  let registrySummary = null;
  try {
    const reg = await import(new URL("../lib/legal/registry.js", import.meta.url));
    const { errors: regErrors, summary } = reg.validateRegistry();
    registrySummary = summary;
    for (const e of regErrors) errors.push(`registry: ${e}`);
  } catch (e) {
    console.warn(`[check-legal] could not load legal registry: ${e.message}`);
  }

  console.log("── legal content gate ──────────────────────────────");
  console.log(`scanned ${files.length} legal document file(s) across ${LEGAL_DIRS.length} areas`);
  if (status) {
    console.log(
      `legal-entity fields resolved: ${status.resolvedCount}/${status.totalCount} · operator decided: ${status.operatorDecided}`
    );
    if (status.unresolved.length) {
      console.log(`  unresolved (set env to resolve): ${status.unresolved.join(", ")}`);
    }
  }
  if (registrySummary) {
    console.log(
      `versioned registry: ${registrySummary.total} document(s) · published ${registrySummary.published} · draft ${registrySummary.draft}`
    );
  }

  if (errors.length) {
    console.error(`\n✗ ${errors.length} legal content defect(s):`);
    for (const e of errors) console.error(`  - ${e}`);
    console.error("\nPublished legal documents must contain no placeholders, draft markers, or dead links.");
    process.exit(1);
  }

  console.log("✓ no placeholders, draft markers, or dead legal links in published documents");
}

main().catch((e) => {
  console.error(`[check-legal] fatal: ${e.stack || e.message}`);
  process.exit(1);
});
