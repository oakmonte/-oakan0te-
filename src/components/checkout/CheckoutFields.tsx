import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { ChevronDown, ChevronRight, LocateFixed } from "lucide-react";
import { AddressAutocomplete, type PickedAddress } from "@/components/AddressAutocomplete";
import { NearbyPlacesPicker } from "@/components/NearbyPlacesPicker";
import { addressLineOk, type CheckoutField, type CheckoutForm } from "@/lib/checkout-form";
import {
  addressAt,
  getPosition,
  locationErrorMessage,
  placeLine1,
  type NearbyPlace,
} from "@/lib/current-location";
import { isInAppBrowser } from "@/lib/in-app-browser";
import { dialCountries, dialCountry, isValidPhone, phoneCountryOf, phoneInput } from "@/lib/phone";
import {
  allStatesReady,
  countryCodeForName,
  getCountries,
  getStates,
  subscribeToStates,
} from "@/lib/region-data";
import { ListPicker } from "./ListPicker";

const field =
  "w-full rounded-2xl border border-page-ink/35 bg-page-ink/[0.06] px-4 py-3.5 text-[16px] text-page-ink outline-none placeholder:text-page-ink/35 focus:border-page-ink";

/** Marks where a field sits, so Pay can scroll to the first one missing. */
function Spot({ name, children }: { name: CheckoutField; children: ReactNode }) {
  return (
    <div data-checkout-field={name} className="flex scroll-mt-24 flex-col gap-3">
      {children}
    </div>
  );
}

/** Who the order is for and where it goes. Holds no values of its own: the
 *  page above keeps them, prices them, and remembers them. */
