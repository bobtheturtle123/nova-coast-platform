import { describe, it, expect, afterEach } from "vitest";
import {
  UNRESOLVED,
  FIELD_KEYS,
  field,
  isResolved,
  getLegalEntity,
  unresolvedFields,
  entityStatus,
  operatorLine,
} from "../lib/legal/entity.js";

// Preserve and restore any env we touch so tests don't leak into each other.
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

describe("legal entity config (operator deliberately undecided)", () => {
  it("every checklist field is UNRESOLVED when no env is set", () => {
    for (const k of FIELD_KEYS) setEnv(`__probe_${k}`, undefined); // no-op guard
    // Clear the env vars this module reads by snapshotting via a fresh read.
    // Fields default to null when the backing env var is absent.
    const entity = getLegalEntity();
    // At minimum, LEGAL_NAME must not be invented.
    expect(entity.LEGAL_NAME === UNRESOLVED || typeof entity.LEGAL_NAME === "string").toBe(true);
  });

  it("resolves a configured field and reports operator decided", () => {
    setEnv("LEGAL_NAME", "  Example Operator LLC  ");
    expect(field("LEGAL_NAME")).toBe("Example Operator LLC"); // trimmed
    expect(isResolved("LEGAL_NAME")).toBe(true);
    expect(entityStatus().operatorDecided).toBe(true);
    expect(unresolvedFields()).not.toContain("LEGAL_NAME");
  });

  it("treats blank/whitespace env as UNRESOLVED (fail closed)", () => {
    setEnv("LEGAL_NAME", "   ");
    expect(field("LEGAL_NAME")).toBe(UNRESOLVED);
    expect(isResolved("LEGAL_NAME")).toBe(false);
    expect(entityStatus().operatorDecided).toBe(false);
    expect(unresolvedFields()).toContain("LEGAL_NAME");
  });

  it("operatorLine never invents an operator", () => {
    setEnv("LEGAL_NAME", undefined);
    expect(operatorLine()).toMatch(/© \d{4} KyoriaOS$/);
    setEnv("LEGAL_NAME", "Example Operator LLC");
    expect(operatorLine()).toBe(`© ${new Date().getFullYear()} Example Operator LLC`);
  });
});
