"use client";

/**
 * Shared presentational primitives for the tenant Settings workspace (Phase 3).
 * Pure UI — no business logic, no data fetching. They render the `.set-*`
 * classes defined in SETTINGS_CSS (app/dashboard/settings/page.js) so the whole
 * Settings surface looks like one system and behaves responsively on mobile
 * (labels/descriptions left, compact controls right; stacks under 640px).
 */

/** A card-level section with a title, optional description and header action. */
export function SettingsSection({ title, description, action, children, footer, className = "" }) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <div className="set-sec-head">
          <div className="set-sec-text">
            {title && <div className="set-sec-title">{title}</div>}
            {description && <div className="set-sec-desc">{description}</div>}
          </div>
          {action && <div className="set-sec-action">{action}</div>}
        </div>
      )}
      <div className="set-sec-body">{children}</div>
      {footer}
    </section>
  );
}

/**
 * A labelled row: label + optional description on the left, control on the right.
 * `stacked` forces the control onto its own full-width line (desktop too).
 * On mobile everything stacks automatically via CSS.
 */
export function SettingsField({ label, htmlFor, description, children, stacked = false, className = "" }) {
  return (
    <div className={`set-field ${stacked ? "set-field-stacked" : ""} ${className}`}>
      {(label || description) && (
        <div className="set-field-text">
          {label && (
            <label className="set-field-label" htmlFor={htmlFor}>
              {label}
            </label>
          )}
          {description && <div className="set-field-desc">{description}</div>}
        </div>
      )}
      <div className="set-field-control">{children}</div>
    </div>
  );
}

/** A standardized toggle row: text left, switch right (consistent placement everywhere). */
export function SettingsToggleRow({ label, description, checked, onChange, disabled = false, badge }) {
  return (
    <div className="set-field set-field-switch set-trow">
      <div className="set-trow-text">
        <div className="set-trow-label">
          {label}
          {badge}
        </div>
        {description && <div className="set-trow-desc">{description}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={!!checked}
        aria-label={typeof label === "string" ? label : undefined}
        disabled={disabled}
        onClick={() => !disabled && onChange?.(!checked)}
        className={`set-switch ${checked ? "on" : ""}`}
      >
        <span className="set-switch-knob" />
      </button>
    </div>
  );
}

/** Consistent save/discard footer. Renders only the controls that are wired. */
export function SettingsSaveFooter({ onSave, saving = false, saveLabel = "Save Changes", onDiscard, discardLabel = "Discard", disabled = false, note }) {
  return (
    <div className="set-savebar">
      {note && <div className="set-savebar-note">{note}</div>}
      {onDiscard && (
        <button type="button" className="set-btn-ghost" onClick={onDiscard} disabled={saving}>
          {discardLabel}
        </button>
      )}
      <button type="button" className="set-btn-primary" onClick={onSave} disabled={saving || disabled}>
        {saving ? "Saving…" : saveLabel}
      </button>
    </div>
  );
}

/** A compact navigation/shortcut row (e.g. "Manage Service Areas →"). */
export function SettingsNavRow({ label, sub, onClick, href }) {
  const inner = (
    <>
      <div className="set-navrow-text">
        <div>{label}</div>
        {sub && <div className="set-navrow-sub">{sub}</div>}
      </div>
      <svg className="set-navrow-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M9 18l6-6-6-6" />
      </svg>
    </>
  );
  if (href) {
    return (
      <a className="set-navrow" href={href}>
        {inner}
      </a>
    );
  }
  return (
    <button type="button" className="set-navrow" onClick={onClick} style={{ width: "100%", textAlign: "left" }}>
      {inner}
    </button>
  );
}

/** A collapsed-by-default disclosure for embed code, examples, advanced options. */
export function SettingsDisclosure({ summary, children, defaultOpen = false }) {
  return (
    <details className="set-disclose" open={defaultOpen}>
      <summary>
        <span>{summary}</span>
        <svg className="set-disclose-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M9 18l6-6-6-6" />
        </svg>
      </summary>
      <div className="set-disclose-body">{children}</div>
    </details>
  );
}
