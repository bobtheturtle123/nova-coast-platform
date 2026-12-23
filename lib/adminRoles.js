// Role-based access control model for the Super Admin portal.
//
// Single source of truth for administrative roles, capabilities, the default
// role→capability matrix, and the "reserved" capabilities that only the
// Platform Owner may ever hold. Pure functions only — no I/O — so this module
// is fully unit-testable and safe to import anywhere (server or build).
//
// Enforcement lives in lib/superadmin.js (resolveAdmin / requireAdmin); this
// module only DEFINES the model and computes effective capabilities.

// ── Roles ────────────────────────────────────────────────────────────────────
export const ROLES = {
  OWNER:   "owner",      // Platform Owner — unrestricted
  ADMIN:   "admin",      // Platform Administrator
  SUPPORT: "support",    // Technical Support
  FINANCE: "finance",    // Finance Administrator
  AUDITOR: "auditor",    // Read-Only Auditor
};

// Human labels for UI.
export const ROLE_LABELS = {
  [ROLES.OWNER]:   "Platform Owner",
  [ROLES.ADMIN]:   "Platform Administrator",
  [ROLES.SUPPORT]: "Technical Support",
  [ROLES.FINANCE]: "Finance Administrator",
  [ROLES.AUDITOR]: "Read-Only Auditor",
};

// Roles that may be ASSIGNED to an invited/managed admin. The owner role is
// never assignable through the admin-management UI — ownership comes only from
// the built-in email / env allowlist (see lib/superadmin.js).
export const ASSIGNABLE_ROLES = [ROLES.ADMIN, ROLES.SUPPORT, ROLES.FINANCE, ROLES.AUDITOR];

// ── Capabilities ──────────────────────────────────────────────────────────────
export const CAPS = {
  TENANTS_VIEW:        "tenants.view",
  TENANTS_EDIT:        "tenants.edit",
  SUPPORT_VIEW:        "support.view",        // bookings/galleries/notifications/integrations troubleshooting reads
  DIAGNOSTICS_VIEW:    "diagnostics.view",
  USAGE_VIEW:          "usage.view",
  STORAGE_VIEW:        "storage.view",
  FINANCE_VIEW:        "finance.view",         // MRR / economics / costs / margins
  FINANCE_CONFIG_EDIT: "finance.config.edit",  // operating-cost assumptions
  FINANCE_RECONCILE:   "finance.reconcile",    // reconcile-payments / refunds (RESERVED)
  AUDIT_VIEW:          "audit.view",
  ADMINS_MANAGE:       "admins.manage",        // invite/revoke/role/permissions (RESERVED)
  DESTRUCTIVE:         "destructive.authorize", // tenant deletion etc. (RESERVED)
};

// Catalog with labels + descriptions, for the permission-override UI.
export const CAPABILITIES = [
  { key: CAPS.TENANTS_VIEW,        label: "View accounts",            group: "Tenants" },
  { key: CAPS.TENANTS_EDIT,        label: "Edit accounts / plans",    group: "Tenants" },
  { key: CAPS.SUPPORT_VIEW,        label: "Troubleshoot (bookings, galleries, notifications)", group: "Support" },
  { key: CAPS.DIAGNOSTICS_VIEW,    label: "View diagnostics",         group: "Support" },
  { key: CAPS.USAGE_VIEW,          label: "View usage",               group: "Usage" },
  { key: CAPS.STORAGE_VIEW,        label: "View storage",             group: "Usage" },
  { key: CAPS.FINANCE_VIEW,        label: "View financials (MRR, economics, costs)", group: "Finance" },
  { key: CAPS.FINANCE_CONFIG_EDIT, label: "Edit cost assumptions",    group: "Finance" },
  { key: CAPS.FINANCE_RECONCILE,   label: "Run payment reconciliation", group: "Finance", reserved: true },
  { key: CAPS.AUDIT_VIEW,          label: "View audit log",           group: "Audit" },
  { key: CAPS.ADMINS_MANAGE,       label: "Manage administrators",    group: "Admin", reserved: true },
  { key: CAPS.DESTRUCTIVE,         label: "Authorize destructive actions", group: "Admin", reserved: true },
];

export const ALL_CAPS = CAPABILITIES.map((c) => c.key);

