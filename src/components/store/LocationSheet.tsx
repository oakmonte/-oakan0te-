import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { X, LocateFixed, ChevronRight, Check, BadgeCheck, Truck } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
// No country-state-city import here -- not even the deep /lib/country and
// /lib/state paths this used to use. This sheet sits behind the /store layout,
// so anything imported at module scope lands in every dashboard screen: those
// files broke dev SSR on all of /store/* (ESM JSON imports with no import
// attribute), shipped ~650 KB to every visit, and made each cold server render
// parse the package's 10 MB lib. Countries and states come from
// @/lib/region-data and cities from @/lib/city-data -- NG/US instantly, the rest
// loaded when this sheet mounts.
import {
  allStatesReady,
  countryCodeForName,
  getCountries,
  getStates,
  isSeededStateCountry,
  loadAllStates,
  subscribeToStates,
} from "@/lib/region-data";
import { PageSheet } from "@/components/PageSheet";
import { AddressAutocomplete, type PickedAddress } from "@/components/AddressAutocomplete";
import { authedFetch } from "@/lib/authed-fetch";
import {
  addressAt,
  getPosition,
  locationErrorMessage,
  placeLine1,
  type NearbyPlace,
} from "@/lib/current-location";
import { NearbyPlacesPicker } from "@/components/NearbyPlacesPicker";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { NO_FEES, type StoreLocationValues } from "@/lib/store-location";
import {
  DELIVERY_ZONES,
  feeKoboFromText,
  locationFeesProblem,
  type DeliveryZone,
  type SelfDeliveryFees,
} from "@/lib/product-delivery";
import { LocationListPicker, type LocationListItem } from "./LocationListPicker";

/** Full-screen sheet for adding or editing one of the store's pickup/dispatch
 *  locations. Opens straight to the manual address form, and a beat later
 *  surfaces a "use current location" prompt on top of it -- accepting that
 *  just fills the same fields (still editable) and captures the exact
 *  lat/lng pin riders need, it never replaces manual entry. */
