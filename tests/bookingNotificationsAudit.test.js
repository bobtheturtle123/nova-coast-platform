import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { formatFullAddress, dedupeAddress } from "@/lib/address";
import { normalizeBookingForEmail } from "@/lib/normalizeBookingForEmail";
import {
  sanitizeAdditionalAppointments,
  changedAppointments,
  appointmentIcsUid,
} from "@/lib/bookingAppointments";
import { sendPhotographerAssignment } from "@/lib/email";

// ─────────────────────────────────────────────────────────────────────────────
// Regression suite for the booking-notifications audit, anchored to the real
// production incident booking #522A52B6:
//   • neither the photographer email nor any surface may show "$0.00" when the
//     stored total is missing, nor a "Total" row the recipient can't see;
//   • a shoot whose time isn't confirmed shows the REQUESTED date (labelled),
//     never a bare "To be confirmed" when a request exists;
//   • the displayed address must be de-duplicated ("San Diego, San Diego,
//     California 92101" → "…, San Diego, California 92101");
//   • every tenant's own custom intake questions render dynamically;
//   • additional appointments get STABLE ids so calendar events never collide;
//   • a photographer without canViewRevenue never sees money anywhere.
// Uses the in-process __EMAIL_PREVIEW_SINK so no real email is ever sent.
// ─────────────────────────────────────────────────────────────────────────────

// ── §6 Address canonicalization ──────────────────────────────────────────────
describe("formatFullAddress / dedupeAddress (#6 — the #522A52B6 dup-city)", () => {
  it("drops a city the street line already contains", () => {
    const out = formatFullAddress({
      address: "123 Main St, San Diego",
      city: "San Diego",
      state: "California",
      zip: "92101",
    });
    expect(out).toBe("123 Main St, San Diego, California 92101");
    expect(out).not.toMatch(/San Diego, San Diego/);
  });

  it("joins distinct parts without inventing a duplicate", () => {
    expect(formatFullAddress({ address: "500 Oak Ave", city: "Austin", state: "TX", zip: "78701" }))
      .toBe("500 Oak Ave, Austin, TX 78701");
  });

  it("folds a unit into the street line", () => {
    expect(formatFullAddress({ address: "12 Bay St", unit: "4B", city: "Miami", state: "FL", zip: "33101" }))
      .toBe("12 Bay St, #4B, Miami, FL 33101");
  });

  it("dedupeAddress collapses legacy stored 'City, City' strings", () => {
    expect(dedupeAddress("77 Pine Rd, San Diego, San Diego, California 92101"))
      .toBe("77 Pine Rd, San Diego, California 92101");
  });

  it("is a no-op on an already-clean address and tolerates blanks", () => {
    expect(formatFullAddress({ address: "", city: "", state: "", zip: "" })).toBe("");
    expect(dedupeAddress("")).toBe("");
  });
});

// ── §3/§6 normalizeBookingForEmail ───────────────────────────────────────────
describe("normalizeBookingForEmail (#3 — fill names/answers from the stored doc)", () => {
  const catalog = {
    packages: [{ id: "pkg_sig", name: "Signature" }],
    services: [{ id: "svc_photo", name: "HDR Photography" }, { id: "svc_drone", name: "Drone" }],
    addons: [{ id: "add_tw", name: "Twilight" }],
  };
  const form = {
    customFields: [
      { id: "cf_access", label: "Gate / lockbox code", type: "text" },
      { id: "cf_occupied", label: "Is the property occupied?", type: "select" },
      { id: "cf_focus", label: "Anything to focus on?", type: "textarea" },
    ],
  };

  it("resolves package/service/addon NAMES from stored IDs", () => {
    const b = normalizeBookingForEmail(
      { packageId: "pkg_sig", serviceIds: ["svc_photo", "svc_drone"], addonIds: ["add_tw"] },
      catalog,
    );
    expect(b.packageName).toBe("Signature");
    expect(b.serviceNames).toEqual(["HDR Photography", "Drone"]);
    expect(b.addonNames).toEqual(["Twilight"]);
  });

  it("builds dynamic custom-answer pairs from the tenant's own form fields", () => {
    const b = normalizeBookingForEmail(
      { customFields: { cf_access: "1234#", cf_occupied: "Vacant", cf_focus: "" } },
      catalog,
      form.customFields,
    );
    // Only answered questions appear, labelled with the tenant's own wording.
    expect(b.customAnswers).toEqual([
      { label: "Gate / lockbox code", value: "1234#", type: "text" },
      { label: "Is the property occupied?", value: "Vacant", type: "select" },
    ]);
  });

  it("produces a canonical de-duplicated fullAddress from parts", () => {
    const b = normalizeBookingForEmail(
      { address: "123 Main St, San Diego", city: "San Diego", state: "California", zip: "92101" },
      catalog,
    );
    expect(b.fullAddress).toBe("123 Main St, San Diego, California 92101");
  });

  it("passes pricing through untouched (never fabricated)", () => {
    const b = normalizeBookingForEmail({ totalPrice: undefined, serviceIds: [] }, catalog);
    expect(b.totalPrice).toBeUndefined();
  });
});