// Reserved capabilities: Owner-only, and can NEVER be granted to another role,
// even by an explicit permission override. This is the hard guarantee behind
// "only the Platform Owner authorizes destructive actions / controls admins."
export const RESERVED_CAPS = new Set([
  CAPS.FINANCE_RECONCILE,
  CAPS.ADMINS_MANAGE,
  CAPS.DESTRUCTIVE,
]);

export function isReservedCap(cap) { return RESERVED_CAPS.has(cap); }

// ── Default role → capability matrix (confirmed with owner) ───────────────────
// Owner is handled specially (gets EVERYTHING) and is intentionally omitted here.
export const ROLE_DEFAULTS = {
  [ROLES.ADMIN]: new Set([
    CAPS.TENANTS_VIEW, CAPS.TENANTS_EDIT,
    CAPS.SUPPORT_VIEW, CAPS.DIAGNOSTICS_VIEW,
    CAPS.USAGE_VIEW, CAPS.STORAGE_VIEW,
    CAPS.FINANCE_VIEW,              // view-only finances (no config edit, no reconcile)
    CAPS.AUDIT_VIEW,
  ]),
  [ROLES.SUPPORT]: new Set([
    CAPS.TENANTS_VIEW,
    CAPS.SUPPORT_VIEW, CAPS.DIAGNOSTICS_VIEW,
    CAPS.USAGE_VIEW, CAPS.STORAGE_VIEW,
    CAPS.AUDIT_VIEW,
    // NO finance.* — cannot see sensitive financials or move money.
  ]),
  [ROLES.FINANCE]: new Set([
    CAPS.USAGE_VIEW, CAPS.STORAGE_VIEW,
    CAPS.FINANCE_VIEW, CAPS.FINANCE_CONFIG_EDIT,
    CAPS.AUDIT_VIEW,
    // NO tenants.edit, NO finance.reconcile (Owner-only).
  ]),
  [ROLES.AUDITOR]: new Set([
    CAPS.TENANTS_VIEW,
    CAPS.SUPPORT_VIEW, CAPS.DIAGNOSTICS_VIEW,
    CAPS.USAGE_VIEW, CAPS.STORAGE_VIEW,
    CAPS.FINANCE_VIEW,
    CAPS.AUDIT_VIEW,
    // Pure read — zero write/reserved caps.
  ]),
};

// Default capability set for a role, as a plain string array.
export function defaultCapsForRole(role) {
  if (role === ROLES.OWNER) return ALL_CAPS.slice();
  const set = ROLE_DEFAULTS[role];
  return set ? [...set] : [];
}

// ── Effective capabilities ────────────────────────────────────────────────────
// Merge a role's defaults with per-admin overrides:
//   overrides = { "<cap>": true | false }
//   effective = override when the cap is present in overrides, else the default.
// Hard guarantees:
//   • Owner always gets ALL capabilities; overrides are ignored for the owner.
//   • Reserved caps are force-denied for every non-owner role, EVEN IF an
//     override tries to grant them (`true`). This cannot be bypassed.
// Returns a Set of effective capability strings.
export function effectiveCaps(role, overrides = {}) {
  if (role === ROLES.OWNER) return new Set(ALL_CAPS);

  const result = new Set(defaultCapsForRole(role));
  const ov = overrides && typeof overrides === "object" ? overrides : {};

  for (const cap of ALL_CAPS) {
    if (!(cap in ov)) continue;            // no override → keep default
    if (ov[cap] === true) {
      if (isReservedCap(cap)) continue;    // reserved caps never granted to non-owner
      result.add(cap);
    } else if (ov[cap] === false) {
      result.delete(cap);                  // explicit deny always honored
    }
    // any other value → ignore (treat as "no override")
  }
  // Belt-and-suspenders: strip any reserved cap that slipped through.
  for (const rc of RESERVED_CAPS) result.delete(rc);
  return result;
}

export function roleCan(role, cap, overrides = {}) {
  return effectiveCaps(role, overrides).has(cap);
}

// Sanitize an overrides object coming from the client: keep only known caps,
// drop reserved caps entirely (they can't be overridden), coerce to booleans.
export function sanitizeOverrides(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const cap of ALL_CAPS) {
    if (!(cap in raw)) continue;
    if (isReservedCap(cap)) continue;      // never store an override for a reserved cap
    if (raw[cap] === true || raw[cap] === false) out[cap] = raw[cap];
  }
  return out;
}

export function isAssignableRole(role) { return ASSIGNABLE_ROLES.includes(role); }
