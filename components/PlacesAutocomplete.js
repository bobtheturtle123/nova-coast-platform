"use client";

import { useEffect, useRef, useState, useCallback } from "react";


function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function parseResult(result) {
  const a = result.address || {};
  let streetNum  = a.house_number || "";
  const streetName = a.road || a.pedestrian || "";

  // Extract house number from display_name when structured field is absent.
  // LocationIQ autocomplete often omits house_number even when display_name has it.
  if (!streetNum && result.display_name) {
    const match = result.display_name.match(/^(\d+[A-Za-z]?(?:-\d+)?)\s/);
    if (match) streetNum = match[1];
  }

  // When house number is missing, prefer the full first segment of display_name
  // (e.g. "1234 Main St") over just the road field ("Main St").
  const address = streetNum
    ? [streetNum, streetName].filter(Boolean).join(" ")
    : (result.display_name?.split(",")[0]?.trim() || streetName || "");

  const city  = a.city || a.town || a.village || a.county || "";
  const state = a.state || "";
  const zip   = a.postcode || "";
  return {
    address,
    city,
    state,
    zip,
    fullAddress: result.display_name || address,
    lat: parseFloat(result.lat) || null,
    lng: parseFloat(result.lon) || null,
  };
}

export default function PlacesAutocomplete({
  value,
  onChange,
  onSelect,
  placeholder = "123 Main St",
  required = false,
  className,
  label,
}) {
  const [suggestions, setSuggestions] = useState([]);
  const [open,        setOpen]        = useState(false);
  const [inputVal,    setInputVal]    = useState(value || "");
  const containerRef  = useRef(null);
  const activeRef     = useRef(false);

  // Keep inputVal in sync with external value changes
  useEffect(() => { setInputVal(value || ""); }, [value]);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClick(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const fetchSuggestions = useCallback(
    debounce(async (q) => {
      if (!q || q.length < 3) { setSuggestions([]); return; }
      try {
        const res  = await fetch(`/api/autocomplete?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        if (Array.isArray(data)) {
          setSuggestions(data.slice(0, 6));
          setOpen(true);
        }
      } catch {
        setSuggestions([]);
      }
    }, 280),
    []
  );

  function handleChange(e) {
    const val = e.target.value;
    setInputVal(val);
    onChange?.(val);
    activeRef.current = true;
    fetchSuggestions(val);
  }

  function handleSelect(result) {
    const parsed = parseResult(result);
    // Autocomplete providers frequently return a street-level match with no house
    // number (e.g. "Camino De La Siesta" for a typed "5075 Camino De La Siesta").
    // If the user clearly typed a leading house number and the chosen result
    // dropped it, preserve the one they typed so the address stays accurate.
    const typedNum = (inputVal.match(/^\s*(\d+[A-Za-z]?(?:-\d+)?)\b/) || [])[1];
    if (typedNum && !/^\d/.test(parsed.address || "")) {
      parsed.address = `${typedNum} ${parsed.address}`.trim();
      if (parsed.fullAddress && !/^\d/.test(parsed.fullAddress)) {
        parsed.fullAddress = `${typedNum} ${parsed.fullAddress}`.trim();
      }
    }
    // Set input to just the street address ("1234 Main St"), not the full verbose
    // display_name. City / state / zip fill into their own fields via onSelect.
    setInputVal(parsed.address);
    setSuggestions([]);
    setOpen(false);
    activeRef.current = false;
    onChange?.(parsed.address);
    onSelect?.(parsed);
  }

  function handleKeyDown(e) {
    if (e.key === "Escape") { setOpen(false); setSuggestions([]); }
  }

  return (
    <div ref={containerRef} className="relative">
      {label && (
        <label className="label-field">
          {label}{required && " *"}
        </label>
      )}
      <input
        type="text"
        value={inputVal}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onFocus={() => suggestions.length > 0 && setOpen(true)}
        placeholder={placeholder}
        required={required}
        autoComplete="new-password"
        className={className || "input-field w-full"}
      />

      {open && suggestions.length > 0 && (
        <ul className="absolute z-50 left-0 right-0 mt-1 bg-white rounded-lg shadow-lg max-h-64 overflow-y-auto"
          style={{ border: "1px solid var(--border)", boxShadow: "var(--shadow-hover)" }}>
          {suggestions.map((s, i) => (
            <li key={i}>
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); handleSelect(s); }}
                className="w-full text-left px-4 py-2.5 text-sm text-gray-700 transition-colors"
                style={{ borderBottom: "1px solid var(--border-subtle)" }}
                onMouseEnter={(e) => e.currentTarget.style.background = "rgb(15 23 42 / 0.03)"}
                onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}>
                <span className="font-medium">{s.display_name?.split(",")[0]}</span>
                <span className="text-gray-400 text-xs ml-1">{s.display_name?.split(",").slice(1, 3).join(",")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
