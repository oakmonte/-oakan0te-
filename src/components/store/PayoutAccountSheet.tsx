import { useMemo, useRef, useState } from "react";
import { useHideStoreNav } from "@/components/store/store-nav";
import { Check, Plus, Search, X } from "lucide-react";
import { useLockedViewport } from "@/hooks/use-locked-viewport";

// Every Nigeria bank/fintech Paystack supports transfers to — pulled from
// their public `GET /bank?country=nigeria` endpoint (active + supports_transfer
// only), not hand-picked. Last synced 2026-12-01: 275 names (Paystack lists
// 276; two differ only by spacing). Re-pull and diff now and then -- Paystack
// adds MFBs, and a missing one means a seller types it by hand.
// Long and includes a lot of MFBs by design: sellers
// bank with all of these, and we can't verify against Paystack yet anyway
// (see store.finance.tsx), so the full list is what "type your own" would
// have needed to cover regardless.
const NIGERIAN_BANKS = [
  "5TT MFB",
  "78 Finance Company Ltd",
  "9jaPay Microfinance Bank",
  "9mobile 9Payment Service Bank",
  "Abbey Mortgage Bank",
  "Above Only MFB",
  "Abulesoro MFB",
  "Access Bank",
  "Access Bank (Diamond)",
  "Accion Microfinance Bank",
  "Advancly MFB",
  "Aella MFB",
  "AG Mortgage Bank",
  "Ahmadu Bello University Microfinance Bank",
  "Airtel Smartcash PSB",
  "AKU Microfinance Bank",
  "Akuchukwu Microfinance Bank Limited",
  "Al-Barakah Microfinance Bank",
  "ALAT by WEMA",
  "Alert MFB",
  "ALLWORKERS MFB",
  "Alpha Morgan Bank",
  "Alternative bank",
  "Amaanah Non-Interest Finance Company",
  "Amju Unique MFB",
  "Aramoko MFB",
  "ASO Savings and Loans",
  "Assets Microfinance Bank",
  "Astrapolaris MFB LTD",
  "AVUENEGBE MICROFINANCE BANK",
  "AWACASH MICROFINANCE BANK",
  "AZTEC MICROFINANCE BANK LIMITED",
  "Bainescredit MFB",
  "BaleraMFB",
  "Banc Corp Microfinance Bank",
  "Bank78 Microfinance Bank",
  "BANKIT MFB",
  "BANKIT MICROFINANCE BANK LTD",
  "BANKLY MFB",
  "Baobab Microfinance Bank",
  "BC Kash Microfinance Bank",
  "BellBank Microfinance Bank",
  "Benysta Microfinance Bank Limited",
  "Berachah Microfinance Bank Ltd.",
  "Beststar Microfinance Bank",
  "BLOC MFB",
  "BOLD MFB",
  "Boost Microfinance Bank",
  "Bosak Microfinance Bank",
  "Bowen Microfinance Bank",
  "Branch International Finance Company Limited",
  "Brent Mortgage bank",
  "BuyPower MFB",
  "Carbon",
  "CARDINALSTONE FINANCE",
  "Cashbridge Microfinance Bank Limited",
  "CASHCONNECT MFB",
  "Cedrus MFB",
  "CEMCS Microfinance Bank",
  "Centrum Finance",
  "CHAMS MOBILE MFB",
  "Chanelle Microfinance Bank Limited",
  "Chikum Microfinance bank",
  "Citibank Nigeria",
  "CITYCODE MORTAGE BANK",
  "Civic Microfinance Bank Limited",
  "Consumer Microfinance Bank",
  "Cool Microfinance Bank Limited",
  "Corestep MFB",
  "Coronation Merchant Bank",
  "County Finance Limited",
  "Credit Direct Limited",
  "Crescent MFB",
  "Crust Microfinance Bank",
  "CRUTECH MICROFINANCE BANK LTD",
  "Dash Microfinance Bank",
  "Davenport MICROFINANCE BANK",
  "Dillon Microfinance Bank",
  "Dot Microfinance Bank",
  "EBSU Microfinance Bank",
  "Ecobank Nigeria",
  "Ekimogun MFB",
  "Ekondo Microfinance Bank",
  "ESO-E MICROFINANCE BANK LIMITED",
  "Ethica MFB",
  "EXCEL FINANCE BANK",
  "Eyowo",
  "Fairmoney Microfinance Bank",
  "Fame Microfinance Bank",
  "FCMB MFB",
  "Fedeth MFB",
  "Fewchore Finance Company Limited",
  "FFS Microfinance Bank",
  "Fidelity Bank",
  "Firmus MFB",
  "First Bank of Nigeria",
  "First City Monument Bank",
  "FIRST ROYAL MICROFINANCE BANK",
  "FIRSTMIDAS MFB",
  "FirstTrust Mortgage Bank Nigeria",
  "Flutterwave MFB",
  "Fortress MFB",
  "FSDH Merchant Bank Limited",
  "FUTMINNA MICROFINANCE BANK",
  "Garun Mallam MFB",
  "Gateway Mortgage Bank LTD",
  "Globus Bank",
  "Goldman MFB",
  "GoMoney",
  "GOOD SHEPHERD MICROFINANCE BANK",
  "Goodnews Microfinance Bank",
  "Greenwich Merchant Bank",
  "GROOMING MICROFINANCE BANK",
  "GTI MFB",
  "Guaranty Trust Bank",
  "Hackman Microfinance Bank",
  "Haggai Mortgage Bank",
  "Hasal Microfinance Bank",
  "Hayat Trust MFB",
  "HopePSB",
  "IBANK Microfinance Bank",
  "IBBU MFB",
  "Ibile Microfinance Bank",
  "Ibom Mortgage Bank",
  "Ikoyi Osun MFB",
  "Ilaro Poly Microfinance Bank",
  "Imowo MFB",
  "IMPERIAL HOMES MORTAGE BANK",
  "Infinity MFB",
  "Infinity trust Mortgage Bank",
  "ISUA MFB",
  "Jaiz Bank",
  "Jigawa Savings and Loans Limited",
  "Jubilee Life Mortgage Bank",
  "Kadpoly MFB",
  "KANOPOLY MFB",
  "Kayvee Microfinance Bank",
  "Kegow (Chamsmobile)",
  "Keystone Bank",
  "Kolomoni MFB",
  "Kolomoni Microfinance Bank",
  "KONGAPAY (Kongapay Technologies Limited)(formerly Zinternet)",
  "Kredi Money MFB LTD",
  "Kuda Bank",
  "Lagos Building Investment Company Plc.",
  "Lemmy MFB",
  "Letshego Microfinance Bank",
  "Links MFB",
  "Living Trust Mortgage Bank",
  "LOMA MFB",
  "Lotus Bank",
  "Maal MFB",
  "MAINSTREET MICROFINANCE BANK",
  "Mayden Microfinance Bank",
  "Mayfair MFB",
  "Mega Microfinance Bank",
  "Mint MFB",
  "MINT-FINEX MFB",
  "Money Master PSB",
  "Moniepoint MFB",
  "MTN Momo PSB",
  "MUTUAL BENEFITS MICROFINANCE BANK",
  "NDCC MICROFINANCE BANK",
  "NET MICROFINANCE BANK",
  "Nigerian Navy Microfinance Bank Limited",
  "NIRSAL MICROFINANCE",
  "Nombank MFB",
  "NOVA BANK",
  "Novus MFB",
  "NPF MICROFINANCE BANK",
  "NSUK MICROFINANACE BANK",
  "NUVION MFB",
  "Olabisi Onabanjo University Microfinance Bank",
  "OLUCHUKWU MICROFINANCE BANK LTD",
  "ONEUTILITY MFB LIMITED",
  "OPay Digital Services Limited (OPay)",
  "Optimus Bank Limited",
  "Pact Microfinance Bank",
  "Paga",
  "PalmPay",
  "Parallex Bank",
  "Parkway - ReadyCash",
  "PATHFINDER MICROFINANCE BANK LIMITED",
  "Paystack MFB",
  "Paystack-Titan",
  "Peace Microfinance Bank",
  "PECANTRUST MICROFINANCE BANK LIMITED",
  "Personal Trust MFB",
  "Petra Mircofinance Bank Plc",
  "Pettysave MFB",
  "PFI FINANCE COMPANY LIMITED",
  "Platinum Mortgage Bank",
  "Pocket App",
  "Polaris Bank",
  "Polyunwana MFB",
  "PremiumTrust Bank",
  "Prospa Capital Microfinance Bank",
  "PROSPERIS FINANCE LIMITED",
  "Providus Bank",
  "QuickFund MFB",
  "Rand Merchant Bank",
  "RANDALPHA MICROFINANCE BANK",
  "Rank MFB",
  "Refuge Mortgage Bank",
  "REHOBOTH MICROFINANCE BANK",
  "RenMoney Microfinance Bank",
  "Rephidim Microfinance Bank",
  "Retrust Mfb",
  "Rex Microfinance Bank",
  "Rigo Microfinance Bank Limited",
  "ROCKSHIELD MICROFINANCE BANK",
  "RSU MICROFINANCE BANK",
  "Rubies MFB",
  "Safe Haven MFB",
  "SAGE GREY FINANCE LIMITED",
  "Shepherd Trust Microfinance Bank",
  "Shield MFB",
  "Signature Bank Ltd",
  "Solid Allianze MFB",
  "Solid Rock MFB",
  "Sparkle Microfinance Bank",
  "SPECTRUM MFB LTD",
  "Springfield Microfinance Bank",
  "Springville MFB",
  "Stanbic IBTC Bank",
  "Standard Chartered Bank",
  "STANFORD MICROFINANCE BANK",
  "STATESIDE MICROFINANCE BANK",
  "STB Mortgage Bank",
  "Stellas MFB",
  "Sterling Bank",
  "Summit Bank",
  "Suntrust Bank",
  "Supreme MFB",
  "TAJ Bank",
  "Tangerine Money",
  "TASUED MICROFINANCE Bank LTD",
  "Tatum Bank",
  "Tatum Bank Ltd",
  "TENN",
  "Think Finance Microfinance Bank",
  "Titan Bank",
  "TransPay MFB",
  "TRUSTBANC J6 MICROFINANCE BANK",
  "TURBO MFB",
  "U and C MFB",
  "U&C Microfinance Bank Ltd (U AND C MFB)",
  "UBJ Microfinance Bank Limited",
  "UCEE MFB",
  "Uhuru MFB",
  "Ultraviolet Microfinance Bank",
  "Umunnachi Microfinance Bank Ltd",
  "Unaab Microfinance Bank Limited",
  "UNIABUJA MFB",
  "Unical MFB",
  "Unilag Microfinance Bank",
  "UNIMAID MICROFINANCE BANK",
  "Union Bank of Nigeria",
  "United Bank For Africa",
  "Unity Bank",
  "UNIUYO Microfinance Bank Ltd",
  "Uzondu Microfinance Bank Awka Anambra State",
  "Vale Finance Limited",
  "VFD Microfinance Bank Limited",
  "Victory MFB",
  "Waya Microfinance Bank",
  "Wema Bank",
  "Weston Charis MFB",
  "Whitecrust Finance Company",
  "Xpress Wallet",
  "YCT MFB",
  "Yes MFB",
  "Zap",
  "Zenith Bank",
  "Zitra MFB",
];

