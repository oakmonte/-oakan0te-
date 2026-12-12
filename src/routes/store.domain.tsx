import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Check, Clock, Copy, Globe, Loader2, Share2 } from "lucide-react";
import { toast } from "sonner";
import { DesktopPanel } from "@/components/store/DesktopPanel";
import { useActiveStoreId } from "@/hooks/use-own-store";
import { authedFetch } from "@/lib/authed-fetch";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { storefrontLabel, storefrontUrl } from "@/lib/store-host";

export const Route = createFileRoute("/store/domain")({
  head: () => ({ meta: [{ title: "Domain — Oakmonte" }] }),
  component: DomainPage,
});

type DnsRecord = { type: string; name: string; value: string };
type Status = { domain: string; connected: boolean; records: DnsRecord[] };
type State = { ready: boolean; domain: string | null; status?: Status | null };

/** Store -> Domain: the store's free address, and connecting the seller's
 *  own domain (amaka.com). Adding it registers it with Vercel
 *  (api.store.domain.ts); the seller adds the DNS records shown here at
 *  their registrar, and the store goes live there with HTTPS. */
function DomainPage() {
  const { storeId } = useActiveStoreId();
  const [state, setState] = useState<State | null>(null);
  const [handle, setHandle] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<"add" | "check" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const load = useCallback(async () => {
    if (!storeId) return;
    const res = await authedFetch(`/api/store/domain?storeId=${encodeURIComponent(storeId)}`);
    if (!res.ok) throw new Error(String(res.status));
    setState((await res.json()) as State);
  }, [storeId]);

  useEffect(() => {
    if (!storeId) return;
    void load().catch(() => setError("Couldn't load your domain. Reopen this page to try again."));
    void supabase
      .from("stores")
      .select("store_username")
      .eq("id", storeId)
      .maybeSingle()
      .then(({ data }) => setHandle(data?.store_username ?? null));
  }, [storeId, load]);

  async function add() {
    if (!storeId || !input.trim() || busy) return;
    setBusy("add");
    setError(null);
    try {
      const res = await authedFetch("/api/store/domain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId, domain: input }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        domain?: string;
        status?: Status | null;
      };
      if (!res.ok) throw new Error(body.error ?? "Couldn't add that domain.");
      setState({ ready: true, domain: body.domain ?? null, status: body.status ?? null });
      setInput("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function check() {
    setBusy("check");
    setError(null);
    try {
      await load();
    } catch {
      setError("Couldn't check right now. Try again in a minute.");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!storeId) return;
    setBusy("remove");
    setError(null);
    try {
      const res = await authedFetch(`/api/store/domain?storeId=${encodeURIComponent(storeId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error();
      setState((s) => (s ? { ...s, domain: null, status: null } : s));
      setConfirmRemove(false);
    } catch {
      setError("Couldn't remove the domain. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const status = state?.status ?? null;

  return (
    <DesktopPanel>
      <div className="px-4 py-6 md:px-0 md:pt-0">
        <h1 className="mb-1 text-lg font-semibold">Domain</h1>
        <p className="mb-6 text-sm text-sd-ink-muted">Where buyers find your store.</p>

        {handle && (
          <div className="sd-step-card mb-4 flex items-center gap-3 p-4">
            <div className="rounded-full bg-sd-accent-tint p-2.5">
              <Globe size={18} className="text-sd-accent-ink" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-sd-ink-muted">Your free address</p>
              <p className="truncate text-sm font-semibold text-sd-ink">
                {storefrontLabel(handle)}
              </p>
            </div>
            <AddressActions url={storefrontUrl(handle)} name={handle} />
          </div>
        )}

        {state === null && !error && <div className="sd-step-card h-40 animate-pulse" />}

        {state && !state.domain && (
          <div className="sd-step-card p-4 animate-in fade-in duration-300">
            <p className="text-sm font-semibold text-sd-ink">Use your own domain</p>
            <p className="mt-1 text-xs leading-relaxed text-sd-ink-muted">
              Already own a domain, like amaka.com? Connect it and your store opens there. Buy one
              from any registrar first (Namecheap, GoDaddy, Whogohost…).
            </p>
            <form
              className="mt-4 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void add();
              }}
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="amaka.com"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                disabled={!state.ready}
                aria-label="Your domain"
                className="h-12 min-w-0 flex-1 rounded-full border border-sd-line bg-sd-elevated px-4 text-[16px] text-sd-ink outline-none focus:border-sd-accent disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!state.ready || !input.trim() || busy !== null}
                className="flex h-12 shrink-0 items-center gap-2 rounded-full bg-sd-accent px-5 text-[15px] font-semibold text-sd-on-accent active:scale-[0.98] disabled:opacity-50"
              >
                {busy === "add" && <Loader2 size={16} className="animate-spin" />}
                Connect
              </button>
            </form>
            {!state.ready && (
              <p className="mt-3 text-xs text-sd-ink-muted">
                Connecting your own domain opens soon.
              </p>
            )}
          </div>
        )}

        {state?.domain && (
          <div className="sd-step-card p-4 animate-in fade-in duration-300">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-sd-ink-muted">Your domain</p>
                <p className="truncate text-base font-semibold text-sd-ink">{state.domain}</p>
              </div>
              {status?.connected ? (
                <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-400/15 px-2.5 py-1 text-[11px] font-medium text-emerald-600">
                  <Check size={11} />
                  Connected
                </span>
              ) : (
                <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-amber-400/15 px-2.5 py-1 text-[11px] font-medium text-amber-600">
                  <Clock size={11} />
                  Waiting for DNS
                </span>
              )}
            </div>

            {status?.connected ? (
              <div className="mt-3 flex items-center justify-between gap-3">
                <a
                  href={`https://${state.domain}`}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 truncate text-sm font-bold text-sd-accent-ink"
                >
                  Open {state.domain} →
                </a>
                <AddressActions url={`https://${state.domain}`} name={state.domain} />
              </div>
            ) : (
              <>
                <p className="mt-4 text-xs leading-relaxed text-sd-ink-muted">
                  Where you bought the domain, open its DNS settings and add{" "}
                  {status && status.records.length > 1 ? "these records" : "this record"}. It can
                  take a few minutes to a few hours to work; HTTPS is set up for you.
                </p>
                <div className="mt-3 flex flex-col gap-2">
                  {(status?.records ?? []).map((r) => (
                    <RecordRow key={`${r.type}-${r.name}-${r.value}`} record={r} />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => void check()}
                  disabled={busy !== null}
                  className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-sd-accent text-[15px] font-semibold text-sd-on-accent active:scale-[0.98] disabled:opacity-60"
                >
                  {busy === "check" && <Loader2 size={16} className="animate-spin" />}
                  Check again
                </button>
              </>
            )}

            <div className="mt-4 border-t border-sd-line pt-3">
              {confirmRemove ? (
                <div className="flex items-center gap-2">
                  <p className="flex-1 text-xs text-sd-ink-muted">
                    Remove {state.domain}? Your free address keeps working.
                  </p>
                  <button
                    type="button"
                    onClick={() => setConfirmRemove(false)}
                    className="h-9 rounded-full px-3 text-sm font-semibold text-sd-ink-muted"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove()}
                    disabled={busy !== null}
                    className="flex h-9 items-center gap-1.5 rounded-full bg-sd-soft px-4 text-sm font-semibold text-red-500"
                  >
                    {busy === "remove" && <Loader2 size={14} className="animate-spin" />}
                    Remove
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmRemove(true)}
                  className="text-sm font-semibold text-sd-ink-muted"
                >
                  Remove domain
                </button>
              )}
            </div>
          </div>
        )}

        {error && <p className="mt-3 text-sm text-red-500">{error}</p>}
      </div>
    </DesktopPanel>
  );
}

