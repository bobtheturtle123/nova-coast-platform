"use client";

import { useRouter } from "next/navigation";
import { useBookingStore } from "@/store/bookingStore";

const P = "var(--color-primary, #3486cf)";

// Single 4-stage progress indicator for the whole booking flow:
// Property → Services → Schedule → Checkout. The sequence is driven by the
// store's bookingSteps() so a form that disables Property and/or Schedule
// collapses the bar automatically. `current` is a step KEY ("property" |
// "services" | "schedule" | "checkout").
export default function StepProgress({ current }) {
  const router    = useRouter();
  const steps     = useBookingStore((s) => s.bookingSteps());
  const stepLabel = useBookingStore((s) => s.stepLabel);
  const stepHref  = useBookingStore((s) => s.stepHref);

  const currentIdx = Math.max(0, steps.indexOf(current));
  const total      = steps.length;
  const pct        = total > 1 ? (currentIdx / (total - 1)) * 100 : 100;

  return (
    <div className="w-full max-w-5xl mx-auto px-4 pt-8 pb-4">
      {/* Mobile */}
      <div className="flex items-center justify-between sm:hidden mb-1">
        <span className="text-xs text-gray-400 font-body">
          Step {currentIdx + 1} of {total} —{" "}
          <span style={{ color: P }} className="font-medium">{stepLabel(steps[currentIdx])}</span>
        </span>
        <span className="text-xs text-gray-300">{Math.round(pct)}%</span>
      </div>
      <div className="sm:hidden h-0.5 bg-gray-100 rounded-full">
        <div className="h-0.5 rounded-full transition-all duration-500" style={{ width: `${pct}%`, backgroundColor: P }} />
      </div>

      {/* Desktop */}
      <div className="hidden sm:flex items-center justify-between relative">
        <div className="absolute top-2.5 left-0 right-0 h-px" style={{ backgroundColor: "#e8e4de" }} />
        <div className="absolute top-2.5 left-0 h-px transition-all duration-500" style={{ width: `${pct}%`, backgroundColor: P }} />

        {steps.map((key, i) => {
          const n       = i + 1;
          const done    = i < currentIdx;
          const active  = i === currentIdx;

          // Completed stages are navigable — click to jump back and edit; data
          // is preserved by the store, so the earlier stage reopens pre-filled.
          const goBack = () => { if (done) router.push(stepHref(key)); };

          return (
            <div key={key} onClick={goBack}
              className="flex flex-col items-center z-10 gap-2"
              style={done ? { cursor: "pointer" } : undefined}
              title={done ? `Edit ${stepLabel(key)}` : undefined}>
              <div
                className="w-5 h-5 rounded-full flex items-center justify-center transition-all duration-300"
                style={
                  done || active
                    ? { backgroundColor: P, boxShadow: active ? `0 0 0 4px color-mix(in srgb, ${P} 15%, transparent)` : "none" }
                    : { backgroundColor: "white", border: "1px solid #e5e7eb" }
                }
              >
                {done ? (
                  <svg width="9" height="7" viewBox="0 0 9 7" fill="none">
                    <path d="M1 3.5L3.5 6L8 1" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                ) : (
                  <span className={`text-[9px] font-semibold ${active ? "text-white" : "text-gray-300"}`}>
                    {n}
                  </span>
                )}
              </div>
              <span
                className="text-[10px] font-body tracking-wider uppercase"
                style={active ? { color: P, fontWeight: 600 } : {}}
              >
                <span className={active ? "" : done ? "text-gray-400" : "text-gray-300"}>
                  {stepLabel(key)}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
