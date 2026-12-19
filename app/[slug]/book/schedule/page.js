"use client";

import { useState, useEffect, useMemo } from "react";
import { useParams } from "next/navigation";
import { useBookingStore } from "@/store/bookingStore";
import { useBookingNav, useBookingPreview } from "@/components/booking/previewContext";
import StepProgress from "@/components/booking/StepProgress";
import { bookingAnalytics } from "@/lib/bookingAnalytics";

const DAYS   = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

function buildCalendar(year, month) {
  const firstDay    = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  return cells;
}

function formatTime12(t) {
  if (!t || typeof t !== "string") return "";
  const [hStr, mStr] = t.split(":");
  let h = parseInt(hStr, 10);
  if (Number.isNaN(h)) return ""; // not a valid "HH:MM" (e.g. a stale "morning")
  const m = mStr || "00";
  const ampm = h >= 12 ? "PM" : "AM";
  if (h > 12) h -= 12;
  if (h === 0) h = 12;
  return `${h}:${m} ${ampm}`;
}

// A valid clock time the slot grid can offer/select.
const isClockTime = (t) => typeof t === "string" && /^\d{1,2}:\d{2}$/.test(t);

function minutesToTime(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const P = "var(--color-primary, #3486cf)";
const A = "var(--color-accent, #c9a96e)";

const SCH_CSS = `
.sch-wrap{max-width:1150px;margin:0 auto;padding:0 16px 148px;}
.sch-back{background:none;border:none;color:#6B7280;font-size:13px;font-weight:600;cursor:pointer;padding:14px 2px 2px;display:inline-flex;align-items:center;gap:4px;}
.sch-back:hover{color:#374151;}
.sch-head{padding:6px 0 20px;}
.sch-head h1{font-size:30px;font-weight:800;letter-spacing:-0.03em;color:#181B20;line-height:1.1;}
.sch-head p{font-size:14px;color:#6B7280;margin-top:4px;}
.sch-grid{display:grid;grid-template-columns:1fr;gap:18px;align-items:start;}
@media(min-width:960px){.sch-grid{grid-template-columns:48fr 52fr;}}
.sch-card{background:#fff;border:1px solid #EEF0F3;border-radius:18px;box-shadow:0 1px 2px rgba(16,24,40,.04);padding:22px;}
.sch-divider{height:1px;background:#F1F2F4;margin:20px 0 18px;}
.sch-eyebrow{font-size:11px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:#9CA3AF;}
.sch-eyebrow-lg{display:block;margin-bottom:16px;}
.sch-times-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:10px;}
.sch-tz{font-size:11px;color:#9CA3AF;font-weight:500;white-space:nowrap;}
.sch-times{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;}
@media(max-width:380px){.sch-times{grid-template-columns:repeat(2,1fr);}}
.sch-slot{position:relative;min-height:44px;display:flex;align-items:center;justify-content:center;padding:8px 6px;border:1.5px solid #E5E7EB;border-radius:12px;background:#fff;color:#374151;font-size:14px;font-weight:500;cursor:pointer;transition:all .14s;}
.sch-slot:hover{border-color:var(--p);background:color-mix(in srgb,var(--p) 6%,#fff);}
.sch-slot.on{border-color:var(--p);background:var(--p);color:#fff;font-weight:600;}
.sch-sug{position:absolute;top:-8px;right:-6px;font-size:9px;font-weight:700;background:#F59E0B;color:#fff;padding:2px 6px;border-radius:999px;line-height:1;}
.sch-hint{font-size:13px;color:#9CA3AF;line-height:1.5;padding:6px 0;}
.sch-note{font-size:11.5px;color:#9CA3AF;margin-top:12px;line-height:1.5;}
.sch-tw{margin-top:22px;padding-top:18px;border-top:1px solid #F1F2F4;}
.sch-sunset{background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:8px 12px;margin-bottom:12px;font-size:12px;color:#B45309;}
.sch-tw-summary{background:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;padding:12px 14px;}
.sch-tw-row{display:flex;align-items:center;justify-content:space-between;padding:4px 0;}
.sch-tw-k{font-size:12px;color:#92400E;font-weight:500;}
.sch-tw-v{font-size:14px;color:#0F172A;font-weight:700;}
.sch-approval{display:flex;gap:10px;align-items:flex-start;background:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;padding:12px 14px;margin-top:18px;}
.sch-approval p{font-size:12px;color:#B45309;line-height:1.5;}
.sch-spin{display:flex;align-items:center;gap:10px;justify-content:center;padding:28px 0;color:#9CA3AF;font-size:14px;}
.sch-spin span.d{width:16px;height:16px;border:2px solid #E5E7EB;border-top-color:var(--p);border-radius:50%;animation:schspin .7s linear infinite;}
@keyframes schspin{to{transform:rotate(360deg);}}
.sch-empty{background:#FFFBEB;border:1px solid #FDE68A;border-radius:12px;padding:12px 14px;font-size:13px;color:#B45309;}
.sch-q{padding-top:16px;margin-top:16px;border-top:1px solid #F1F2F4;}
.sch-q:first-of-type{padding-top:0;margin-top:0;border-top:none;}
.sch-qlabel{display:block;font-size:14px;font-weight:600;color:#181B20;margin-bottom:10px;}
.sch-qlabel .req{color:#EF4444;margin-left:3px;}
.sch-qlabel .opt{color:#9CA3AF;font-weight:400;margin-left:5px;font-size:12.5px;}
.sch-opts{display:flex;flex-direction:column;gap:8px;}
.sch-opts-row{flex-direction:row;flex-wrap:wrap;}
.sch-opts-row .sch-opt{flex:1 1 0;min-width:120px;}
.sch-opt{display:flex;align-items:center;gap:10px;min-height:44px;padding:10px 14px;border:1.5px solid #E5E7EB;border-radius:12px;background:#fff;color:#374151;font-size:14px;text-align:left;cursor:pointer;transition:all .14s;}
.sch-opt:hover{border-color:#C7D2DD;}
.sch-opt.on{border-color:var(--p);background:color-mix(in srgb,var(--p) 8%,#fff);color:#0F172A;font-weight:600;}
.sch-opt-center{justify-content:center;}
.sch-radio{width:18px;height:18px;border-radius:50%;border:2px solid #CBD5E1;flex-shrink:0;position:relative;transition:all .14s;}
.sch-opt.on .sch-radio{border-color:var(--p);}
.sch-opt.on .sch-radio:after{content:"";position:absolute;inset:3px;border-radius:50%;background:var(--p);}
.sch-opt-label{line-height:1.3;}
.sch-photogs{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;}
.sch-photog{padding:12px 6px;border:1.5px solid #E5E7EB;border-radius:12px;background:#fff;cursor:pointer;text-align:center;transition:all .14s;}
.sch-photog.on{border-color:var(--p);background:color-mix(in srgb,var(--p) 6%,#fff);}
.sch-photog .av{width:38px;height:38px;border-radius:50%;margin:0 auto 7px;object-fit:cover;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:#fff;}
.sch-photog .nm{font-size:10.5px;font-weight:600;color:#181B20;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.sch-sbar{position:fixed;left:0;right:0;bottom:0;z-index:60;background:#fff;border-top:1px solid #EEF0F3;box-shadow:0 -6px 24px -14px rgba(24,27,32,.22);padding:12px max(16px,env(safe-area-inset-left)) calc(12px + env(safe-area-inset-bottom));}
.sch-sbar .inner{max-width:1150px;margin:0 auto;display:flex;align-items:center;gap:16px;}
.sch-sbar .ml{flex:1;min-width:0;}
.sch-sbar .ml b{display:block;font-size:15px;font-weight:800;color:#181B20;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.sch-sbar .ml s{text-decoration:none;display:block;font-size:12.5px;color:#6B7280;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.sch-cta{height:50px;padding:0 24px;border:none;border-radius:12px;background:var(--p);color:#fff;font-size:15px;font-weight:700;white-space:nowrap;display:flex;align-items:center;gap:8px;cursor:pointer;transition:all .15s;}
.sch-cta:hover{filter:brightness(.94);}
.sch-cta:disabled{opacity:.4;cursor:not-allowed;filter:none;}
@media(max-width:620px){.sch-head h1{font-size:25px;}.sch-cta{padding:0 16px;font-size:14px;}.sch-sbar .ml b{font-size:14px;}}
`;

export default function TenantSchedulePage() {
  const params = useParams();
  const router = useBookingNav();
  const preview = useBookingPreview();
  const isPreview = !!preview?.enabled;
  const slug   = params.slug;

  const {
    preferredDate, preferredTime, twilightTime, photographerId,
    packageIds, serviceIds,
    lat, lng,
    address, city, state, zip,
    tenantId, formSlug,
    customFields, setCustomFields,
    setSchedule, nextStep, prevStep,
  } = useBookingStore();

  const [slots,                   setSlots]                   = useState(null);
  const [slotsLoading,            setSlotsLoading]            = useState(false);
  const [availMode,               setAvailMode]               = useState("slots");
  const [workingDays,             setWorkingDays]             = useState(["mon","tue","wed","thu","fri"]);
  const [catalog,                 setCatalog]                 = useState(null);
  const [sunsetTime,              setSunsetTime]              = useState(null);
  const [sunsetLoading,           setSunsetLoading]           = useState(false);
  // Fail-closed flag: true once a sunset lookup for the current date/location
  // has completed WITHOUT yielding a usable time. We never substitute an
  // arbitrary twilight time; instead we surface an error and block continuing.
  const [sunsetError,             setSunsetError]             = useState(false);
  const [requireScheduleApproval, setRequireScheduleApproval] = useState(false);
  // Custom intake questions — collected here (not on the opening Property step) so
  // leads aren't overwhelmed with questions before they've seen the Services screen.
  const [configFields, setConfigFields] = useState([]);
  const [fieldValues,  setFieldValues]  = useState(customFields || {});
  const [maxAdvanceDays,          setMaxAdvanceDays]          = useState(0);   // 0 = no limit
  const [minNoticeHours,          setMinNoticeHours]          = useState(0);
  // Local twilight input — only committed to store on explicit confirm so the panel doesn't
  // auto-jump while the user is still typing
  const [twilightInputVal,        setTwilightInputVal]        = useState(twilightTime || "");
  const [twilightConfirmed,       setTwilightConfirmed]       = useState(!!twilightTime);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Booking window bounds from tenant settings.
  // minDate: earliest bookable day (respects minimum-notice hours, rounded up to whole days).
  // maxDate: latest bookable day (maxAdvanceDays after today). 0 = no max.
  const minDate = useMemo(() => {
    const d = new Date(today);
    if (minNoticeHours > 0) d.setDate(d.getDate() + Math.ceil(minNoticeHours / 24));
    return d;
  }, [minNoticeHours]); // eslint-disable-line react-hooks/exhaustive-deps
  const maxDate = useMemo(() => {
    if (!maxAdvanceDays || maxAdvanceDays <= 0) return null;
    const d = new Date(today);
    d.setDate(d.getDate() + maxAdvanceDays);
    return d;
  }, [maxAdvanceDays]); // eslint-disable-line react-hooks/exhaustive-deps

  const [calYear,  setCalYear]  = useState(today.getFullYear());
  const [calMonth, setCalMonth] = useState(today.getMonth());

  useEffect(() => {
    const applyCatalog = (data) => {
      setCatalog(data);
      const av = data.bookingConfig?.availability;
      if (av?.mode) setAvailMode(av.mode);
      if (av?.businessHours?.days?.length) setWorkingDays(av.businessHours.days);
      if (data.bookingConfig?.requireScheduleApproval) setRequireScheduleApproval(true);
      if (av?.maxAdvanceDays != null) setMaxAdvanceDays(Number(av.maxAdvanceDays) || 0);
      if (av?.minNoticeHours != null) setMinNoticeHours(Number(av.minNoticeHours) || 0);
      // Custom intake questions: the active form's own fields take priority,
      // falling back to the tenant's account-default custom fields.
      if (Array.isArray(data.form?.customFields) && data.form.customFields.length) {
        setConfigFields(data.form.customFields);
      } else if (data.bookingConfig?.customFields?.length) {
        setConfigFields(data.bookingConfig.customFields);
      } else {
        setConfigFields([]);
      }
    };
    // Preview: the editor supplies the freshly-resolved (unsaved) catalog — use
    // it directly and make no network call (§2/§8).
    if (isPreview) { if (preview.catalog) applyCatalog(preview.catalog); return; }
    // Pass the active form so the catalog resolves per-form overrides (e.g. a
    // form that sets "require schedule approval"). No form → tenant defaults.
    const url = `/api/tenant-public/${slug}/catalog${formSlug ? `?form=${encodeURIComponent(formSlug)}` : ""}`;
    fetch(url)
      .then((r) => r.json())
      .then(applyCatalog)
      .catch(() => {});
  }, [slug, formSlug, isPreview, preview?.catalog]);

  const isTwilightBooking = useMemo(() => {
    if (!catalog) return false;
    const selServices = (catalog.services || []).filter((s) => serviceIds.includes(s.id));
    const selPackages = (catalog.packages || []).filter((p) => (packageIds || []).includes(p.id));
    const pkgIncludedServices = selPackages.flatMap((pkg) =>
      pkg.includes?.length ? (catalog.services || []).filter((s) => pkg.includes.includes(s.id)) : []
    );
    const all = [...selServices, ...selPackages, ...pkgIncludedServices];
    // PHYSICAL twilight only. Trigger auto twilight scheduling solely on the
    // explicit, admin-controlled `isTwilight` flag — never on the product name.
    // Digital/virtual twilight (a post-processing edit, e.g. "Digital Twilight
    // Images") has isTwilight=false and must NEVER generate a physical twilight
    // appointment, even though its name contains "twilight".
    return all.some((s) => s.isTwilight === true);
  }, [catalog, serviceIds, packageIds]);

  // Twilight-ONLY: physical twilight purchased with no accompanying daytime
  // shoot. Then there is a single appointment (the twilight shoot) — no separate
  // daytime time is chosen or required, and only one calendar/email event is
  // generated downstream. When a daytime shoot is also purchased, both the
  // daytime time (grid) and the auto twilight time are used → two appointments.
  const isTwilightOnly = useMemo(() => {
    if (!isTwilightBooking || !catalog) return false;
    const selServices = (catalog.services || []).filter((s) => serviceIds.includes(s.id));
    const selPackages = (catalog.packages || []).filter((p) => (packageIds || []).includes(p.id));
    const pkgIncludedServices = selPackages.flatMap((pkg) =>
      pkg.includes?.length ? (catalog.services || []).filter((s) => pkg.includes.includes(s.id)) : []
    );
    const all = [...selServices, ...selPackages, ...pkgIncludedServices];
    // Twilight-only when every selected shoot item is a twilight item (i.e. no
    // non-twilight daytime shoot is present in the order).
    return all.length > 0 && all.every((s) => s.isTwilight === true);
  }, [isTwilightBooking, catalog, serviceIds, packageIds]);

  // For twilight-only bookings there is no daytime slot to pick; anchor the
  // booking's primary time to the auto-calculated twilight time so every
  // downstream consumer (record, confirmation, dashboard) has a start time.
  useEffect(() => {
    if (isTwilightOnly && twilightTime && preferredTime !== twilightTime) {
      setSchedule({ preferredTime: twilightTime });
    }
  }, [isTwilightOnly, twilightTime, preferredTime, setSchedule]);

  useEffect(() => {
    if (!isTwilightBooking || !preferredDate) return;
    const fullAddress = [address, city, state, zip].filter(Boolean).join(", ");
    if (!lat && !lng && !fullAddress) return;

    setSunsetLoading(true);
    setSunsetTime(null);
    setSunsetError(false);
    // Clear any prior auto-calculated twilight time while we recompute, so a
    // stale time can never carry over to a new date/location.
    setTwilightInputVal("");
    setSchedule({ twilightTime: null });
    setTwilightConfirmed(false);

    const qs = new URLSearchParams({ date: preferredDate });
    if (lat && lng) { qs.set("lat", lat); qs.set("lng", lng); }
    else if (fullAddress) { qs.set("address", fullAddress); }

    fetch(`/api/${slug}/sunset?${qs}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.sunsetTime && data.suggestedTime) {
          setSunsetTime(data.sunsetTime);
          setTwilightInputVal(data.suggestedTime);
          setSchedule({ twilightTime: data.suggestedTime });
          setTwilightConfirmed(true);
        } else {
          // Fail-closed: no reliable sunset → do NOT guess a time.
          setSunsetError(true);
        }
      })
      .catch(() => setSunsetError(true))
      .finally(() => setSunsetLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTwilightBooking, preferredDate, lat, lng]);

  // A legacy/persisted preferredTime from the old preference flow (e.g.
  // "morning") isn't a real clock slot — clear it so it never renders as
  // "NaN:00 AM" or lets the user continue without picking an available time.
  useEffect(() => {
    if (preferredTime && !isClockTime(preferredTime)) {
      setSchedule({ preferredTime: "" });
    }
  }, [preferredTime, setSchedule]);

  useEffect(() => {
    if (!preferredDate) { setSlots(null); return; }
    setSlotsLoading(true);
    setSlots(null);
    fetch(`/api/tenant-public/${slug}/availability?date=${preferredDate}`)
      .then((r) => r.json())
      .then((data) => setSlots(data.slots || []))
      .catch(() => setSlots([]))
      .finally(() => setSlotsLoading(false));
  }, [preferredDate, slug]);

  const cells = buildCalendar(calYear, calMonth);

  let selectedYear = null, selectedMonth = null, selectedDay = null;
  if (preferredDate) {
    const [y, m, d] = preferredDate.split("-").map(Number);
    selectedYear = y; selectedMonth = m - 1; selectedDay = d;
  }

  function selectDay(day) {
    if (!day) return;
    const date = new Date(calYear, calMonth, day);
    date.setHours(0, 0, 0, 0);
    if (date < today) return;
    const iso = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    setSchedule({ preferredDate: iso, preferredTime: "", twilightTime: null });
    setSunsetTime(null);
    setTwilightInputVal("");
    setTwilightConfirmed(false);
  }

  function prevMonth() {
    if (calMonth === 0) { setCalYear(y => y - 1); setCalMonth(11); }
    else setCalMonth(m => m - 1);
  }
  function nextMonth() {
    if (calMonth === 11) { setCalYear(y => y + 1); setCalMonth(0); }
    else setCalMonth(m => m + 1);
  }

  const isPrevDisabled = calYear === today.getFullYear() && calMonth <= today.getMonth();
  // Disable forward nav once the viewed month is at/after the month containing maxDate.
  const isNextDisabled = maxDate
    ? (calYear > maxDate.getFullYear() || (calYear === maxDate.getFullYear() && calMonth >= maxDate.getMonth()))
    : false;
  const formattedDate  = preferredDate
    ? new Date(preferredDate + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })
    : null;

  function handleCustomField(id, value) {
    const updated = { ...fieldValues, [id]: value };
    setFieldValues(updated);
    if (setCustomFields) setCustomFields(updated);
  }

  const requiredCustom    = configFields.filter((f) => f.required);
  const allRequiredFilled = requiredCustom.every((f) => String(fieldValues[f.id] ?? "").trim());

  const canContinue =
    preferredDate &&
    // Twilight-only: no daytime slot required (time is the auto twilight).
    // Otherwise a real daytime clock slot must be chosen.
    (isTwilightOnly ? !!twilightTime : isClockTime(preferredTime)) &&
    // Any physical-twilight booking must have a successfully auto-calculated
    // twilight time (fail-closed: never continue on a failed sunset calc).
    (!isTwilightBooking || !!twilightTime) &&
    allRequiredFilled;
  const photographers = catalog?.photographers || [];

  // Timezone label shown alongside the time slots.
  const tzLabel = useMemo(() => {
    try {
      const parts = new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(new Date());
      return parts.find((p) => p.type === "timeZoneName")?.value || "";
    } catch { return ""; }
  }, []);

  // Twilight is AUTO-CALCULATED from the property location + date + the tenant's
  // configured twilight offset (see the sunset effect above). There is no
  // customer-selectable grid of arbitrary times: the only twilight start we ever
  // use is the one derived from the real local sunset. `twilightTime` in the
  // store is that auto value (or null when it couldn't be computed).

  // Sticky-bar summary + contextual guidance when incomplete.
  const summaryParts = [];
  if (formattedDate) summaryParts.push(formattedDate);
  if (!isTwilightOnly && isClockTime(preferredTime)) summaryParts.push(formatTime12(preferredTime) + (isTwilightBooking ? " daytime" : ""));
  if (isTwilightBooking && twilightTime) summaryParts.push("Twilight " + formatTime12(twilightTime));

  let guidance = "";
  // No date yet: the bold title already reads "Select a date and time", so we
  // don't repeat it in the sub-line.
  if (!preferredDate) guidance = "";
  else if (!isTwilightOnly && !isClockTime(preferredTime)) guidance = "Pick an available time.";
  else if (isTwilightBooking && sunsetLoading) guidance = "Calculating your twilight time…";
  else if (isTwilightBooking && sunsetError) guidance = "We couldn't calculate twilight for this location — check the address or contact us.";
  else if (isTwilightBooking && !twilightTime) guidance = "Calculating your twilight time…";
  else if (!allRequiredFilled) guidance = "Answer the required questions to continue.";

  // Render one booking question with visible one-click options where the form
  // configures them (single-choice = radio-style, dropdown preserved).
  function renderQuestion(field) {
    const val = fieldValues[field.id] ?? "";
    const clearable = !field.required;

    if (field.type === "select") {
      const opts = (field.options || []).filter(Boolean);
      if (field.display === "dropdown") {
        return (
          <select value={val} onChange={(e) => handleCustomField(field.id, e.target.value)} className="input-field">
            <option value="">Select…</option>
            {opts.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        );
      }
      const allShort = opts.length <= 3 && opts.every((o) => (o?.length || 0) <= 14);
      return (
        <div className={`sch-opts ${allShort ? "sch-opts-row" : ""}`} style={{ ["--p"]: P }}>
          {opts.map((o) => {
            const on = val === o;
            return (
              <button type="button" key={o} className={`sch-opt ${allShort ? "sch-opt-center" : ""} ${on ? "on" : ""}`}
                onClick={() => handleCustomField(field.id, on && clearable ? "" : o)}>
                <span className="sch-radio" />
                <span className="sch-opt-label">{o}</span>
              </button>
            );
          })}
        </div>
      );
    }

    if (field.type === "checkbox") {
      return (
        <div className="sch-opts sch-opts-row" style={{ ["--p"]: P }}>
          {[["yes","Yes"],["no","No"]].map(([v, label]) => {
            const on = val === v;
            return (
              <button type="button" key={v} className={`sch-opt sch-opt-center ${on ? "on" : ""}`}
                onClick={() => handleCustomField(field.id, on && clearable ? "" : v)}>
                <span className="sch-radio" />
                <span className="sch-opt-label">{label}</span>
              </button>
            );
          })}
        </div>
      );
    }

    if (field.type === "textarea") {
      return (
        <textarea value={val} rows={3} onChange={(e) => handleCustomField(field.id, e.target.value)}
          className="input-field" style={{ resize: "vertical" }} />
      );
    }

    return (
      <input
        type={field.type === "phone" ? "tel" : (["number", "email"].includes(field.type) ? field.type : "text")}
        value={val}
        onChange={(e) => handleCustomField(field.id, e.target.value)}
        className="input-field" />
    );
  }

  return (
    <div className="min-h-screen">
      <StepProgress current="schedule" />
      <style>{SCH_CSS}</style>

      <div className="sch-wrap" style={{ ["--p"]: P }}>
        <button onClick={() => router.push(prevStep("schedule"))} className="sch-back">← Back</button>

        <div className="sch-head">
          <h1>Schedule Your Shoot</h1>
          <p>{isTwilightOnly
            ? "Choose a date — your twilight time is calculated automatically around sunset."
            : isTwilightBooking
            ? "Choose a date and daytime — your twilight time is calculated automatically around sunset."
            : "Choose a date and time that works for you."}</p>
        </div>

        <div className="sch-grid">

          {/* ── Left: calendar + times ── */}
          <div className="sch-card">
            {/* Month navigation */}
            <div className="flex items-center justify-between mb-6">
              <button onClick={prevMonth} disabled={isPrevDisabled}
                className="w-8 h-8 flex items-center justify-center rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed hover:bg-gray-50"
                style={isPrevDisabled ? {} : { color: P }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
              </button>
              <p className="text-base font-semibold text-[#0F172A]">{MONTHS[calMonth]} {calYear}</p>
              <button onClick={nextMonth} disabled={isNextDisabled}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                style={isNextDisabled ? {} : { color: P }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>

            {/* Day-of-week labels */}
            <div className="grid grid-cols-7 mb-2">
              {DAYS.map((d) => (
                <div key={d} className="text-center text-[11px] font-semibold text-gray-300 py-1 tracking-wide">{d}</div>
              ))}
            </div>

            {/* Day cells */}
            <div className="grid grid-cols-7 gap-y-1">
              {cells.map((day, i) => {
                if (!day) return <div key={`e-${i}`} />;
                const cellDate = new Date(calYear, calMonth, day);
                cellDate.setHours(0, 0, 0, 0);
                const DAY_KEYS  = ["sun","mon","tue","wed","thu","fri","sat"];
                const dayKey    = DAY_KEYS[cellDate.getDay()];
                const isPast    = cellDate < today;
                const isOffDay  = !workingDays.includes(dayKey);
                const isBeforeMin = cellDate < minDate;
                const isAfterMax  = maxDate && cellDate > maxDate;
                const isDisabled = isPast || isOffDay || isBeforeMin || isAfterMax;
                const isToday   = cellDate.getTime() === today.getTime();
                const isSelected = selectedYear === calYear && selectedMonth === calMonth && selectedDay === day;

                return (
                  <button key={day} onClick={() => !isDisabled && selectDay(day)} disabled={isDisabled}
                    className={`relative mx-auto w-10 h-10 rounded-full text-sm transition-all duration-150 font-medium flex items-center justify-center
                      ${isDisabled ? "text-gray-200 cursor-not-allowed" : "cursor-pointer"}`}
                    style={
                      isSelected
                        ? { backgroundColor: P, color: "white" }
                        : isToday
                        ? { border: `1.5px solid color-mix(in srgb, ${P} 40%, transparent)`, color: P }
                        : {}
                    }
                    onMouseEnter={(e) => { if (!isDisabled && !isSelected) e.currentTarget.style.backgroundColor = `color-mix(in srgb, ${P} 8%, transparent)`; }}
                    onMouseLeave={(e) => { if (!isDisabled && !isSelected) e.currentTarget.style.backgroundColor = "transparent"; }}
                  >
                    {day}
                    {isToday && !isSelected && (
                      <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full" style={{ backgroundColor: P, opacity: 0.5 }} />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="sch-divider" />

            {/* Times — directly under the calendar, always visible */}
            {!preferredDate ? (
              <p className="sch-hint">Select a date on the calendar to see available times.</p>
            ) : isTwilightOnly ? (
              <>
                <div className="sch-times-head">
                  <span className="sch-eyebrow">Twilight shoot</span>
                  {tzLabel && <span className="sch-tz">Times shown in {tzLabel}</span>}
                </div>
                <p className="sch-note">This is a twilight shoot — the start time is calculated automatically around local sunset (shown below). No separate daytime visit is scheduled.</p>
              </>
            ) : slotsLoading ? (
              <div className="sch-spin"><span className="d" />Checking availability…</div>
            ) : slots && slots.length === 0 ? (
              <div className="sch-empty">No available times on this date. Please choose another day.</div>
            ) : slots ? (
              <>
                <div className="sch-times-head">
                  <span className="sch-eyebrow">{isTwilightBooking ? "Daytime" : "Available times"}</span>
                  {tzLabel && <span className="sch-tz">Times shown in {tzLabel}</span>}
                </div>
                <div className="sch-times">
                  {slots.map((t) => (
                    <button key={t} type="button" onClick={() => setSchedule({ preferredTime: t })}
                      className={`sch-slot ${preferredTime === t ? "on" : ""}`}>
                      {formatTime12(t)}
                    </button>
                  ))}
                </div>
                {availMode !== "real" && slots.length > 0 && (
                  <p className="sch-note">Select your preferred time — we&apos;ll confirm via email within 24 hours.</p>
                )}
              </>
            ) : null}

            {/* Twilight start — AUTO-CALCULATED, read-only summary (no grid).
                Combined bookings show it once a daytime time is chosen;
                twilight-only bookings show it as soon as the date is picked. */}
            {isTwilightBooking && preferredDate && (isTwilightOnly || preferredTime) && (
              <div className="sch-tw">
                <div className="sch-times-head">
                  <span className="sch-eyebrow">Twilight photography</span>
                </div>
                {sunsetLoading ? (
                  <div className="sch-spin"><span className="d" />Calculating twilight time…</div>
                ) : sunsetError || !twilightTime ? (
                  <div className="sch-approval">
                    <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="#F59E0B" strokeWidth="2" style={{ flexShrink: 0, marginTop: 1 }}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                    </svg>
                    <p><strong>We couldn&apos;t calculate the twilight time</strong> for this property and date. Please double-check the property address, or contact us and we&apos;ll confirm the exact time.</p>
                  </div>
                ) : (
                  <div className="sch-tw-summary">
                    <div className="sch-tw-row">
                      <span className="sch-tw-k">Twilight arrival</span>
                      <span className="sch-tw-v">{formatTime12(twilightTime)}</span>
                    </div>
                    {sunsetTime && (
                      <div className="sch-tw-row">
                        <span className="sch-tw-k">Local sunset</span>
                        <span className="sch-tw-v">{formatTime12(sunsetTime)}</span>
                      </div>
                    )}
                    <p className="sch-note" style={{ marginTop: 8 }}>
                      Calculated automatically from the property location and date so the shoot lands at the ideal twilight light.
                    </p>
                  </div>
                )}
              </div>
            )}

            {requireScheduleApproval && preferredTime && (
              <div className="sch-approval">
                <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="#F59E0B" strokeWidth="2" style={{ flexShrink: 0, marginTop: 1 }}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                </svg>
                <p><strong>Time not guaranteed.</strong> Our team will confirm your exact time within 24 hours.</p>
              </div>
            )}
          </div>

          {/* ── Right: booking questions ── */}
          <div className="sch-card">
            <span className="sch-eyebrow sch-eyebrow-lg">Booking details</span>

            {photographers.length > 0 && (
              <div className="sch-q">
                <label className="sch-qlabel">Preferred photographer <span className="opt">(optional)</span></label>
                <div className="sch-photogs" style={{ ["--p"]: P }}>
                  <button type="button" onClick={() => setSchedule({ photographerId: null })}
                    className={`sch-photog ${!photographerId ? "on" : ""}`}>
                    <div className="av" style={{ background: "#F3F4F6" }}>
                      <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="#9CA3AF" strokeWidth="1.8">
                        <circle cx="12" cy="8" r="4"/><path strokeLinecap="round" d="M4 20c0-4 3.582-7 8-7s8 3 8 7"/>
                      </svg>
                    </div>
                    <div className="nm" style={{ color: "#9CA3AF" }}>Any</div>
                  </button>
                  {photographers.map((p) => (
                    <button key={p.id} type="button" onClick={() => setSchedule({ photographerId: p.id })}
                      className={`sch-photog ${photographerId === p.id ? "on" : ""}`}>
                      {p.photoUrl ? (
                        <img src={p.photoUrl} alt={p.name} className="av" />
                      ) : (
                        <div className="av" style={{ background: p.color || "#6B7280" }}>{p.name?.[0]?.toUpperCase()}</div>
                      )}
                      <div className="nm">{p.name}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {configFields.map((field) => (
              <div key={field.id} className="sch-q">
                <label className="sch-qlabel">
                  {field.label}
                  {field.required
                    ? <span className="req">*</span>
                    : <span className="opt">(optional)</span>}
                </label>
                {renderQuestion(field)}
              </div>
            ))}

            {configFields.length === 0 && photographers.length === 0 && (
              <p className="sch-hint">No additional questions — pick a date and time to continue.</p>
            )}
          </div>
        </div>
      </div>

      {/* Sticky action bar — mirrors the Services step */}
      <div className="sch-sbar" style={{ ["--p"]: P }}>
        <div className="inner">
          <div className="ml">
            <b>{summaryParts[0] || "Select a date and time"}</b>
            <s>{!canContinue && guidance ? guidance : summaryParts.slice(1).join(" · ")}</s>
          </div>
          <button
            className="sch-cta"
            disabled={!canContinue}
            onClick={() => {
              bookingAnalytics.appointmentSelected({
                tenantId,
                date: preferredDate,
                twilight: isTwilightBooking,
                approvalRequired: requireScheduleApproval,
              });
              router.push(nextStep("schedule"));
            }}>
            Continue to Checkout →
          </button>
        </div>
      </div>

    </div>
  );
}