export function LocationSheet({
  storeId,
  initial,
  onSave,
  onDelete,
  onClose,
  affectedStockCount,
}: {
  storeId: string;
  initial: StoreLocationValues | null;
  onSave: (values: StoreLocationValues) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onClose: () => void;
  // How many product_variant_stock rows cascade-delete along with this
  // location -- undefined when the caller doesn't track this (this sheet
  // doubles as the product form's "Add pickup location" side-trip, which
  // never deletes), null while the caller is still counting.
  affectedStockCount?: number | null;
}) {
  const isEditing = !!initial?.id;

  const [name, setName] = useState(initial?.name ?? "");
  const [addressLine, setAddressLine] = useState(initial?.addressLine ?? "");
  const [addressLine2, setAddressLine2] = useState(initial?.addressLine2 ?? "");
  const [city, setCity] = useState(initial?.city ?? "");
  const [state, setState] = useState(initial?.state ?? "");
  const [country, setCountry] = useState(initial?.country ?? "");
  const [postalCode, setPostalCode] = useState(initial?.postalCode ?? "");
  const [lat, setLat] = useState<number | null>(initial?.lat ?? null);
  const [lng, setLng] = useState<number | null>(initial?.lng ?? null);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [checkError, setCheckError] = useState("");
  // What Shipbubble found for the typed address, waiting for the seller to
  // say "yes, that's it". Any edit to the address throws it away.
  const [match, setMatch] = useState<{
    address: string;
    lat: number | null;
    lng: number | null;
  } | null>(null);
  // Saving an address couriers can't find: no automatic delivery from it, and
  // the seller sets what they charge to deliver themselves.
  const [courierOff, setCourierOff] = useState(!!initial?.courierOff);
  const [notFound, setNotFound] = useState(false);
  const [fees, setFees] = useState<Record<DeliveryZone, string>>(() => {
    const saved = initial?.fees ?? NO_FEES;
    const text = (z: DeliveryZone) => (saved[z] == null ? "" : String(saved[z]! / 100));
    return {
      within_state: text("within_state"),
      state_to_state: text("state_to_state"),
      country_to_country: text("country_to_country"),
    };
  });
  const courierOffRef = useRef<HTMLDivElement>(null);
  // Another location couriers can collect from: they carry on from there, so
  // this one needs no delivery prices.
  const [courierElsewhere, setCourierElsewhere] = useState(false);
  const ownId = initial?.id;
  useEffect(() => {
    if (!storeId) return;
    let cancelled = false;
    void supabase
      .from("store_locations")
      .select("id, address_line")
      .eq("store_id", storeId)
      .eq("courier_off", false)
      .then(({ data }) => {
        if (!cancelled)
          setCourierElsewhere(!!data?.some((l) => l.id !== ownId && !!l.address_line));
      });
    return () => {
      cancelled = true;
    };
  }, [storeId, ownId]);
  useEffect(() => {
    setMatch(null);
    setNotFound(false);
    setCheckError("");
  }, [addressLine, addressLine2, city, state, country, postalCode]);

  // isoCodes drive the country -> state -> city cascade; the saved values
  // stay plain names (matches existing DB rows and avoids a schema change).
  // Seeded from the saved name on mount so editing an existing location
  // still shows the right cascade -- falls back to unmatched (no code) for
  // older free-text rows that don't line up with the dataset, which just
  // means re-picking that field replaces it.
  const [countryCode, setCountryCode] = useState<string>(() =>
    countryCodeForName(initial?.country),
  );
  // Only resolvable here for seeded countries (NG/US). For anything else the
  // states haven't loaded yet, so this starts empty and the effect further down
  // fills it in the moment they land.
  const [stateCode, setStateCode] = useState<string>(
    () => getStates(countryCode).find((s) => s.name === initial?.state)?.code ?? "",
  );

  const [pickerOpen, setPickerOpen] = useState<"country" | "state" | null>(null);
  const [promptVisible, setPromptVisible] = useState(false);
  const [locating, setLocating] = useState(false);
  const [located, setLocated] = useState(false);
  // After locating: places around the pin to pick from, the spot the
  // lookup named (it moves to line 2 when a place is picked), and the
  // line 2 this sheet filled itself (so a pick never overwrites typing).
  const [nearby, setNearby] = useState<NearbyPlace[]>([]);
  const [spot, setSpot] = useState("");
  const [autoLine2, setAutoLine2] = useState("");
  const [locateError, setLocateError] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const countryItems: LocationListItem[] = useMemo(
    () => [...getCountries()].sort((a, b) => a.name.localeCompare(b.name)),
    [],
  );
  // Re-renders once every country's states finish loading in.
  const statesReady = useSyncExternalStore(
    subscribeToStates,
    allStatesReady,
    () => false, // SSR: only the seed exists on the server
  );
  const stateItems: LocationListItem[] = useMemo(
    () => [...getStates(countryCode)].sort((a, b) => a.name.localeCompare(b.name)),
    // statesReady isn't read above; it's a dep so the list recomputes the
    // moment the full dataset lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [countryCode, statesReady],
  );
  const statesStillLoading = !statesReady && !!countryCode && !isSeededStateCountry(countryCode);

  // A state NAME can be known before its list is: editing a saved Ghanaian
  // location, or the GPS fill below, both set the name while that country's
  // states are still loading. Once they arrive, recover the code so the city
  // list narrows to that state again. Never overrides a code that is already
  // set, and a typed custom state simply won't match -- it stays free text.
  useEffect(() => {
    if (stateCode || !state || !countryCode) return;
    const match = getStates(countryCode).find((s) => s.name === state);
    if (match) setStateCode(match.code);
  }, [countryCode, state, stateCode, statesReady]);
  function selectCountry(item: LocationListItem) {
    setCountryCode(item.code);
    setCountry(item.name);
    setStateCode("");
    setState("");
    setCity("");
    setPickerOpen(null);
  }

  function selectState(item: LocationListItem) {
    // A typed custom value has no isoCode (it's not in the dataset), so the
    // city list falls back to the whole country's cities rather than a
    // specific state's -- still useful as suggestions, just not filtered.
    setStateCode(stateItems.some((s) => s.code === item.code) ? item.code : "");
    setState(item.name);
    setCity("");
    setPickerOpen(null);
  }

  useEffect(() => {
    const t = setTimeout(() => setPromptVisible(true), 350);
    return () => clearTimeout(t);
  }, []);

  // Start pulling the rest of the world's states the moment the sheet opens,
  // so it's usually there before anyone taps into the state picker.
  useEffect(() => {
    void loadAllStates();
  }, []);

  // A picked suggestion fills the whole address; the seller can still edit it.
  function applyPicked(a: PickedAddress) {
    if (a.country) {
      const code = countryCodeForName(a.country);
      setCountry(a.country);
      setCountryCode(code);
      const match = a.state ? getStates(code).find((s) => s.name === a.state) : undefined;
      setState(a.state);
      setStateCode(match?.code ?? "");
    }
    setAddressLine(a.line1);
    if (a.city) setCity(a.city);
    if (a.postalCode) setPostalCode(a.postalCode);
    // A GPS pin the seller took on the spot stays; otherwise use Google's.
    if (lat == null && a.lat != null && a.lng != null) {
      setLat(a.lat);
      setLng(a.lng);
    }
  }

  // A place picked from the nearby list: its address on line 1, the precise
  // spot the lookup found on line 2. The GPS pin stays (applyPicked keeps it).
  function pickNearby(a: PickedAddress, p: NearbyPlace) {
    const line1 = placeLine1(p.name, a.line1);
    applyPicked({ ...a, line1 });
    if (!addressLine2.trim() || addressLine2 === autoLine2) {
      const line2 = spot && !line1.includes(spot) ? spot : "";
      setAddressLine2(line2);
      setAutoLine2(line2);
    }
  }

  function useCurrentLocation() {
    if (!("geolocation" in navigator)) {
      setLocateError("Location isn't available on this device.");
      return;
    }
    setLocated(false);
    setLocating(true);
    setLocateError("");
    // Same lookup checkout uses (lib/current-location): quick on laptops too,
    // and fills the postal code the way a typed address does.
    getPosition().then(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        setLat(latitude);
        setLng(longitude);
        const geocoded = await addressAt(latitude, longitude).catch(() => null);
        // Fills only what's still empty -- never overwrites what the seller typed.
        if (geocoded?.country && !country) {
          const matchedCountryCode = countryCodeForName(geocoded.country);
          setCountry(geocoded.country);
          setCountryCode(matchedCountryCode);
          if (!state && matchedCountryCode && geocoded.state) {
            // May be empty if this country's states are still loading; the
            // re-match effect above picks the code up when they land.
            const matchedState = getStates(matchedCountryCode).find(
              (s) => s.name === geocoded.state,
            );
            setState(geocoded.state);
            setStateCode(matchedState?.code ?? "");
          }
        }
        if (geocoded?.line1 && !addressLine) setAddressLine(geocoded.line1);
        if (geocoded?.line2 && !addressLine2) {
          setAddressLine2(geocoded.line2);
          setAutoLine2(geocoded.line2);
        }
        setNearby(geocoded?.nearby ?? []);
        setSpot(geocoded?.line1 ?? "");
        if (geocoded?.city && !city) setCity(geocoded.city);
        if (geocoded?.postalCode && !postalCode) setPostalCode(geocoded.postalCode);
        setLocating(false);
        setLocated(true);
      },
      (err: unknown) => {
        setLocating(false);
        setLocateError(locationErrorMessage(err));
      },
    );
  }

  const valid =
    name.trim().length > 0 &&
    addressLine.trim().length > 0 &&
    city.trim().length > 0 &&
    state.trim().length > 0 &&
    country.trim().length > 0 &&
    postalCode.trim().length > 0;
  // What's still empty, in the order the form asks for it -- the error names
  // only these, not the whole list of required fields.
  const missing = [
    !addressLine.trim() && "address line 1",
    !country.trim() && "country",
    !state.trim() && "state",
    !city.trim() && "city",
    !postalCode.trim() && "ZIP/postal code",
    !name.trim() && "location nickname",
  ].filter((f): f is string => !!f);
  const missingText =
    missing.length <= 1
      ? (missing[0] ?? "")
      : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;

  function values(verifiedAddress: string | null, pin: { lat: number | null; lng: number | null }) {
    return {
      id: initial?.id,
      name: name.trim(),
      addressLine: addressLine.trim(),
      addressLine2: addressLine2.trim(),
      city: city.trim(),
      state: state.trim(),
      country: country.trim(),
      postalCode: postalCode.trim(),
      lat: pin.lat,
      lng: pin.lng,
      notes: notes.trim(),
      verifiedAddress,
      courierOff: false,
      fees: NO_FEES,
    };
  }

  function turnCouriersOff() {
    setMatch(null);
    setNotFound(false);
    setCheckError("");
    setCourierOff(true);
    // The prices to fill in are further up the sheet than the button.
    requestAnimationFrame(() =>
      courierOffRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  }

  async function saveWithoutCouriers() {
    if (!valid) {
      setShowErrors(true);
      return;
    }
    const problem = courierElsewhere ? null : locationFeesProblem(fees);
    if (problem) {
      setCheckError(problem);
      courierOffRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    const kobo = (z: DeliveryZone) => {
      const k = feeKoboFromText(fees[z]);
      return Number.isNaN(k) ? null : k;
    };
    const saved: SelfDeliveryFees = {
      within_state: kobo("within_state"),
      state_to_state: kobo("state_to_state"),
      country_to_country: kobo("country_to_country"),
    };
    setCheckError("");
    setSaving(true);
    try {
      await onSave({ ...values(null, { lat, lng }), courierOff: true, fees: saved });
    } finally {
      setSaving(false);
    }
  }

  // Step 1: Shipbubble looks the address up and shows what it found. An
  // address couriers can't find would otherwise only surface when a buyer
  // tries to check out and delivery can't be priced.
  async function handleCheck() {
    if (!valid) {
      setShowErrors(true);
      return;
    }
    setSaving(true);
    setCheckError("");
    setNotFound(false);
    try {
      const addressText = [addressLine, addressLine2, city, state, country, postalCode]
        .map((v) => v.trim())
        .filter(Boolean)
        .join(", ");
      const looseText = [addressLine, city, state, country]
        .map((v) => v.trim())
        .filter(Boolean)
        .join(", ");
      const res = await authedFetch("/api/store/locations/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId, address: addressText, looseAddress: looseText, lat, lng }),
      }).catch(() => null);
      const body = (await res?.json().catch(() => null)) as {
        formattedAddress?: string;
        lat?: number | null;
        lng?: number | null;
        error?: string;
        notFound?: boolean;
      } | null;
      if (res?.ok && body?.formattedAddress) {
        // The seller's own GPS pin beats a geocoded one.
        const usePin = lat == null && body.lat != null && body.lng != null;
        setMatch({
          address: body.formattedAddress,
          lat: usePin ? body.lat! : lat,
          lng: usePin ? body.lng! : lng,
        });
        return;
      }
      if (res && res.status !== 503 && body?.error) {
        setCheckError(body.error);
        setNotFound(!!body.notFound);
        return;
      }
      if (courierOff) {
        setCheckError("We couldn't check it right now. Try again soon.");
        return;
      }
      // No response, or Shipbubble itself is down: save unchecked rather than
      // strand the seller; checkout checks it again anyway, and the list
      // shows it as not checked yet.
      await onSave(values(null, { lat, lng }));
    } finally {
      setSaving(false);
    }
  }

  // Step 2: the seller confirms Shipbubble's version.
  async function handleConfirm() {
    if (!match) return;
    setSaving(true);
    try {
      await onSave(values(match.address, { lat: match.lat, lng: match.lng }));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!initial?.id || !onDelete) return;
    setConfirmDeleteOpen(false);
    setDeleting(true);
    try {
      await onDelete(initial.id);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <PageSheet
      onClose={onClose}
      className="sheet-column sd-step-bg text-sd-ink flex flex-col animate-in fade-in slide-in-from-bottom-6 duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)]"
    >
      <div className="sticky top-0 z-20 sd-step-header px-4 h-14 flex items-center justify-between shrink-0">
        <button onClick={onClose} type="button" className="p-1 -ml-1">
          <X size={20} className="text-sd-ink-muted" />
        </button>
        <span className="font-semibold text-[15px] absolute left-1/2 -translate-x-1/2">
          {isEditing ? "Edit location" : "New location"}
        </span>
        <span className="w-5" />
      </div>

      <div className="flex-1 px-4 py-5 flex flex-col gap-6">
        {promptVisible && (
          <div className="sd-step-card p-5 flex items-start gap-3.5 animate-in fade-in slide-in-from-top-2 duration-300">
            <div className="p-2 rounded-full bg-sd-surface border border-sd-line shrink-0">
              <LocateFixed size={16} className="text-sd-ink" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[15px] font-semibold text-sd-ink">Use my current location</p>
              <p className="text-xs text-sd-ink-muted mt-0.5">
                Fills in what it can of your address and saves the exact pin riders use to find you.
                Check the street before you save.
              </p>
              {locateError && <p className="text-xs text-sd-danger-ink mt-1.5">{locateError}</p>}
              <div className="flex items-center gap-3 mt-3.5">
                <button
                  type="button"
                  onClick={useCurrentLocation}
                  disabled={locating}
                  className="flex items-center gap-1.5 text-[15px] font-medium text-sd-bg bg-sd-ink rounded-full px-6 py-3.5 oak-motion-control active:scale-[0.98] disabled:opacity-50"
                >
                  {locating ? (
                    "Locating…"
                  ) : located ? (
                    <>
                      <Check size={16} />
                      Location added
                    </>
                  ) : (
                    "Use current location"
                  )}
                </button>
              </div>
              {located && nearby.length > 0 && (
                <div className="mt-4">
                  <NearbyPlacesPicker tone="dashboard" places={nearby} onPick={pickNearby} />
                </div>
              )}
            </div>
          </div>
        )}

        <div>
          <p className="text-[17px] font-semibold text-sd-ink mb-3">Address</p>
          <div className="flex flex-col gap-3">
            <AddressAutocomplete
              tone="dashboard"
              value={addressLine}
              onChange={setAddressLine}
              onPick={applyPicked}
              regionCode={countryCode || undefined}
              placeholder="Address line 1"
              className={`w-full text-base bg-sd-soft border rounded-xl px-4 py-3 outline-none focus:border-sd-accent transition-colors duration-150 ${
                showErrors && !addressLine.trim()
                  ? "border-sd-danger-mark/50"
                  : "border-transparent"
              }`}
            />
            <input
              value={addressLine2}
              onChange={(e) => setAddressLine2(e.target.value)}
              placeholder="Address line 2 — apartment, suite, landmark (optional)"
              className="w-full text-base bg-sd-soft border border-transparent rounded-xl px-4 py-3 outline-none focus:border-sd-accent transition-colors duration-150"
            />

            <button
              type="button"
              onClick={() => setPickerOpen("country")}
              className={`w-full flex items-center justify-between text-base border rounded-xl px-4 py-3 transition-colors duration-150 ${
                showErrors && !country.trim() ? "border-sd-danger-mark/50" : "border-transparent"
              }`}
            >
              <span className={country ? "text-sd-ink" : "text-sd-ink-faint"}>
                {country || "Country"}
              </span>
              <ChevronRight size={16} className="text-sd-ink-faint shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => countryCode && setPickerOpen("state")}
              disabled={!countryCode}
              className={`w-full flex items-center justify-between text-base border rounded-xl px-4 py-3 transition-colors duration-150 disabled:opacity-50 ${
                showErrors && !state.trim() ? "border-sd-danger-mark/50" : "border-transparent"
              }`}
            >
              <span className={state ? "text-sd-ink" : "text-sd-ink-faint"}>
                {state || "State/Province/Region"}
              </span>
              <ChevronRight size={16} className="text-sd-ink-faint shrink-0" />
            </button>

            <input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="City"
              className={`w-full text-base bg-sd-soft border rounded-xl px-4 py-3 outline-none focus:border-sd-accent transition-colors duration-150 ${
                showErrors && !city.trim() ? "border-sd-danger-mark/50" : "border-transparent"
              }`}
            />

            <input
              value={postalCode}
              onChange={(e) => setPostalCode(e.target.value)}
              placeholder="ZIP/Postal code"
              className={`w-full text-base bg-sd-soft border rounded-xl px-4 py-3 outline-none focus:border-sd-accent transition-colors duration-150 ${
                showErrors && !postalCode.trim() ? "border-sd-danger-mark/50" : "border-transparent"
              }`}
            />
          </div>
          {showErrors && !valid && missing.length > 0 && (
            <p className="text-xs text-sd-danger-ink mt-2">Add the {missingText} to continue.</p>
          )}
        </div>

        {pickerOpen === "country" && (
          <LocationListPicker
            title="Country"
            items={countryItems}
            onSelect={selectCountry}
            onClose={() => setPickerOpen(null)}
          />
        )}
        {pickerOpen === "state" && (
          <LocationListPicker
            title="State/Province/Region"
            items={stateItems}
            allowCustom
            loadingNote={
              statesStillLoading
                ? "Still loading regions for this country — you can type yours in."
                : undefined
            }
            onSelect={selectState}
            onClose={() => setPickerOpen(null)}
          />
        )}
        {courierOff && (
          <div
            ref={courierOffRef}
            className="sd-step-card p-5 animate-in fade-in slide-in-from-bottom-2 duration-200"
          >
            <p className="flex items-center gap-2 text-[17px] font-semibold text-sd-ink">
              <Truck size={18} />
              Automatic delivery is off here
            </p>
            <p className="mt-1.5 text-[13px] leading-snug text-sd-ink-muted">
              {courierElsewhere
                ? "Couriers can't find this address, so they'll keep collecting from your other location."
                : "Couriers can't find this address, so you take orders to buyers yourself. They pay what you set below; leave one blank if you don't deliver that far."}
            </p>
            {!courierElsewhere && (
              <div className="mt-4 flex flex-col gap-3">
                {DELIVERY_ZONES.map((zone) => (
                  <label key={zone.key} className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 flex-col">
                      <span className="text-[14.5px] font-medium text-sd-ink">{zone.label}</span>
                      <span className="text-[12px] text-sd-ink-muted">{zone.hint}</span>
                    </span>
                    <span
                      className={`flex h-12 w-[132px] shrink-0 items-center gap-1 rounded-xl border bg-sd-soft px-3 focus-within:border-sd-accent ${
                        Number.isNaN(feeKoboFromText(fees[zone.key]))
                          ? "border-sd-danger-mark/50"
                          : "border-transparent"
                      }`}
                    >
                      <span className="text-[15px] text-sd-ink-muted">₦</span>
                      <input
                        inputMode="decimal"
                        value={fees[zone.key]}
                        onChange={(e) => {
                          const text = e.target.value;
                          setFees((f) => ({ ...f, [zone.key]: text }));
                          setCheckError("");
                        }}
                        placeholder="Not offered"
                        aria-label={`${zone.label} delivery price`}
                        className="min-w-0 flex-1 bg-transparent text-base text-sd-ink outline-none placeholder:text-[13px] placeholder:text-sd-ink-faint"
                      />
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        {initial?.verifiedAddress && (
          <div className="flex items-start gap-2 text-xs text-sd-ink-muted">
            <BadgeCheck size={14} className="text-sd-ink shrink-0 mt-px" />
            <span>
              Address checked: <span className="text-sd-ink">{initial.verifiedAddress}</span>
            </span>
          </div>
        )}

        <div className="sd-step-card p-5">
          <p className="text-[17px] font-semibold text-sd-ink mb-3">
            Additional information{" "}
            <span className="text-xs font-normal text-sd-ink-faint">(optional)</span>
          </p>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value.slice(0, 500))}
            rows={3}
            placeholder="e.g. Blue gate opposite the church. Call when you arrive."
            className="w-full resize-none text-base bg-sd-soft border border-transparent rounded-xl px-4 py-3 outline-none focus:border-sd-accent transition-colors duration-150 placeholder:text-sd-ink-faint"
          />
        </div>

        {isEditing && onDelete && (
          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            disabled={deleting}
            className="text-xs font-medium text-sd-danger-ink disabled:opacity-50 self-start"
          >
            {deleting ? "Deleting…" : "Delete this location"}
          </button>
        )}

        <div className="sd-step-card p-5">
          <p className="text-[17px] font-semibold text-sd-ink mb-3">
            Location nickname{" "}
            <span className="text-xs font-normal text-sd-accent-ink">(required)</span>
          </p>
          <div className="relative">
            <input
              id="location-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder=" "
              className={`w-full text-base bg-sd-soft border rounded-xl px-4 py-3 outline-none focus:border-sd-accent transition-colors duration-150 ${
                showErrors && !name.trim() ? "border-sd-danger-mark/50" : "border-sd-accent/70"
              }`}
            />
            {!name.trim() && (
              <label
                htmlFor="location-name-input"
                className="absolute left-4 top-1/2 -translate-y-1/2 flex items-center gap-1 text-sd-ink-faint pointer-events-none"
              >
                <span className="text-base">Give it a nickname</span>
                <span className="text-xs">e.g main store</span>
              </label>
            )}
          </div>
        </div>
      </div>

      <div className="sticky bottom-0 z-20 px-4 pt-3 oak-safe-bottom sd-step-footer shrink-0">
        {checkError && <p className="text-xs text-sd-danger-ink mb-2.5">{checkError}</p>}
        {match ? (
          <div className="animate-in fade-in slide-in-from-bottom-2 duration-200">
            <p className="flex items-center gap-1.5 text-xs text-sd-ink-muted">
              <BadgeCheck size={14} className="text-sd-ink shrink-0" />
              We found this address. Is it right?
            </p>
            <p className="mt-1.5 text-[15px] font-medium text-sd-ink">{match.address}</p>
            <div className="mt-3 flex gap-2.5">
              <button
                type="button"
                onClick={() => setMatch(null)}
                disabled={saving}
                className="flex-1 border border-sd-step-edge bg-[var(--sd-step-card)] text-sd-ink text-sm font-medium rounded-full py-3.5 disabled:opacity-50"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={saving}
                className="flex-[2] bg-sd-accent text-sd-on-accent text-sm font-semibold rounded-full py-3.5 active:bg-sd-accent-pressed disabled:opacity-50"
              >
                {saving ? "Saving…" : "Yes, save it"}
              </button>
            </div>
            <button
              type="button"
              onClick={turnCouriersOff}
              disabled={saving}
              className="mt-1 w-full py-2.5 text-[13px] font-medium text-sd-ink-muted underline underline-offset-4 disabled:opacity-50"
            >
              No, couriers have it wrong. Use my address
            </button>
          </div>
        ) : courierOff ? (
          <>
            <button
              type="button"
              onClick={() => void saveWithoutCouriers()}
              disabled={saving}
              className="w-full bg-sd-accent text-sd-on-accent text-sm font-semibold rounded-full py-3.5 active:bg-sd-accent-pressed disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save without couriers"}
            </button>
            <button
              type="button"
              onClick={() => void handleCheck()}
              disabled={saving}
              className="mt-1 w-full py-2.5 text-[13px] font-medium text-sd-ink-muted underline underline-offset-4 disabled:opacity-50"
            >
              Check the address with couriers again
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={handleCheck}
            disabled={saving}
            className="w-full bg-sd-accent text-sd-on-accent text-sm font-semibold rounded-full py-3.5 active:bg-sd-accent-pressed disabled:opacity-50"
          >
            {saving ? "Checking address…" : isEditing ? "Check and save" : "Check address"}
          </button>
        )}
        {notFound && !courierOff && !match && (
          <button
            type="button"
            onClick={turnCouriersOff}
            disabled={saving}
            className="mt-2 w-full rounded-full border border-sd-step-edge bg-[var(--sd-step-card)] py-3.5 text-sm font-medium text-sd-ink disabled:opacity-50"
          >
            Use it anyway, I&apos;ll deliver myself
          </button>
        )}
      </div>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent className="max-w-[92vw] rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this location?</AlertDialogTitle>
            <AlertDialogDescription>
              {affectedStockCount
                ? `Stock counts for ${affectedStockCount} variant${affectedStockCount === 1 ? "" : "s"} at this location will be removed. Products themselves are kept. This can't be undone.`
                : affectedStockCount === null
                  ? // Still counting, or the count request itself failed silently
                    // (see LocationsListSheet) -- either way, a location that turns
                    // out to hold real stock shouldn't be understated as riskless
                    // just because this number never arrived.
                    "Any stock counts saved at this location will be removed too. This can't be undone."
                  : "This can't be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-full">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-sd-ink text-sd-bg rounded-full">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageSheet>
  );
}
