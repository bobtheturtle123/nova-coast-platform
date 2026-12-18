import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

const INITIAL_STATE = {
  // Tenant context
  tenantSlug:   null,
  tenantId:     null,
  tenantName:   null,

  // Active booking form (null = default flow / whole catalog)
  formSlug:   null,
  formConfig: null,

  // Step 1
  packageIds: [],
  serviceIds: [],

  // Step 2
  addonIds: [],
  retainerIds: [],

  // Selected quantity fixed-price option per item: { [itemId]: optionIndex }
  itemOptions: {},

  // Step 3 — Property
  address:       "",
  unit:          "",
  city:          "",
  state:         "CA",
  zip:           "",
  lat:           null,
  lng:           null,
  squareFootage: "",
  propertyType:  "residential",
  notes:         "",
  apn:           "", // optional Assessor's Parcel Number (shown only when the form enables it)

  // Step 4 — Pricing
  travelFee:  0,
  pricing:    null,

  // Step 5 — Schedule
  preferredDate:         "",
  preferredTime:         "morning",
  preferredTimeSpecific: null,
  twilightTime:          null,
  photographerId:        null,

  // Custom fields (from admin config)
  customFields: {},

  // Step 6 — Client info
  clientName:  "",
  clientEmail: "",
  clientPhone: "",

  // Service area
  serviceZonePhotographers: [], // memberIds assigned to the matched zone
  serviceZoneName: null,

  // Promo code
  promoCode:  "",
  promoId:    null,
  discount:   0,

  // Post-payment
  bookingId:   null,
  depositPaid: false,
  paidInFull:  false,
};

