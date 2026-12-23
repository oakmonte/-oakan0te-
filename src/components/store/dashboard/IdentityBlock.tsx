import { useEffect, useId, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, Pencil, Plus, Store as StoreIcon } from "lucide-react";
import { useActiveStore, type OwnedStoreSummary } from "@/hooks/use-own-store";
import { startBackgroundUpload, onBackgroundUploadDone } from "@/lib/background-upload";
import { saveStoreLogoUrl, type StoreLogo } from "@/lib/store-logo";
import { EditIdentitySheet } from "./EditIdentitySheet";

/** The top of the dashboard: who this store is, and the three things a seller
 *  most often wants to do with it.
 *
 *  The name doubles as the store switcher. The native <select> that used to sit
 *  in the dashboard header is gone -- two switchers on one screen, looking
 *  completely different and doing the same thing, is worse than either alone.
 *
 *  `logo` is owned by the dashboard rather than fetched here, so the share sheet
 *  shows the same picture as this avatar. `undefined` means still loading, and
 *  is drawn as a plain disc: showing "Add a store picture" to a seller who
 *  already has one, for the length of a round trip, is a small lie. */
export function IdentityBlock({
  store,
  logo,
  onLogoChange,
  onShare,
}: {
  store: OwnedStoreSummary;
  logo: StoreLogo | undefined;
  onLogoChange: (url: string | null) => void;
  onShare: () => void;
}) {
  const { stores, setActiveId } = useActiveStore();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [logoNote, setLogoNote] = useState<string | null>(null);
  // The pencil on the picture: edit the picture and the name together.
  const [editing, setEditing] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const logoUrl = logo?.url ?? null;

  // Outside tap and Escape both close. Not scroll -- a panel that vanishes
  // because the page moved a pixel under a thumb reads as a misfire. Escape
  // hands focus back to the trigger, so keyboard and switch-control users are
  // not dropped at the top of the document.
  useEffect(() => {
    if (!switcherOpen) return;
    function onDown(e: PointerEvent) {
      if (!switcherRef.current?.contains(e.target as Node)) setSwitcherOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setSwitcherOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [switcherOpen]);

  function uploadLogo(file: File) {
    setLogoNote(null);
    const previous = logoUrl;
    // The background uploader rather than local state: an upload owned by a
    // component that might unmount mid-flight is exactly the orphaned-file bug
    // that module exists to prevent. It also returns an object URL, so the
    // avatar changes the instant a file is chosen.
    const { id, previewUrl } = startBackgroundUpload(file, "store-theme-image", "store picture");
    onLogoChange(previewUrl);
    onBackgroundUploadDone(id, (upload) => {
      // Only ever persist a real remote URL. A blob: URL written to the database
      // is dead the moment the tab closes and would look fine until reload. A
      // failed upload keeps the preview; the shared upload toast owns retry.
      if (upload.status !== "success" || !upload.url) return;
      const url = upload.url;
      onLogoChange(url);
      saveStoreLogoUrl(store.id, url).catch((err) => {
        console.error("IdentityBlock: could not save the store logo", err);
        onLogoChange(previous);
        setLogoNote("Couldn’t save your picture. Try again in a moment.");
      });
    });
  }

  const name = (
    <span className="sd-brandname line-clamp-2 text-[22px] leading-tight tracking-[-0.01em] text-sd-ink">
      {store.brand_name}
    </span>
  );

  return (
    <header className="flex flex-col gap-4">
      {editing && (
        <EditIdentitySheet
          store={store}
          logoUrl={logoUrl}
          // Until the stores.logo_url migration is applied there is nowhere to
          // keep a store's own picture; the sheet says so instead of uploading
          // a file that would be gone on the next visit.
          canSaveLogo={!logo || logo.canSaveOwnLogo}
          onLogoFramed={uploadLogo}
          onClose={() => setEditing(false)}
        />
      )}

      <div className="flex items-center gap-3.5">
        {/* The whole 72px avatar is the button. The badge is decoration: a 28px
            target on the edge of a 72px circle was the smallest control on the
            screen for one of its most personal actions. It opens the edit
            sheet: the store's picture and its name, together. */}
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label="Edit your store’s picture and name"
          className="relative shrink-0 rounded-full oak-motion-control active:scale-[0.96]"
        >
          {logoUrl ? (
            <img
              src={logoUrl}
              alt=""
              className="h-[72px] w-[72px] rounded-full bg-sd-soft object-cover ring-1 ring-sd-line"
            />
          ) : (
            <span className="grid h-[72px] w-[72px] place-items-center rounded-full bg-sd-soft ring-1 ring-sd-line">
              {logo !== undefined && <StoreIcon size={26} className="text-sd-ink-muted" />}
            </span>
          )}
          {logo !== undefined && (
            <span
              aria-hidden
              className="pointer-events-none absolute -bottom-0.5 -right-0.5 grid h-7 w-7 place-items-center rounded-full bg-sd-accent text-sd-on-accent ring-[3px] ring-sd-bg"
            >
              <Pencil size={13} strokeWidth={2.25} />
            </span>
          )}
        </button>

        <div ref={switcherRef} className="relative min-w-0 flex-1">
          <h1>
            <button
              ref={triggerRef}
              type="button"
              onClick={() => setSwitcherOpen((v) => !v)}
              aria-expanded={switcherOpen}
              aria-controls={listId}
              aria-label={`${store.brand_name}, ${stores.length > 1 ? "switch store" : "add a store"}`}
              className="-m-1 flex w-full items-center gap-1.5 rounded-xl p-1 text-left oak-motion-control active:scale-[0.98]"
            >
              {name}
              <ChevronDown
                size={16}
                className={`shrink-0 text-sd-ink-muted transition-transform duration-[250ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  switcherOpen ? "rotate-180" : ""
                }`}
              />
            </button>
          </h1>
          <p className="mt-0.5 truncate text-[13px] font-medium text-sd-ink-muted">
            @{store.store_username}
          </p>

          {switcherOpen && (
            // Deliberately not role="menu". That role promises arrow-key
            // navigation and focus management a native list of buttons already
            // does better on its own; claiming it without implementing it is
            // worse than claiming nothing.
            <div
              id={listId}
              className="sd-dropdown-in absolute inset-x-0 top-full z-30 mt-2 origin-top overflow-hidden rounded-2xl border border-sd-line bg-sd-surface shadow-[var(--sd-shadow-float)]"
            >
              {stores.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-current={s.id === store.id ? "true" : undefined}
                  onClick={() => {
                    setActiveId(s.id);
                    setSwitcherOpen(false);
                  }}
                  className={`flex w-full flex-col items-start px-4 py-3 text-left oak-motion-control focus-visible:outline-offset-[-3px] ${
                    s.id === store.id ? "bg-sd-accent-tint" : ""
                  }`}
                >
                  <span className="text-[14px] font-semibold text-sd-ink">{s.brand_name}</span>
                  <span className="text-[12px] text-sd-ink-muted">@{s.store_username}</span>
                </button>
              ))}
              <Link
                to="/name-your-store"
                search={{ new: true }}
                className="oak-tap flex w-full items-center gap-2 border-t border-sd-line px-4 py-3.5 text-[14px] font-semibold text-sd-accent-ink oak-motion-control focus-visible:outline-offset-[-3px]"
              >
                <Plus size={16} />
                Add a store
              </Link>
            </div>
          )}
        </div>
      </div>

      {logoNote && (
        <p role="status" className="-mt-1 text-[13px] text-sd-ink-muted">
          {logoNote}
        </p>
      )}

      {/* Two peers, both outlined. The hero's "Share your store link" is the
          one filled button on the page for a seller with no orders. No Visit
          store: Diadem's call (2026-12-07) -- Edit store already shows the
          store. 44px tall, and no-wrap so a larger text size shrinks the gap
          before it breaks a label across two lines inside a pill. */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onShare}
          className="grid h-11 place-items-center whitespace-nowrap rounded-full border border-sd-line bg-sd-surface px-2 text-[13px] font-semibold text-sd-ink oak-motion-control active:scale-[0.97]"
        >
          Share link
        </button>
        <Link
          to="/store/theme"
          className="oak-tap grid h-11 place-items-center whitespace-nowrap rounded-full border border-sd-line bg-sd-surface px-2 text-[13px] font-semibold text-sd-ink oak-motion-control active:scale-[0.97]"
        >
          Edit store
        </Link>
      </div>
    </header>
  );
}