export function CheckoutFields({
  form,
  onChange,
  wrong,
  emailOnFile,
}: {
  form: CheckoutForm;
  onChange: (patch: Partial<CheckoutForm>) => void;
  /** Fields to mark, once the buyer has tried to pay. */
  wrong: ReadonlySet<CheckoutField>;
  emailOnFile: boolean;
}) {
  // After locating: places around the pin to pick from, the spot the
  // lookup named (it moves to line 2 on a pick), and the line 2 filled
  // automatically (so a pick never overwrites what the buyer typed).
  const [nearby, setNearby] = useState<NearbyPlace[]>([]);
  const [spot, setSpot] = useState("");
  const [autoLine2, setAutoLine2] = useState("");
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState("");
  const [pickerOpen, setPickerOpen] = useState<"country" | "state" | "dial" | null>(null);

  const statesReady = useSyncExternalStore(subscribeToStates, allStatesReady, () => false);
  // Name and code together, so the search finds "44" as well as "United".
  const dialItems = useMemo(
    () => dialCountries().map((c) => ({ code: c.code, name: `${c.flag} ${c.name} +${c.dial}` })),
    [],
  );
  const countryItems = useMemo(
    () => [...getCountries()].sort((a, b) => a.name.localeCompare(b.name)),
    [],
  );
  const stateItems = useMemo(
    () => [...getStates(form.countryCode)].sort((a, b) => a.name.localeCompare(b.name)),
    // statesReady is a dep so the list refreshes when the full dataset lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form.countryCode, statesReady],
  );

  // A picked suggestion fills the whole address; the buyer can still edit it.
  function applyPicked(a: PickedAddress) {
    onChange({
      ...(a.country
        ? {
            country: a.country,
            countryCode: countryCodeForName(a.country),
            stateName: a.state,
          }
        : {}),
      addressLine: a.line1,
      ...(a.city ? { city: a.city } : {}),
      ...(a.postalCode ? { postalCode: a.postalCode } : {}),
      ...(a.lat != null && a.lng != null ? { coords: { lat: a.lat, lng: a.lng } } : {}),
    });
  }

  // A place picked from the nearby list: its address on line 1, the precise
  // spot on line 2, and the GPS pin kept rather than the place's own point.
  function pickNearby(a: PickedAddress, p: NearbyPlace) {
    const line1 = placeLine1(p.name, a.line1);
    applyPicked({ ...a, line1, lat: null, lng: null });
    if (!form.addressLine2.trim() || form.addressLine2 === autoLine2) {
      const line2 = spot && !line1.includes(spot) ? spot : "";
      onChange({ addressLine2: line2 });
      setAutoLine2(line2);
    }
  }

  async function locateMe() {
    if (!("geolocation" in navigator)) {
      setLocateError("Location isn't available on this device. Type your address instead.");
      return;
    }
    setLocateError("");
    setLocating(true);
    try {
      const pos = await getPosition();
      const { latitude: lat, longitude: lng } = pos.coords;
      const body = await addressAt(lat, lng).catch(() => null);
      if (!body || (!body.line1 && !body.city && !body.state)) {
        onChange({ coords: { lat, lng } });
        setLocateError("Got your location but no street name. Fill in your address below.");
        return;
      }
      onChange({
        coords: { lat, lng },
        ...(body.country
          ? {
              country: body.country,
              countryCode: countryCodeForName(body.country),
              stateName: body.state ?? "",
            }
          : {}),
        ...(body.line1 ? { addressLine: body.line1 } : {}),
        ...(body.line2 ? { addressLine2: body.line2 } : {}),
        ...(body.city ? { city: body.city } : {}),
        ...(body.postalCode ? { postalCode: body.postalCode } : {}),
      });
      if (body.line2) setAutoLine2(body.line2);
      setNearby(body.nearby ?? []);
      setSpot(body.line1 ?? "");
      if (!body.line1)
        setLocateError("Check the details below and add your street and house number.");
    } catch (e) {
      setLocateError(
        // Instagram's and TikTok's own browsers have no address bar to allow
        // it from, and mostly never ask.
        isInAppBrowser(navigator.userAgent)
          ? "This app isn't sharing your location. Type your address below instead."
          : locationErrorMessage(e),
      );
    } finally {
      setLocating(false);
    }
  }

  const bad = (f: CheckoutField) => (wrong.has(f) ? "!border-page-bad/70" : "");
  // A number typed with its own +code shows that country in the picker.
  const shownDial = dialCountry(phoneCountryOf(form.phone, form.phoneCountry) ?? form.phoneCountry);
  // Said as soon as there are enough digits to judge, not only on Pay: a
  // 20-digit number shouldn't sit there looking accepted.
  const phoneWrong =
    wrong.has("phone") ||
    (!isValidPhone(form.phone, form.phoneCountry) && form.phone.replace(/\D/g, "").length >= 11);

  return (
    <div className="mt-6 flex flex-col gap-3">
      <div>
        <h2 className="text-[20px] font-semibold">Where should we deliver?</h2>
        {!emailOnFile && <p className="mt-1 text-[14px] text-page-ink/55">No account needed.</p>}
      </div>
      <Spot name="name">
        <input
          className={`${field} ${bad("name")}`}
          placeholder="Full name (first and last), for the courier"
          autoComplete="name"
          value={form.name}
          onChange={(e) => onChange({ name: e.target.value })}
        />
        {wrong.has("name") && (
          <p className="-mt-1 text-[13px] text-page-bad">Enter your first and last name.</p>
        )}
      </Spot>
      {!emailOnFile && (
        <Spot name="email">
          <input
            className={`${field} ${bad("email")}`}
            placeholder="Email (optional, for order updates)"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={form.email}
            onChange={(e) => onChange({ email: e.target.value })}
          />
          {wrong.has("email") && (
            <p className="-mt-1 text-[13px] text-page-bad">
              That email doesn&apos;t look right. Fix it, or leave it empty.
            </p>
          )}
        </Spot>
      )}
      <Spot name="phone">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setPickerOpen("dial")}
            aria-label={`Phone country: ${shownDial.name} +${shownDial.dial}. Change`}
            className={`flex shrink-0 items-center gap-1.5 rounded-2xl border border-page-ink/35 bg-page-ink/[0.06] px-3.5 text-[16px] active:scale-[0.98] ${phoneWrong ? "!border-page-bad/70" : ""}`}
          >
            <span aria-hidden className="text-[20px] leading-none">
              {shownDial.flag}
            </span>
            <span className="tabular-nums">+{shownDial.dial}</span>
            <ChevronDown size={16} className="text-page-ink/55" />
          </button>
          <input
            className={`${field} min-w-0 flex-1 ${phoneWrong ? "!border-page-bad/70" : ""}`}
            placeholder="Phone number"
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            value={form.phone}
            maxLength={20}
            onChange={(e) => onChange({ phone: phoneInput(e.target.value) })}
          />
        </div>
        {phoneWrong && (
          <p className="-mt-1 text-[13px] text-page-bad">
            {shownDial.code === "NG"
              ? "Enter a Nigerian mobile number, like 0803 123 4567. For another country's number, tap +234."
              : `Enter a ${shownDial.name} mobile number, or tap +${shownDial.dial} to change country.`}
          </p>
        )}
      </Spot>
      <div className="my-7 flex items-center gap-3">
        <div className="h-px flex-1 bg-page-ink/30" />
        <span className="text-[13px] font-semibold uppercase tracking-[0.14em] text-page-ink/70">
          Address
        </span>
        <div className="h-px flex-1 bg-page-ink/30" />
      </div>
      {/* Diadem, 2026-12-08: these two are taller than the fields (the
          location button narrower and tallest), and set apart from the
          address fields below, so they read as shortcuts, not as fields. */}
      <div className="mb-5 flex flex-col gap-3">
        <button
          type="button"
          onClick={() => void locateMe()}
          disabled={locating}
          className="flex h-16 items-center justify-center gap-2 self-center rounded-2xl border border-page-ink/40 px-8 text-[15px] disabled:opacity-60 active:scale-[0.98]"
        >
          <LocateFixed size={18} className="text-page-ink" />
          {locating ? "Finding you…" : "Use my current location"}
        </button>
        {locateError && (
          <p role="status" className="text-center text-[14px] leading-snug text-page-ink/70">
            {locateError}
          </p>
        )}
        {nearby.length > 0 && <NearbyPlacesPicker places={nearby} onPick={pickNearby} />}
      </div>
      <Spot name="address">
        <AddressAutocomplete
          className={`${field} w-full ${bad("address")}`}
          placeholder="Address line 1"
          value={form.addressLine}
          onChange={(addressLine) => onChange({ addressLine })}
          onPick={applyPicked}
          regionCode={form.countryCode || undefined}
        />
        {wrong.has("address") && (
          <p className="-mt-1 text-[13px] text-page-bad">
            Enter your street address, like &ldquo;12 Allen Avenue&rdquo;: house number and street
            name, separated by spaces.
          </p>
        )}
        {addressLineOk(form.addressLine) && !/\d/.test(form.addressLine) && (
          <p className="-mt-1 text-[13px] text-page-ink/50">
            No house number? That&apos;s fine if your address doesn&apos;t have one.
          </p>
        )}
      </Spot>
      <input
        className={field}
        placeholder="Address line 2: apartment, landmark (optional)"
        autoComplete="address-line2"
        value={form.addressLine2}
        onChange={(e) => onChange({ addressLine2: e.target.value })}
      />
      <Spot name="country">
        <button
          type="button"
          onClick={() => setPickerOpen("country")}
          className={`${field} flex items-center justify-between text-left ${bad("country")}`}
        >
          <span className={form.country ? "" : "text-page-ink/35"}>
            {form.country || "Country"}
          </span>
          <ChevronRight size={16} className="text-page-ink/40" />
        </button>
      </Spot>
      <Spot name="state">
        <button
          type="button"
          onClick={() => form.countryCode && setPickerOpen("state")}
          disabled={!form.countryCode}
          className={`${field} flex items-center justify-between text-left disabled:opacity-50 ${bad("state")}`}
        >
          <span className={form.stateName ? "" : "text-page-ink/35"}>
            {form.stateName || "State/Province/Region"}
          </span>
          <ChevronRight size={16} className="text-page-ink/40" />
        </button>
      </Spot>
      <Spot name="city">
        <input
          className={`${field} ${bad("city")}`}
          placeholder="City"
          autoComplete="address-level2"
          value={form.city}
          onChange={(e) => onChange({ city: e.target.value })}
        />
      </Spot>
      {/* Not asked for in Nigeria: most buyers don't know theirs, and the
          courier finds the address from street, city and state. */}
      {form.countryCode !== "NG" && (
        <input
          className={field}
          placeholder="ZIP/Postal code (optional)"
          autoComplete="postal-code"
          value={form.postalCode}
          onChange={(e) => onChange({ postalCode: e.target.value })}
        />
      )}
      {pickerOpen === "country" && (
        <ListPicker
          title="Country"
          items={countryItems}
          onSelect={(item) => {
            onChange({
              country: item.name,
              countryCode: item.code,
              // Picking the same country again keeps what was filled in for it.
              ...(item.code === form.countryCode ? {} : { stateName: "", postalCode: "" }),
            });
            setPickerOpen(null);
          }}
          onClose={() => setPickerOpen(null)}
        />
      )}
      {pickerOpen === "dial" && (
        <ListPicker
          title="Phone country"
          items={dialItems}
          onSelect={(item) => {
            onChange({
              phoneCountry: item.code,
              // A +code typed for the old country would overrule the pick.
              ...(form.phone.trim().startsWith("+") ? { phone: "" } : {}),
            });
            setPickerOpen(null);
          }}
          onClose={() => setPickerOpen(null)}
        />
      )}
      {pickerOpen === "state" && (
        <ListPicker
          title="State/Province/Region"
          items={stateItems}
          allowCustom
          onSelect={(item) => {
            onChange({ stateName: item.name });
            setPickerOpen(null);
          }}
          onClose={() => setPickerOpen(null)}
        />
      )}
    </div>
  );
}