export const useBookingStore = create(
  persist(
    (set, get) => ({
      ...INITIAL_STATE,

      // ─── Tenant ──────────────────────────────────────────────────
      setTenant: (tenantSlug, tenantId, tenantName) =>
        set({ tenantSlug, tenantId, tenantName }),

      // ─── Active form ─────────────────────────────────────────────
      // Clearing (null) resets to the default whole-catalog flow.
      setForm: (formSlug, formConfig) => set({ formSlug: formSlug || null, formConfig: formConfig || null }),

      // ─── Setters ──────────────────────────────────────────────
      // Packages are multi-select: selecting adds to the booking, selecting an
      // active one again removes it. (À la carte services and add-ons are
      // likewise multi-select below.)
      togglePackage: (packageId) =>
        set((state) => ({
          packageIds: state.packageIds.includes(packageId)
            ? state.packageIds.filter((id) => id !== packageId)
            : [...state.packageIds, packageId],
        })),

      toggleService: (serviceId) =>
        set((state) => ({
          serviceIds: state.serviceIds.includes(serviceId)
            ? state.serviceIds.filter((id) => id !== serviceId)
            : [...state.serviceIds, serviceId],
        })),

      toggleAddon: (addonId) =>
        set((state) => ({
          addonIds: state.addonIds.includes(addonId)
            ? state.addonIds.filter((id) => id !== addonId)
            : [...state.addonIds, addonId],
        })),

      // Optional recurring retainers — recorded on the booking, billed separately.
      toggleRetainer: (retainerId) =>
        set((state) => ({
          retainerIds: state.retainerIds.includes(retainerId)
            ? state.retainerIds.filter((id) => id !== retainerId)
            : [...state.retainerIds, retainerId],
        })),

      // Record which quantity fixed-price option the customer picked for an item.
      setItemOption: (itemId, optionIndex) =>
        set((state) => ({
          itemOptions: { ...state.itemOptions, [itemId]: optionIndex },
        })),

      setSquareFootage: (squareFootage) => set({ squareFootage }),
      setProperty:      (fields) => set(fields),
      setPricing:       (pricing) => set({ pricing }),
      setTravelFee:     (travelFee) => set({ travelFee }),
      setSchedule:      (fields) => set(fields),
      setClientInfo:    (fields) => set(fields),
      setCustomFields:  (customFields) => set({ customFields }),
      setServiceZone:   (photographers, zoneName) =>
        set({ serviceZonePhotographers: photographers, serviceZoneName: zoneName }),
      setPromo:         (promoCode, promoId, discount) => set({ promoCode, promoId, discount }),
      clearPromo:       () => set({ promoCode: "", promoId: null, discount: 0 }),

      setBookingResult: (bookingId, paidInFull = false) =>
        set({ bookingId, depositPaid: true, paidInFull }),

      resetBooking: () => set(INITIAL_STATE),

      // Pre-fill from a previous booking for quick reorder
      preloadReorder: ({ packageId, packageIds, serviceIds, addonIds, address, city, state, zip, lat, lng, squareFootage, propertyType, clientName, clientEmail, clientPhone }) =>
        set({
          ...INITIAL_STATE,
          packageIds:    packageIds || (packageId ? [packageId] : []),
          serviceIds:    serviceIds || [],
          addonIds:      addonIds   || [],
          address:       address    || "",
          city:          city       || "",
          state:         state      || "CA",
          zip:           zip        || "",
          lat:           lat        || null,
          lng:           lng        || null,
          squareFootage: squareFootage || "",
          propertyType:  propertyType  || "residential",
          clientName:    clientName    || "",
          clientEmail:   clientEmail   || "",
          clientPhone:   clientPhone   || "",
          // Clear schedule so agent picks a new date
          preferredDate: "",
          preferredTime: "morning",
        }),

      // ─── Computed helpers ─────────────────────────────────────
      getFullAddress: () => {
        const { address, city, state, zip } = get();
        return [address, city, state, zip].filter(Boolean).join(", ");
      },
      hasSelections: () => {
        const { packageIds, serviceIds, addonIds, retainerIds } = get();
        return packageIds.length > 0 || serviceIds.length > 0
          || (addonIds?.length || 0) > 0 || (retainerIds?.length || 0) > 0;
      },

      // Helper: base URL for this tenant's booking flow
      bookPath: (path = "") => {
        const { tenantSlug } = get();
        return `/${tenantSlug}/book${path}`;
      },

      // ─── Step navigation (form-aware) ─────────────────────────────
      // Four customer-facing stages in order: property → services → schedule →
      // checkout. A booking form may disable property and/or schedule; services
      // and checkout are always present. The FIRST enabled stage renders at the
      // clean entry URL (/book or /book/f/<slug>); the rest get their own route.
      bookingSteps: () => {
        const { formConfig } = get();
        const s = formConfig?.steps || {};
        const steps = [];
        if (s.property !== false) steps.push("property");
        steps.push("services");
        if (s.schedule !== false) steps.push("schedule");
        steps.push("checkout");
        return steps;
      },
      // Readable labels for the shared progress bar.
      stepLabel: (name) => ({
        property: "Property",
        services: "Services",
        schedule: "Schedule",
        checkout: "Checkout",
      }[name] || name),
      stepHref: (name) => {
        const { tenantSlug, formSlug } = get();
        const first = get().bookingSteps()[0];
        // The first enabled stage lives at the entry URL.
        if (name === first) return formSlug ? `/${tenantSlug}/book/f/${formSlug}` : `/${tenantSlug}/book`;
        return `/${tenantSlug}/book/${name}`;
      },
      nextStep: (current) => {
        const steps = get().bookingSteps();
        const i = steps.indexOf(current);
        return get().stepHref(steps[i + 1] || "checkout");
      },
      prevStep: (current) => {
        const steps = get().bookingSteps();
        const i = steps.indexOf(current);
        return get().stepHref(steps[i - 1] || steps[0]);
      },

      // Helper: API base for this tenant
      apiPath: (path) => {
        const { tenantSlug } = get();
        return `/api/${tenantSlug}${path}`;
      },
    }),
    {
      name: "novaos-booking",
      storage: createJSONStorage(() =>
        typeof window !== "undefined" ? sessionStorage : {
          getItem: () => null, setItem: () => {}, removeItem: () => {},
        }
      ),
    }
  )
);
