import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ShoppingBag, Store, Upload, Check, X } from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { authedFetch } from "@/lib/authed-fetch";
import { useActiveStoreId } from "@/hooks/use-own-store";
import { Spinner } from "@/components/spinner";
import { csvFileProblem } from "@/lib/csv-file-check";
import { BUMPA_API_IMPORT_ENABLED } from "@/lib/features";
import { DesktopPanel } from "@/components/store/DesktopPanel";
import { isNativeApp } from "@/lib/native/platform";
import { openSignInBrowser } from "@/lib/native/oauth";

export const Route = createFileRoute("/store/products_/upload")({
  component: ProductsUpload,
});

// Mirrors import_jobs.status per the platform-import-contract skill
// (oakmonte-import-worker/skills/platform-import-contract.md): pending ->
// running -> succeeded | failed | partial. "done" covers succeeded/failed/
// partial, matching the worker's own api.import.status.ts response shape.
type JobStatus = {
  id: string;
  status: string;
  error: string | null;
  done: boolean;
  result?: { created?: number; updated?: number; failed?: number; warnings?: unknown[] } | null;
};

const POLL_MS = 3000;

function JobBanner({ job, onDismiss }: { job: JobStatus; onDismiss: () => void }) {
  const inProgress = job.status === "pending" || job.status === "running";
  const ok = job.status === "succeeded";
  const partial = job.status === "partial";

  return (
    <div
      className={`mx-4 mt-4 rounded-xl border p-3 flex items-start gap-3 animate-in fade-in slide-in-from-top-2 duration-200 ${
        inProgress
          ? "border-sd-line bg-sd-elevated"
          : ok
            ? "border-sd-line bg-sd-elevated"
            : "border-sd-danger-mark/20 bg-sd-danger-mark/10"
      }`}
    >
      <div className="mt-0.5 shrink-0">
        {inProgress ? (
          <Spinner className="text-sd-ink-faint" />
        ) : ok || partial ? (
          <Check size={18} className="text-sd-ink" />
        ) : (
          <X size={18} className="text-sd-danger-ink" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-sd-ink">
          {inProgress
            ? "Import running…"
            : ok
              ? "Import finished"
              : partial
                ? "Import finished with issues"
                : "Import failed"}
        </p>
        {job.error && <p className="text-xs text-sd-ink-muted mt-0.5 break-words">{job.error}</p>}
        {job.result && (job.result.created || job.result.updated) ? (
          <p className="text-xs text-sd-ink-faint mt-0.5">
            {job.result.created ?? 0} created · {job.result.updated ?? 0} updated
            {job.result.failed ? ` · ${job.result.failed} failed` : ""}
          </p>
        ) : null}
      </div>
      {job.done && (
        <button type="button" onClick={onDismiss} className="shrink-0 p-1 -mr-1 -mt-1">
          <X size={16} className="text-sd-ink-faint" />
        </button>
      )}
    </div>
  );
}

// Plain on purpose: one list, quiet colours, and blue only on the one button
// that moves you forward (Connect). Everything else is the dashboard's ink.
const INPUT =
  "h-12 w-full rounded-xl border border-sd-line bg-sd-surface px-3.5 text-base text-sd-ink outline-none transition-colors duration-150 focus:border-sd-ink-faint";
const PRIMARY =
  "h-12 w-full rounded-xl bg-sd-accent text-[15px] font-semibold text-sd-on-accent disabled:opacity-40 oak-motion-control active:scale-[0.98] active:bg-sd-accent-pressed";
const SECONDARY =
  "flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-sd-line text-[15px] font-semibold text-sd-ink disabled:opacity-40 oak-motion-control active:scale-[0.98]";

function SourceIcon({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sd-elevated text-sd-ink">
      {children}
    </div>
  );
}

/** The CSV route under a connect form: a quiet button and where to get the
 *  file. `alone` when there's no form above it. */
function CsvOption({
  label,
  hint,
  alone = false,
  disabled,
  onClick,
}: {
  label: string;
  hint?: string;
  alone?: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <div className={alone ? "" : "mt-5 border-t border-sd-line pt-5"}>
      {!alone && (
        <p className="mb-2.5 text-[14px] text-sd-ink-muted">Or upload a CSV file instead</p>
      )}
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={alone ? `${PRIMARY} flex items-center justify-center gap-2` : SECONDARY}
      >
        <Upload size={17} />
        {label}
      </button>
      {hint && <p className="mt-2 text-[13px] text-sd-ink-faint">{hint}</p>}
    </div>
  );
}

/** One place products can come from: a row that opens to its options. */
function SourceCard({
  icon,
  title,
  connected,
  open,
  onToggle,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  connected: boolean;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-sd-line bg-sd-surface">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left oak-motion-control"
      >
        <SourceIcon>{icon}</SourceIcon>
        <p className="min-w-0 flex-1 text-[16px] font-semibold text-sd-ink">{title}</p>
        {connected && (
          <span className="flex items-center gap-1 text-[13px] text-sd-ink-muted">
            <Check size={14} /> Connected
          </span>
        )}
        <ChevronDown
          size={18}
          className={`shrink-0 text-sd-ink-faint transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>
      {open && (
        <div className="px-4 pb-5 pt-1 animate-in fade-in slide-in-from-top-2 duration-200 ease-out">
          {children}
        </div>
      )}
    </div>
  );
}

/** Hidden file input; exposes a single `pick()` that resolves with the chosen file. */
function useFilePicker() {
  const inputRef = useRef<HTMLInputElement>(null);
  const resolveRef = useRef<((file: File | null) => void) | null>(null);

  const node = (
    <input
      ref={inputRef}
      type="file"
      accept=".csv,text/csv"
      className="hidden"
      onChange={(e) => {
        const file = e.target.files?.[0] ?? null;
        e.target.value = "";
        resolveRef.current?.(file);
        resolveRef.current = null;
      }}
    />
  );

  function pick(): Promise<File | null> {
    return new Promise((resolve) => {
      resolveRef.current = resolve;
      inputRef.current?.click();
    });
  }

  return { node, pick };
}

function ProductsUpload() {
  const navigate = useNavigate();
  const { storeId } = useActiveStoreId();

  const [openSection, setOpenSection] = useState<"shopify" | "bumpa" | null>(null);
  const [shopDomain, setShopDomain] = useState("");
  const [bumpaKey, setBumpaKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [connectedNote, setConnectedNote] = useState<"shopify" | "bumpa" | null>(null);
  // What this store has connected; "Import my … products" only appears once
  // there's a connection to import from.
  const [connected, setConnected] = useState({ shopify: false, bumpa: false });
  const loadConnections = useCallback(async () => {
    try {
      const res = await authedFetch("/api/store/connections");
      const data = (res.ok ? await res.json() : null) as {
        shopify?: boolean;
        bumpa?: boolean;
      } | null;
      return data ? { shopify: !!data.shopify, bumpa: !!data.bumpa } : null;
    } catch {
      return null;
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    void loadConnections().then((next) => {
      if (!cancelled && next) setConnected(next);
    });
    return () => {
      cancelled = true;
    };
  }, [loadConnections]);
  const [job, setJob] = useState<JobStatus | null>(null);

  const shopifyPicker = useFilePicker();
  const bumpaPicker = useFilePicker();
  const universalPicker = useFilePicker();

  // Polls the most recently created job until it reaches a terminal state.
  // Only one job is tracked at a time — the worker processes one job per
  // tick anyway (see index.js), so showing more than the latest adds
  // complexity without telling a seller anything they need mid-import.
  useEffect(() => {
    if (!job || job.done) return;
    const timer = setInterval(async () => {
      try {
        const res = await authedFetch(`/api/import/status?jobId=${job.id}`);
        const data = await res.json();
        if (!res.ok) return;
        setJob(data as JobStatus);
      } catch {
        // Transient network error — next tick tries again.
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [job]);

  async function uploadCsv(file: File, platform: "csv" | "bumpa", profile?: string) {
    if (!storeId) {
      setError("No store found on this account");
      return;
    }
    // Checked here so a wrong file says so straight away, not as a failed
    // import a minute later (the server checks again).
    const problem = await csvFileProblem(file);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError("");

    const form = new FormData();
    form.append("file", file);
    form.append("storeId", storeId);
    form.append("platform", platform);
    if (profile) form.append("profile", profile);

    try {
      const res = await authedFetch("/api/import/csv", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed");
      setJob({ id: data.jobId, status: data.status ?? "pending", error: null, done: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  /** Starts a credential-based catalogue pull. Nothing is uploaded — the
   *  token/key already lives in store_credentials and only the worker reads
   *  it, so this just enqueues the job and hands the id to the same poller
   *  the CSV path uses. */
  async function startImport(platform: "shopify" | "bumpa-api") {
    if (!storeId) {
      setError("No store found on this account");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await authedFetch("/api/import/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId, platform }),
      });
      const data = await res.json();
      // Shopify ended the connection: back to the form that makes a new one.
      if (data.reconnect) setConnected((c) => ({ ...c, [platform]: false }));
      if (!res.ok) throw new Error(data.error ?? "Could not start the import");
      setJob({ id: data.jobId, status: data.status ?? "pending", error: null, done: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the import");
    } finally {
      setBusy(false);
    }
  }

  async function connectShopify() {
    if (!storeId) {
      setError("No store found on this account");
      return;
    }
    const shop = shopDomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "");
    if (!shop) {
      setError("Enter your shop domain first");
      return;
    }
    const domain = shop.endsWith(".myshopify.com") ? shop : `${shop}.myshopify.com`;

    setBusy(true);
    setError("");
    try {
      const res = await authedFetch("/api/shopify/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shop: domain, storeId, app: isNativeApp() }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data.error ?? "Could not start Shopify connect");
      // Shopify's own consent screen is where the merchant actually
      // authorizes — nothing here can or should skip that step.
      if (isNativeApp()) {
        // The app can't navigate away to myshopify.com (it would land in
        // Chrome and leave this page spinning). Approve in the phone's browser
        // instead; the approval comes back to the app at /connect/shopify,
        // which finishes it here, signed in. Closed without approving: the
        // page stays, and this re-reads the connections as before.
        await openSignInBrowser(data.url);
        const next = await loadConnections();
        if (next) setConnected(next);
        if (next?.shopify) setConnectedNote("shopify");
        setBusy(false);
        return;
      }
      window.location.href = data.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect Shopify");
      setBusy(false);
    }
  }

  async function connectBumpa() {
    if (!storeId) {
      setError("No store found on this account");
      return;
    }
    if (!bumpaKey.trim()) {
      setError("Enter your Bumpa API key first");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await authedFetch("/api/bumpa/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId, apiKey: bumpaKey.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not connect Bumpa");
      setBumpaKey("");
      setConnectedNote("bumpa");
      setConnected((c) => ({ ...c, bumpa: true }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect Bumpa");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-sd-surface pb-28">
      <div className="sticky top-14 z-20 bg-sd-surface/95 backdrop-blur border-b border-sd-line px-4 h-14 flex items-center">
        <BackButton
          icon="chevron"
          size={18}
          label="Products"
          className="text-sm text-sd-ink-muted flex items-center gap-0.5 -ml-1"
        />
        <span className="font-semibold text-[15px] absolute left-1/2 -translate-x-1/2">
          Import products
        </span>
      </div>
      <DesktopPanel narrow>
        {job && <JobBanner job={job} onDismiss={() => setJob(null)} />}
        {error && (
          <p
            role="alert"
            className="mx-4 mt-4 rounded-xl bg-sd-danger-mark/10 px-4 py-3 text-sm text-sd-danger-ink animate-in fade-in slide-in-from-top-1 duration-200"
          >
            {error}
          </p>
        )}

        <div className="px-4 pt-5">
          <p className="px-1 text-[15px] leading-relaxed text-sd-ink-muted">
            Selling somewhere else already? Bring your products here instead of listing them again.
            Pick where they are now.
          </p>

          <div className="mt-5 flex flex-col gap-3">
            <SourceCard
              icon={<ShoppingBag size={20} />}
              title="Shopify"
              connected={connected.shopify}
              open={openSection === "shopify"}
              onToggle={() => setOpenSection((v) => (v === "shopify" ? null : "shopify"))}
            >
              {connected.shopify ? (
                <button
                  type="button"
                  onClick={() => startImport("shopify")}
                  disabled={busy}
                  className={PRIMARY}
                >
                  Import my Shopify products
                </button>
              ) : (
                <>
                  <label className="block text-[14px] text-sd-ink-muted" htmlFor="shop-domain">
                    Your Shopify address
                  </label>
                  <input
                    id="shop-domain"
                    value={shopDomain}
                    onChange={(e) => setShopDomain(e.target.value)}
                    placeholder="mystore.myshopify.com"
                    autoCapitalize="none"
                    autoCorrect="off"
                    className={`mt-2 ${INPUT}`}
                  />
                  <button
                    type="button"
                    onClick={connectShopify}
                    disabled={busy || !shopDomain.trim()}
                    className={`mt-3 ${PRIMARY}`}
                  >
                    Connect Shopify
                  </button>
                </>
              )}
              <CsvOption
                label="Upload Shopify CSV"
                hint="In Shopify: Products → Export."
                disabled={busy}
                onClick={async () => {
                  const file = await shopifyPicker.pick();
                  if (file) uploadCsv(file, "csv", "shopify");
                }}
              />
            </SourceCard>

            <SourceCard
              icon={<Store size={20} />}
              title="Bumpa"
              connected={BUMPA_API_IMPORT_ENABLED && connected.bumpa}
              open={openSection === "bumpa"}
              onToggle={() => setOpenSection((v) => (v === "bumpa" ? null : "bumpa"))}
            >
              {BUMPA_API_IMPORT_ENABLED &&
                (connected.bumpa ? (
                  <button
                    type="button"
                    onClick={() => startImport("bumpa-api")}
                    disabled={busy}
                    className={PRIMARY}
                  >
                    Import my Bumpa products
                  </button>
                ) : (
                  <>
                    <label className="block text-[14px] text-sd-ink-muted" htmlFor="bumpa-key">
                      Your Bumpa API key
                    </label>
                    <input
                      id="bumpa-key"
                      value={bumpaKey}
                      onChange={(e) => setBumpaKey(e.target.value)}
                      placeholder="Paste your API key"
                      type="password"
                      autoCapitalize="none"
                      autoCorrect="off"
                      className={`mt-2 ${INPUT}`}
                    />
                    <p className="mt-2 text-[13px] text-sd-ink-faint">In Bumpa: Settings → API.</p>
                    <button
                      type="button"
                      onClick={connectBumpa}
                      disabled={busy || !bumpaKey.trim()}
                      className={`mt-3 ${PRIMARY}`}
                    >
                      Connect Bumpa
                    </button>
                  </>
                ))}
              <CsvOption
                label="Upload Bumpa CSV"
                hint="In Bumpa: Products → Export."
                alone={!BUMPA_API_IMPORT_ENABLED}
                disabled={busy}
                onClick={async () => {
                  const file = await bumpaPicker.pick();
                  if (file) uploadCsv(file, "bumpa");
                }}
              />
            </SourceCard>

            {/* Universal CSV */}
            <button
              type="button"
              onClick={async () => {
                const file = await universalPicker.pick();
                if (file) uploadCsv(file, "csv");
              }}
              disabled={busy}
              className="flex items-center gap-3.5 rounded-2xl border border-sd-line bg-sd-surface px-4 py-3.5 text-left oak-motion-control active:scale-[0.99] disabled:opacity-40"
            >
              <SourceIcon>
                <Upload size={20} />
              </SourceIcon>
              <div className="min-w-0 flex-1">
                <p className="text-[16px] font-semibold text-sd-ink">Somewhere else</p>
                <p className="mt-0.5 text-[13px] text-sd-ink-muted">Upload any CSV file</p>
              </div>
              <ChevronRight size={18} className="shrink-0 text-sd-ink-faint" />
            </button>
          </div>
        </div>

        {shopifyPicker.node}
        {bumpaPicker.node}
        {universalPicker.node}
      </DesktopPanel>
    </div>
  );
}
