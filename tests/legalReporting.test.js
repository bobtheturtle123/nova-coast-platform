import { describe, it, expect } from "vitest";
import {
  REPORT_REASONS,
  ADMIN_ACTIONS,
  normalizeReport,
  buildIncident,
  recordReport,
  buildAdminAction,
  recordAdminAction,
} from "../lib/legal/reporting.js";

describe("report intake (reactive, text-only)", () => {
  it("rejects an invalid reason and an empty report", () => {
    expect(normalizeReport({ reason: "nope", locator: "x" }).error).toBe("invalid-reason");
    expect(normalizeReport({ reason: "prohibited-content" }).error).toBe("empty");
  });

  it("sanitizes and caps text, keeps contact optional", () => {
    const { report } = normalizeReport({
      reason: "prohibited-content",
      locator: "  https://example.com/listing/123  ",
      description: "x".repeat(10000),
      reporterContact: "",
    });
    expect(report.locator).toBe("https://example.com/listing/123");
    expect(report.description.length).toBe(5000);
    expect(report.reporterContact).toBeNull();
  });

  it("escalates and preserves for CSAM; preserves for NCII", () => {
    const csam = buildIncident(normalizeReport({ reason: "csam", locator: "ref" }).report, {});
    expect(csam.severity).toBe("critical");
    expect(csam.preservationHold).toBe(true);
    expect(csam.requiresAuthorityReport).toBe(true);
    const ncii = buildIncident(normalizeReport({ reason: "nonconsensual-intimate-image", locator: "ref" }).report, {});
    expect(ncii.severity).toBe("high");
    expect(ncii.preservationHold).toBe(true);
    expect(ncii.requiresAuthorityReport).toBe(false);
    const normal = buildIncident(normalizeReport({ reason: "copyright", locator: "ref" }).report, {});
    expect(normal.severity).toBe("normal");
    expect(normal.preservationHold).toBe(false);
  });

  it("never stores the material — only a text locator/description", () => {
    const inc = buildIncident(normalizeReport({ reason: "prohibited-content", locator: "ref", description: "desc" }).report, {});
    expect(Object.keys(inc)).not.toContain("attachment");
    expect(inc.immutable).toBe(true);
    expect(inc.status).toBe("received");
  });

  it("writes append-only via injected db", async () => {
    const added = [];
    const db = { collection: () => ({ add: async (r) => (added.push(r), { id: "inc1" }) }) };
    const res = await recordReport({ input: { reason: "prohibited-content", locator: "ref" }, ip: "1.1.1.1", db });
    expect(res.ok).toBe(true);
    expect(res.id).toBe("inc1");
    expect(added[0].ip).toBe("1.1.1.1");
  });

  it("exposes the reason + action enums", () => {
    expect(REPORT_REASONS).toContain("csam");
    expect(ADMIN_ACTIONS).toContain("report-authority");
  });
});

describe("admin action audit (append-only)", () => {
  it("validates action, incident, actor", () => {
    expect(buildAdminAction({ action: "nope", incidentId: "i", actorId: "a" }).error).toBe("invalid-action");
    expect(buildAdminAction({ action: "remove", actorId: "a" }).error).toBe("missing-incident");
    expect(buildAdminAction({ action: "remove", incidentId: "i" }).error).toBe("missing-actor");
    expect(buildAdminAction({ action: "remove", incidentId: "i", actorId: "a" }).entry.immutable).toBe(true);
  });

  it("appends an action and stamps the incident status pointer", async () => {
    const actions = [];
    let statusSet = null;
    const db = {
      collection: () => ({
        doc: () => ({
          collection: () => ({ add: async (e) => (actions.push(e), { id: "act1" }) }),
          set: async (patch) => { statusSet = patch; },
        }),
      }),
    };
    const res = await recordAdminAction({ actorId: "owner", incidentId: "inc1", action: "preserve", db });
    expect(res.ok).toBe(true);
    expect(actions[0].action).toBe("preserve");
    expect(statusSet.status).toBe("preserved");
  });
});
