"use client";

import { useRouter } from "next/navigation";
import { useBookingStore } from "@/store/bookingStore";

// Single 4-stage progress indicator for the whole booking flow:
// Property → Services → Schedule → Checkout. The sequence is driven by the
// store's bookingSteps() so a form that disables Property and/or Schedule
// collapses the bar automatically. `current` is a step KEY ("property" |
// "services" | "schedule" | "checkout").
//
// Styling is fully brand-driven via the scoped .bk-steps CSS in globals.css,
// which reads --color-primary / --on-primary (set per-tenant with an accessible
// foreground). No hardcoded tenant colors here.
export default function StepProgress({ current }) {
  const router    = useRouter();
  const steps     = useBookingStore((s) => s.bookingSteps());
  const stepLabel = useBookingStore((s) => s.stepLabel);
  const stepHref  = useBookingStore((s) => s.stepHref);

  const currentIdx = Math.max(0, steps.indexOf(current));
  const total      = steps.length;

  return (
    <div className="bk-steps-wrap">
      <div
        className="bk-steps"
        style={{ gridTemplateColumns: `repeat(${total}, 1fr)` }}
        role="list"
        aria-label={`Booking progress — step ${currentIdx + 1} of ${total}`}
      >
        {steps.map((key, i) => {
          const n      = i + 1;
          const done   = i < currentIdx;
          const active = i === currentIdx;
          const state  = done ? "done" : active ? "active" : "upcoming";

          // Completed stages are navigable — click to jump back and edit; data
          // is preserved by the store, so the earlier stage reopens pre-filled.
          const goBack = () => { if (done) router.push(stepHref(key)); };
          const onKey  = (e) => {
            if (done && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              router.push(stepHref(key));
            }
          };

          return (
            <div
              key={key}
              className="bk-step"
              role="listitem"
              data-state={state}
              data-fill={i <= currentIdx ? "1" : "0"}
              data-clickable={done ? "1" : "0"}
              aria-current={active ? "step" : undefined}
              onClick={goBack}
              onKeyDown={onKey}
              tabIndex={done ? 0 : undefined}
              title={done ? `Edit ${stepLabel(key)}` : undefined}
            >
              <span className="bk-dot" data-state={state}>
                {done ? (
                  <svg viewBox="0 0 12 9" fill="none" aria-hidden="true">
                    <path d="M1.5 4.8L4.4 7.5L10.5 1.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                ) : (
                  <span aria-hidden="true">{n}</span>
                )}
              </span>
              <span className="bk-label">{stepLabel(key)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