// ── §5 Additional-appointment stable identity ────────────────────────────────
describe("bookingAppointments (#5 — stable ids, id-keyed diffing)", () => {
  it("assigns a stable id when missing and keeps one already present", () => {
    const out = sanitizeAdditionalAppointments([
      { date: "2027-02-01", time: "10:00" },
      { id: "keepme1234", date: "2027-02-05", time: "14:00" },
    ]);
    expect(out[0].id).toMatch(/^[a-z0-9]{10}$/i);
    expect(out[1].id).toBe("keepme1234");
  });

  it("carries an id forward from the previous save when the client dropped it", () => {
    const prev = [{ id: "carry00001", date: "2027-02-01", time: "10:00" }];
    const out = sanitizeAdditionalAppointments([{ date: "2027-02-01", time: "11:00" }], prev);
    expect(out[0].id).toBe("carry00001"); // same appointment, new time
  });

  it("never emits duplicate ids even if the client sends collisions", () => {
    const out = sanitizeAdditionalAppointments([
      { id: "dup", date: "2027-03-01" },
      { id: "dup", date: "2027-03-02" },
    ]);
    expect(out[0].id).not.toBe(out[1].id);
  });

  it("changedAppointments flags added + date/time-changed by id, ignores reorder", () => {
    const prev = [
      { id: "a1", date: "2027-02-01", time: "10:00" },
      { id: "a2", date: "2027-02-05", time: "14:00" },
    ];
    // Reordered, a2 time changed, a3 newly added.
    const next = [
      { id: "a2", date: "2027-02-05", time: "15:00" }, // time changed
      { id: "a1", date: "2027-02-01", time: "10:00" }, // unchanged (moved)
      { id: "a3", date: "2027-02-09", time: "09:00" }, // new
    ];
    const changed = changedAppointments(next, prev);
    expect(changed.map((c) => c.id).sort()).toEqual(["a2", "a3"]);
  });

  it("ignores an appointment with no date (nothing to notify about)", () => {
    expect(changedAppointments([{ id: "x", date: null }], [])).toEqual([]);
  });

  it("builds a stable per-appointment ics UID", () => {
    expect(appointmentIcsUid("BKG1", "a2")).toBe("booking-BKG1-appt-a2@kyoriaos.com");
  });
});

