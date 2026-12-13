import { useState } from "react";
import { Camera, Store as StoreIcon, X } from "lucide-react";
import { PageSheet } from "@/components/PageSheet";
import { LogoEditor } from "@/components/store/LogoEditor";
import { useFilePicker } from "@/hooks/use-file-picker";
import { announceStoresChanged, type OwnedStoreSummary } from "@/hooks/use-own-store";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { withoutApostrophes } from "@/lib/store-name";

/** Longer than any real brand; short enough to fit a storefront header. */
const NAME_MAX = 60;

/** The dashboard's "edit store" sheet, from the pencil on the store picture:
 *  the two things that say who a store is -- its picture and its name.
 *
 *  A page, not a bottom sheet, because it has a text field (PageSheet: a
 *  fixed layer over a scrolling page is what the iPhone keyboard breaks).
 *  The @handle isn't editable here: it's the store's address, and changing
 *  it would break every link the seller has already shared. */
export function EditIdentitySheet({
  store,
  logoUrl,
  canSaveLogo,
  onLogoFramed,
  onClose,
}: {
  store: OwnedStoreSummary;
  logoUrl: string | null;
  /** False until stores.logo_url exists (see IdentityBlock). */
  canSaveLogo: boolean;
  /** A picked and framed picture, for the dashboard's uploader. */
  onLogoFramed: (file: File) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(store.brand_name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logoNote, setLogoNote] = useState<string | null>(null);
  // Picked, waiting in LogoEditor (crop + frame) before upload.
  const [editFile, setEditFile] = useState<File | null>(null);
  const { node: fileInput, pick } = useFilePicker("image/*");

  const trimmed = name.trim();
  const changed = trimmed !== store.brand_name;
  const canSave = changed && trimmed.length > 0 && !saving;

  async function pickLogo() {
    if (!canSaveLogo) {
      setLogoNote("Store pictures aren’t switched on yet.");
      return;
    }
    const file = await pick();
    if (file) setEditFile(file);
  }

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const { error: updateError } = await supabase
      .from("stores")
      .update({ brand_name: trimmed })
      .eq("id", store.id);
    if (updateError) {
      console.error("EditIdentitySheet: could not rename the store", updateError);
      setError("Couldn’t save the name. Check your connection and try again.");
      setSaving(false);
      return;
    }
    announceStoresChanged();
    onClose();
  }

  return (
    <PageSheet
      onClose={onClose}
      className="sheet-column sd-step-bg flex flex-col text-sd-ink animate-in fade-in slide-in-from-bottom-6 duration-[var(--duration-slow)] ease-[var(--ease-smooth-out)]"
    >
      {fileInput}
      {editFile && (
        <LogoEditor
          file={editFile}
          onCancel={() => setEditFile(null)}
          onDone={(framed) => {
            setEditFile(null);
            setLogoNote(null);
            onLogoFramed(framed);
          }}
        />
      )}

      <div className="sticky top-0 z-20 sd-step-header flex h-14 shrink-0 items-center justify-between px-4">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-ml-1 grid h-10 w-10 place-items-center rounded-full oak-motion-control active:bg-sd-soft"
        >
          <X size={20} className="text-sd-ink-muted" />
        </button>
        <span className="absolute left-1/2 -translate-x-1/2 text-[15px] font-semibold">
          Edit store
        </span>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!canSave}
          className="h-9 rounded-full bg-sd-ink px-4 text-[14px] font-semibold text-sd-bg oak-motion-control active:scale-95 disabled:opacity-35"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-8 px-4 pb-10 pt-8">
        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={() => void pickLogo()}
            aria-label={logoUrl ? "Change your store picture" : "Add a store picture"}
            className="relative rounded-full oak-motion-control active:scale-[0.97]"
          >
            {logoUrl ? (
              <img
                src={logoUrl}
                alt=""
                className="h-28 w-28 rounded-full bg-sd-soft object-cover ring-1 ring-sd-line"
              />
            ) : (
              <span className="grid h-28 w-28 place-items-center rounded-full bg-sd-soft ring-1 ring-sd-line">
                <StoreIcon size={38} className="text-sd-ink-muted" />
              </span>
            )}
            <span
              aria-hidden
              className="pointer-events-none absolute bottom-0.5 right-0.5 grid h-9 w-9 place-items-center rounded-full bg-sd-accent text-sd-on-accent ring-[3px] ring-sd-bg"
            >
              <Camera size={16} strokeWidth={2.25} />
            </span>
          </button>
          <button
            type="button"
            onClick={() => void pickLogo()}
            className="text-[14px] font-semibold text-sd-accent-ink oak-motion-control active:opacity-70"
          >
            {logoUrl ? "Change picture" : "Add a picture"}
          </button>
          {logoNote && (
            <p role="status" className="text-[13px] text-sd-ink-muted">
              {logoNote}
            </p>
          )}
        </div>

        <label className="flex flex-col gap-2">
          <span className="text-[13px] font-semibold text-sd-ink-muted">Store name</span>
          <input
            value={name}
            onChange={(e) => setName(withoutApostrophes(e.target.value).slice(0, NAME_MAX))}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
            }}
            autoComplete="organization"
            autoCapitalize="words"
            enterKeyHint="done"
            maxLength={NAME_MAX}
            className="h-14 w-full rounded-2xl border border-sd-line-strong bg-sd-elevated px-4 text-[16px] text-sd-ink outline-none placeholder:text-sd-ink-faint focus:border-sd-ink"
            placeholder="Your store’s name"
          />
          <span className="text-[12.5px] leading-relaxed text-sd-ink-muted">
            Shown on your website and to buyers. Your link stays @{store.store_username}.
          </span>
          {error && (
            <span role="alert" className="text-[13px] text-sd-danger-ink">
              {error}
            </span>
          )}
        </label>
      </div>
    </PageSheet>
  );
}
