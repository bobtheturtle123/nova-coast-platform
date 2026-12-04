"use client";

import { useState, useMemo } from "react";
import Link from "next/link";

const PATHS = {
  house:  '<path d="m3 10 9-7 9 7v11H3zM9 21v-8h6v8"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  list:   '<path d="M4 6h16M4 12h16M4 18h16"/>',
  grid:   '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  arrow:  '<path d="M4 12h16m-6-6 6 6-6 6"/>',
};
function Icon({ name, size = 17 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: PATHS[name] || "" }} />
  );
}

function splitAddress(address) {
  const i = address.indexOf(",");
  if (i === -1) return { name: address, city: "" };
  return { name: address.slice(0, i).trim(), city: address.slice(i + 1).trim() };
}

function formatDate(iso) {
  if (!iso) return "Not yet scheduled";
  const d = new Date(iso);
  if (isNaN(d)) return "Not yet scheduled";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function Status({ delivered }) {
  return (
    <span className={`status ${delivered ? "delivered" : ""}`}>
      <span className="dot" />{delivered ? "Delivered" : "In progress"}
    </span>
  );
}

// The portal Listings hub — compact list + grid views, status/search filters.
// Matches the approved reference; data comes from the server page.
export default function AgentListingsView({ listings, slug }) {
  const [filter, setFilter] = useState("All listings");
  const [query, setQuery]   = useState("");
  const [view, setView]     = useState("list");

  const counts = useMemo(() => ({
    "All listings": listings.length,
    "In progress":  listings.filter((l) => !l.delivered).length,
    "Delivered":    listings.filter((l) => l.delivered).length,
  }), [listings]);

  const results = useMemo(() => listings.filter((l) => {
    const matchFilter = filter === "All listings" || (filter === "Delivered" ? l.delivered : !l.delivered);
    const matchQuery  = l.address.toLowerCase().includes(query.toLowerCase().trim());
    return matchFilter && matchQuery;
  }), [listings, filter, query]);

  return (
    <>
      <div className="head">
        <div>
          <h1>Listings</h1>
          <div className="muted">{listings.length} listing{listings.length !== 1 ? "s" : ""}</div>
        </div>
        <Link href={`/${slug}/book`} className="button primary">+ New Shoot</Link>
      </div>

      <div className="filters">
        {["All listings", "In progress", "Delivered"].map((n) => (
          <button key={n} className={`filter ${filter === n ? "active" : ""}`} onClick={() => setFilter(n)}>
            {n}<small>{counts[n]}</small>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <div className="search">
          <Icon name="search" size={16} />
          <input value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by property address" aria-label="Search listings" />
        </div>
        <div className="segments">
          <button aria-label="List view" className={view === "list" ? "active" : ""} onClick={() => setView("list")}>
            <Icon name="list" size={16} />
          </button>
          <button aria-label="Grid view" className={view === "grid" ? "active" : ""} onClick={() => setView("grid")}>
            <Icon name="grid" size={16} />
          </button>
        </div>
      </div>

      {results.length === 0 ? (
        <div className="panel">
          <div className="empty">
            <div className="toolicon"><Icon name="house" size={22} /></div>
            <h3>{listings.length === 0 ? "No listings yet" : "No matching listings"}</h3>
            <div className="caption">
              {listings.length === 0
                ? "Your listings will appear here once your media provider has created them."
                : "Try another address or status."}
            </div>
          </div>
        </div>
      ) : (
        <div className={view === "list" ? "panel" : "gridlisting"}>
          {results.map((l) => {
            const { name, city } = splitAddress(l.address);
            return (
              <Link key={l.id} href={l.href} className="listing">
                <div className={`thumb ${l.coverUrl ? "" : "placeholder"}`}>
                  {l.coverUrl ? <img src={l.coverUrl} alt={name} /> : <Icon name="house" size={24} />}
                </div>
                <div className="listingtext">
                  <b>{name}</b>
                  {city && <div className="muted">{city}</div>}
                  <div className="caption">{formatDate(l.shootDate)}</div>
                </div>
                <div className="listingright">
                  <Status delivered={l.delivered} />
                  <span className="link">View listing<Icon name="arrow" size={13} /></span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