function RecordRow({ record }: { record: DnsRecord }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="grid grid-cols-[64px_1fr] gap-x-3 gap-y-1 rounded-2xl border border-sd-line bg-sd-elevated p-3 text-sm">
      <span className="text-xs text-sd-ink-muted">Type</span>
      <span className="font-semibold text-sd-ink">{record.type}</span>
      <span className="text-xs text-sd-ink-muted">Name</span>
      {record.name === "@" ? (
        // The mono font's @ reads as a random squiggle; the plain one at size,
        // with words beside it, is unmistakable.
        <span className="text-sd-ink">
          <span className="text-base font-semibold">@</span>
          <span className="ml-2 text-xs text-sd-ink-muted">
            the &ldquo;at&rdquo; sign, meaning the domain itself
          </span>
        </span>
      ) : (
        <span className="font-mono text-sd-ink">{record.name}</span>
      )}
      <span className="text-xs text-sd-ink-muted">Value</span>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard?.writeText(record.value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
        className="flex min-w-0 items-center gap-2 text-left font-mono text-sd-ink"
      >
        <span className="min-w-0 break-all">{record.value}</span>
        {copied ? (
          <Check size={14} className="shrink-0 text-emerald-500" />
        ) : (
          <Copy size={14} className="shrink-0 text-sd-ink-muted" />
        )}
      </button>
    </div>
  );
}

/** Copy and Share for a store address: Share opens the phone's share sheet
 *  (copies where there's none), Copy puts the link on the clipboard. */
function AddressActions({ url, name }: { url: string; name: string }) {
  const [copied, setCopied] = useState(false);
  const btn =
    "grid h-10 w-10 shrink-0 place-items-center rounded-full bg-sd-soft text-sd-ink oak-motion-control active:scale-[0.94]";

  function copy() {
    void navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      toast("Store link copied");
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div className="flex shrink-0 items-center gap-2">
      <button type="button" onClick={copy} aria-label="Copy store link" className={btn}>
        {copied ? <Check size={17} className="text-emerald-500" /> : <Copy size={17} />}
      </button>
      <button
        type="button"
        onClick={() => {
          if (navigator.share) void navigator.share({ title: name, url }).catch(() => {});
          else copy();
        }}
        aria-label="Share store link"
        className={btn}
      >
        <Share2 size={17} />
      </button>
    </div>
  );
}
