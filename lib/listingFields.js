// Shared listing-status and property-type option lists, used by the agent
// listing editor, the print studio, and the server-side field whitelist so the
// three never drift apart. Status is a listing-marketing status, kept separate
// from the booking/delivery/payment statuses tracked elsewhere.

export const LISTING_STATUSES = [
  "Coming Soon",
  "For Sale",
  "Active Under Contract",
  "Pending",
  "Sold",
  "For Rent",
  "Leased",
  "Off Market",
];

export const PROPERTY_TYPES = [
  "Single-Family Home",
  "Condo",
  "Townhouse",
  "Multi-Family",
  "Luxury Estate",
  "Land / Lot",
  "Commercial",
];