// Common short forms sellers actually type, keyed by the exact NIGERIAN_BANKS
// entry they should surface — a plain substring match on the full name alone
// misses these entirely (e.g. "uba" isn't a substring of "United Bank For
// Africa"). Covers the household-name banks people abbreviate by habit, not
// every MFB in the list.
const BANK_ALIASES: Record<string, string[]> = {
  "United Bank For Africa": ["UBA"],
  "Guaranty Trust Bank": ["GTB", "GTBank", "GTCO"],
  "First Bank of Nigeria": ["FBN", "First Bank"],
  "First City Monument Bank": ["FCMB"],
  "Union Bank of Nigeria": ["UBN"],
  "Standard Chartered Bank": ["SCB", "Standard Chartered"],
  "Stanbic IBTC Bank": ["IBTC", "Stanbic"],
  "Access Bank (Diamond)": ["Diamond Bank", "Diamond"],
  "Coronation Merchant Bank": ["Coronation"],
};

function bankMatches(bank: string, query: string): boolean {
  if (bank.toLowerCase().includes(query)) return true;
  return (BANK_ALIASES[bank] ?? []).some((alias) => alias.toLowerCase().includes(query));
}

type PayoutFormValues = { bankName: string; accountNumber: string; force?: boolean };

export function PayoutAccountSheet({
  initial,
  onSave,
  onClose,
  onSkip,
}: {
  initial: PayoutFormValues | null;
  onSave: (values: PayoutFormValues) => Promise<void>;
  onClose: () => void;
  /** The header's Skip. Falls back to onClose when the host has nothing
   *  extra to do (no setup checklist to advance). */
  onSkip?: () => void;
}) {
  // A full-screen sheet: the bottom nav steps aside. Save sits right under
  // the form, not in a bar at the screen bottom, where the keyboard hid it.
  useHideStoreNav(true);
  useLockedViewport();

  const [bankName, setBankName] = useState(initial?.bankName ?? "");
  const [accountNumber, setAccountNumber] = useState(initial?.accountNumber ?? "");
  const [saving, setSaving] = useState(false);
  const saveRef = useRef<HTMLButtonElement>(null);
  const [showErrors, setShowErrors] = useState(false);
  // A failed save used to do nothing at all -- the spinner stopped, the sheet
  // stayed open, and the seller was left to guess whether their bank details
  // had been stored. Silence is the worst possible answer for this screen.
  const [saveError, setSaveError] = useState<string | null>(null);
  // Paystack couldn't find the account: the seller may save it anyway, as
  // pending -- it's verified before any payout goes to it.
  const [unverified, setUnverified] = useState(false);
  // Once a bank is picked the list collapses to just that row — tapping the
  // search bar again is the only way back into the full list, so re-picking
  // doesn't mean scrolling past every bank a second time.
  const [listOpen, setListOpen] = useState(!initial?.bankName);

  const validAccountNumber = accountNumber.trim().length >= 10;
  const valid = bankName.trim().length > 0 && validAccountNumber;

  const filteredBanks = useMemo(() => {
    const q = bankName.trim().toLowerCase();
    if (!q) return NIGERIAN_BANKS;
    return NIGERIAN_BANKS.filter((b) => bankMatches(b, q));
  }, [bankName]);

  const visibleBanks = listOpen ? filteredBanks : bankName.trim() ? [bankName.trim()] : [];

  function selectBank(b: string) {
    setBankName(b);
    setListOpen(false);
  }

  async function handleSave(force = false) {
    if (!valid) {
      setShowErrors(true);
      return;
    }
    setSaving(true);
    setSaveError(null);
    setUnverified(false);
    try {
      await onSave({ bankName: bankName.trim(), accountNumber: accountNumber.trim(), force });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Could not save your payout account.");
      setUnverified((err as { code?: string } | null)?.code === "account_not_found");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 sd-step-bg text-sd-ink flex flex-col min-h-dvh animate-in fade-in slide-in-from-bottom-6 duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)]">
      <div className="sd-step-header px-4 h-14 flex items-center justify-between shrink-0">
        <button onClick={onClose} type="button" className="p-1 -ml-1">
          <X size={22} className="text-sd-ink-muted" />
        </button>
        <span className="font-semibold text-[17px] absolute left-1/2 -translate-x-1/2">
          Payout account
        </span>
        {/* Payout details aren't needed until the first order, and sellers
            come back for them then. A plain way out, not a guilt trip. */}
        <button
          type="button"
          onClick={onSkip ?? onClose}
          className="h-9 rounded-full bg-sd-ink px-4 text-[14px] font-semibold text-sd-bg active:scale-95 oak-motion-control"
        >
          Skip
        </button>
      </div>

      <div className="overflow-y-auto px-4 py-5 flex flex-col gap-4 flex-1">
        <div className="sd-step-card p-4">
          <p className="text-[19px] font-semibold text-sd-ink mb-1">Bank name</p>
          <p className="text-[14px] text-sd-ink-muted mb-3">Pick one or type your own.</p>
          <div
            className={`flex items-center gap-2.5 bg-sd-soft rounded-2xl px-4 py-3.5 border transition-colors duration-150 ${
              showErrors && !bankName.trim() ? "border-sd-danger-mark/50" : "border-transparent"
            }`}
          >
            <Search size={19} className="text-sd-ink-faint shrink-0" />
            <input
              value={bankName}
              onChange={(e) => {
                setBankName(e.target.value);
                setListOpen(true);
              }}
              onFocus={() => setListOpen(true)}
              placeholder="Search banks"
              className="bg-transparent text-[17px] flex-1 outline-none min-w-0"
            />
          </div>

          <div className="mt-3 max-h-[min(420px,45dvh)] overflow-y-auto border-2 border-sd-line-strong rounded-2xl">
            {visibleBanks.length === 0 ? (
              <p className="px-4 py-8 text-[15px] text-sd-ink-faint text-center">
                {listOpen ? "No matches — you can still use what you typed." : "No bank selected."}
              </p>
            ) : (
              visibleBanks.map((b) => {
                const isSelected = bankName === b;
                return (
                  <button
                    key={b}
                    type="button"
                    onClick={() => selectBank(b)}
                    aria-label={`Select ${b}`}
                    className="w-full flex items-center justify-between gap-3 px-4 py-4 border-b border-sd-step-edge last:border-0 text-left oak-motion-control"
                  >
                    <span
                      className={`text-[17px] leading-snug text-sd-ink ${isSelected ? "font-semibold" : ""}`}
                    >
                      {b}
                    </span>
                    {isSelected ? (
                      <Check size={20} className="text-sd-accent-ink shrink-0 oak-motion-pop" />
                    ) : (
                      <Plus size={20} className="text-sd-ink-faint shrink-0" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="sd-step-card p-4">
          <p className="text-[19px] font-semibold text-sd-ink mb-3">Account number</p>
          <input
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, "").slice(0, 10))}
            placeholder="0123456789"
            inputMode="numeric"
            // The keyboard's Enter key used to do nothing, and the keyboard
            // sat over Save. "Done" closes it and brings Save into view, the
            // usual end of a form's last field.
            enterKeyHint="done"
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              e.currentTarget.blur();
              saveRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
            }}
            className={`w-full bg-sd-soft text-[17px] border rounded-2xl px-4 py-3.5 outline-none focus:border-sd-accent transition-colors duration-150 ${
              showErrors && !validAccountNumber ? "border-sd-danger-mark/50" : "border-transparent"
            }`}
          />
          {showErrors && !validAccountNumber && (
            <p className="text-xs text-sd-danger-ink mt-1">Enter a 10-digit account number.</p>
          )}
        </div>

        <p className="px-1 text-[13px] leading-relaxed text-sd-ink-muted mb-2">
          Kept private — used only to send your payouts, never shared or shown to buyers.
        </p>

        <div className="space-y-2">
          {saveError && <p className="text-xs text-sd-danger-ink text-center">{saveError}</p>}
          {unverified && (
            <button
              type="button"
              onClick={() => void handleSave(true)}
              disabled={saving}
              className="w-full rounded-full border border-sd-step-edge bg-[var(--sd-step-card)] py-3.5 text-[15px] font-semibold text-sd-ink oak-motion-control active:scale-[0.98] disabled:opacity-50"
            >
              Continue anyway
              <span className="block text-[12px] font-normal text-sd-ink-muted">
                We&apos;ll verify it before your first payout
              </span>
            </button>
          )}
          <button
            ref={saveRef}
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="w-full bg-sd-accent text-sd-on-accent text-[17px] font-semibold rounded-full py-4 shadow-[var(--sd-shadow-lift)] oak-motion-control active:scale-[0.98] active:bg-sd-accent-pressed disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save payout details"}
          </button>
        </div>
      </div>
    </div>
  );
}