// ── §3 Photographer assignment email — the #522A52B6 regressions ─────────────
describe("sendPhotographerAssignment (#3 — no $0.00, pending date, dynamic answers)", () => {
  const tenant = {
    id: "t_1", slug: "biz", businessName: "Test Studio",
    ownerEmail: "owner@biz.com", email: "owner@biz.com",
    branding: { businessName: "Test Studio", primaryColor: "#2563eb", email: "owner@biz.com" },
  };

  // A #522A52B6-shaped booking: total NOT yet set, time NOT confirmed, a city
  // duplicated in the street line, and the tenant's own intake questions.
  const catalog = {
    packages: [{ id: "pkg_sig", name: "Signature" }],
    services: [{ id: "svc_photo", name: "HDR Photography" }],
    addons: [],
  };
  const rawBooking = {
    id: "522A52B6xxxxxxxx",
    clientName: "Jordan Agent",
    clientEmail: "jordan@agent.com",
    clientPhone: "555-0199",
    address: "123 Main St, San Diego",
    city: "San Diego", state: "California", zip: "92101",
    packageId: "pkg_sig",
    serviceIds: ["svc_photo"],
    // totalPrice intentionally absent (the incident: $0.00 was shown)
    preferredDate: "2027-04-12",     // requested, not yet confirmed
    // shootDate / shootTime intentionally absent
    notes: "Lockbox 4417. Quoted $1,850 verbally — confirm in person.",
    customFields: { cf_access: "Side gate code 4417", cf_occupied: "Tenant-occupied" },
  };
  const formFields = [
    { id: "cf_access", label: "Gate / lockbox code", type: "text" },
    { id: "cf_occupied", label: "Occupancy", type: "select" },
  ];

  async function sendAssignment({ pricing, withIcs = false, booking }) {
    const sink = [];
    globalThis.__EMAIL_PREVIEW_SINK = sink;
    try {
      await sendPhotographerAssignment({
        booking,
        tenant,
        photographerEmail: "sam@biz.com",
        photographerName: "Sam Shooter",
        shootUrl: "https://app/shoot/1",
        icsAttachment: withIcs
          ? { filename: "shoot.ics", content: Buffer.from("BEGIN:VCALENDAR").toString("base64") }
          : null,
        canViewPricingFn: async () => pricing,
      });
    } finally {
      delete globalThis.__EMAIL_PREVIEW_SINK;
    }
    return sink[0];
  }

  let normalized;
  beforeEach(() => {
    delete globalThis.__EMAIL_PREVIEW_SINK;
    // The real route normalizes before sending; mirror that here.
    normalized = normalizeBookingForEmail(rawBooking, catalog, formFields);
  });
  afterEach(() => { delete globalThis.__EMAIL_PREVIEW_SINK; });

  it("never shows $0.00 (or any Total row) when the total is missing", async () => {
    // Even for a recipient who MAY see pricing, a missing total must not be
    // rendered as "$0.00" or produce a Total row (the #522A52B6 defect).
    const msg = await sendAssignment({ pricing: true, booking: normalized });
    expect(msg.html).not.toContain("$0.00");
    expect(msg.html).not.toMatch(/>\s*Total\s*</);
    // (The verbal quote in notes legitimately remains for an authorized viewer;
    // the pricing-denied scrub is covered by its own test below.)
  });

  it("shows the requested date clearly labelled when the time isn't confirmed", async () => {
    const msg = await sendAssignment({ pricing: true, booking: normalized });
    expect(msg.html).toContain("(requested — not yet confirmed)");
    expect(msg.html).not.toContain("To be confirmed, "); // date part is NOT the bare fallback
    expect(msg.html).toContain("Time to be confirmed");
  });

  it("de-duplicates the city in the displayed address", async () => {
    const msg = await sendAssignment({ pricing: true, booking: normalized });
    expect(msg.html).toContain("123 Main St, San Diego, California 92101");
    expect(msg.html).not.toMatch(/San Diego,\s*San Diego/);
  });

  it("renders the tenant's own custom intake questions dynamically", async () => {
    const msg = await sendAssignment({ pricing: true, booking: normalized });
    expect(msg.html).toContain("Gate / lockbox code");
    expect(msg.html).toContain("Side gate code 4417");
    expect(msg.html).toContain("Occupancy");
    expect(msg.html).toContain("Tenant-occupied");
  });

  it("only mentions the calendar invite when one is actually attached", async () => {
    const without = await sendAssignment({ pricing: true, booking: normalized, withIcs: false });
    expect(without.html).not.toContain("attached calendar invite");
    expect(without.attachments).toBeUndefined();

    const withAtt = await sendAssignment({ pricing: true, booking: normalized, withIcs: true });
    expect(withAtt.html).toContain("attached calendar invite");
    expect(withAtt.attachments).toHaveLength(1);
  });

  it("scrubs money from notes/answers for a photographer without canViewRevenue", async () => {
    const msg = await sendAssignment({ pricing: false, booking: normalized });
    expect(msg.html).not.toContain("$1,850");
    expect(msg.html).toContain("[hidden]");
    // Non-financial access detail the photographer DOES need survives.
    expect(msg.html).toContain("Lockbox 4417");
    expect(msg.html).toContain("Side gate code 4417");
  });

  it("includes the real total only when confirmed AND the recipient may see it", async () => {
    const priced = normalizeBookingForEmail({ ...rawBooking, totalPrice: 1850 }, catalog, formFields);
    const allowed = await sendAssignment({ pricing: true, booking: priced });
    expect(allowed.html).toContain("$1,850.00");
    const denied = await sendAssignment({ pricing: false, booking: priced });
    expect(denied.html).not.toContain("$1,850.00");
    expect(denied.html).not.toContain("$0.00");
  });
});
