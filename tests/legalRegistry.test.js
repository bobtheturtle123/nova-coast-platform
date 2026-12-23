import { describe, it, expect, afterEach } from "vitest";
import {
  listDocuments,
  getDefinition,
  buildDocument,
  validateRegistry,
} from "../lib/legal/registry.js";

const SAVE = {};
function setEnv(name, value) {
  if (!(name in SAVE)) SAVE[name] = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
afterEach(() => {
  for (const [k, v] of Object.entries(SAVE)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const k of Object.keys(SAVE)) delete SAVE[k];
});

describe("legal registry", () => {
  it("lists documents and finds the prohibited-content policy", () => {
    const docs = listDocuments();
    expect(docs.length).toBeGreaterThan(0);
    const pc = docs.find((d) => d.slug === "prohibited-content");
    expect(pc).toBeTruthy();
    expect(pc.status).toBe("draft");
    expect(pc.consentType).toBe("registration");
  });

  it("builds content with a stable hash and no placeholder tokens", () => {
    const built = buildDocument("prohibited-content");
    expect(built).toBeTruthy();
    expect(built.hash).toMatch(/^[0-9a-f]{64}$/);
    const flat = JSON.stringify(built.sections);
    expect(flat).not.toMatch(/\[\[/); // no [[PLACEHOLDER]] leaks into content
    // reactive-model guarantees: no promise to screen every upload
    expect(flat).toMatch(/do not monitor, review, or screen every upload/i);
  });

  it("reports missing required fields while the operator is undecided", () => {
    setEnv("LEGAL_NAME", undefined);
    setEnv("LEGAL_REPORT_URL", undefined);
    setEnv("LEGAL_SAFETY_EMAIL", undefined);
    setEnv("LEGAL_SUPPORT_EMAIL", undefined);
    const built = buildDocument("prohibited-content");
    expect(built.missingFields).toContain("LEGAL_NAME");
    expect(built.missingFields).toContain("REPORT_URL");
  });

  it("validateRegistry passes while docs are drafts (no published doc is incomplete)", () => {
    const { errors, summary } = validateRegistry();
    expect(errors).toEqual([]);
    expect(summary.total).toBeGreaterThan(0);
  });

  it("hash is deterministic for identical entity config", () => {
    const a = buildDocument("prohibited-content").hash;
    const b = buildDocument("prohibited-content").hash;
    expect(a).toBe(b);
  });

  it("returns null for an unknown slug", () => {
    expect(getDefinition("nope")).toBeNull();
    expect(buildDocument("nope")).toBeNull();
  });
});
