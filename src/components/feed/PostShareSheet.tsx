import { useEffect, useRef, useState, type ReactNode } from "react";
import { OFFLINE_VIDEOS_ENABLED } from "@/lib/features";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion, type PanInfo } from "framer-motion";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Download,
  ImageIcon,
  Link2,
  Loader2,
  PackagePlus,
  Pencil,
  Share,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { useOverlayHistory } from "@/hooks/use-overlay-history";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { ReportContentButton } from "@/components/ReportContentButton";
import {
  cancelOfflineSave,
  dismissOfflineSaveError,
  downloadFraction,
  formatBytes,
  startOfflineSave,
  useOfflineSave,
  type OfflinePostInput,
} from "@/lib/offline-videos";

/** The link a post is shared by.
 *
 *  There is no per-post route in the app yet (posts only exist inside the
 *  feed and the profile grid's viewer), so the link opens the AUTHOR'S
 *  PROFILE, where the post sits in their grid. The sheet says so under the
 *  row rather than letting someone believe they sent the post itself. Swap
 *  this for the post's own URL once one exists. */
function shareUrlFor(username: string | null): string | null {
  if (!username || typeof window === "undefined") return null;
  return new URL(`/profile/${encodeURIComponent(username)}`, window.location.origin).href;
}

/** The legacy copy path, for browsers without the async clipboard API (older
 *  iOS webviews, non-secure previews). Must run inside the tap's own call
 *  stack -- iOS refuses execCommand("copy") from anything async. */
function copyWithSelection(text: string): boolean {
  const el = document.createElement("textarea");
  el.value = text;
  el.setAttribute("readonly", "");
  // Off-screen but still selectable; display:none can't be selected at all.
  el.style.position = "fixed";
  el.style.top = "-1000px";
  el.style.opacity = "0";
  document.body.appendChild(el);
  el.select();
  el.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  el.remove();
  return ok;
}

type CopyState = "idle" | "copied" | "manual";

/** The owner's own actions on their post, shown under the share rows when the
 *  sheet is opened from the post's "..." button. */
export type PostManageActions = {
  caption: string | null;
  saveCaption: (caption: string) => Promise<void>;
  editCover?: () => void;
  linkProducts: () => void;
  deletePost: () => Promise<void>;
};

/** The share plane's sheet: copy a link to the post, save it for offline
 *  viewing, and -- where the phone has one -- hand it to the system share
 *  sheet.
 *
 *  Portalled to <body> for the same reason CommentSheet is: it renders from
 *  inside the feed's transformed swipe-to-dismiss shell, and a transformed
 *  ancestor becomes the containing block for `position: fixed`.
 *
 *  Written in the chat-* tokens, so on /home and on profiles it follows the
 *  phone's light/dark setting like the rest of the social surface. */
export function PostShareSheet({
  open,
  onClose,
  post,
  ownerId,
  manage,
}: {
  open: boolean;
  onClose: () => void;
  post: OfflinePostInput;
  /** The post's author, to find the store name the saved video is marked with. */
  ownerId?: string;
  /** Sharing links is held back until launch (SHARING_LOCKED on storefronts):
   *  the link rows say so, Save for offline still works. */
  linksLocked?: boolean;
  /** The post is the viewer's own: add Edit caption, Link products, Delete. */
  manage?: PostManageActions;
}) {
  useOverlayHistory(open, onClose);
  useBodyScrollLock(open);
  const navigate = useNavigate();
  const save = useOfflineSave(post.postId);
  const [copy, setCopy] = useState<CopyState>("idle");
  const copyTimer = useRef<number | null>(null);
  const url = shareUrlFor(post.author.username);
  const canNativeShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  // The owner's step inside the sheet: the menu, the caption editor, or the
  // delete confirmation.
  const [step, setStep] = useState<"menu" | "caption" | "delete">("menu");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [manageError, setManageError] = useState<string | null>(null);

  // Each opening starts clean: "Link copied" from last time is stale news.
  useEffect(() => {
    if (open) return;
    setStep("menu");
    setManageError(null);
    setBusy(false);
    setCopy("idle");
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, [open]);
  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  function handleCopy() {
    if (!url) return;
    const done = () => {
      setCopy("copied");
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopy("idle"), 2200);
    };
    // The selection fallback runs first when there is no async clipboard,
    // while we are still inside the tap.
    if (!navigator.clipboard?.writeText) {
      if (copyWithSelection(url)) done();
      else setCopy("manual");
      return;
    }
    navigator.clipboard.writeText(url).then(done, () => {
      // Permission refused, or a webview that exposes the API but blocks it.
      // Show the link itself so it can still be copied by hand.
      setCopy("manual");
    });
  }

  async function handleNativeShare() {
    if (!url) return;
    try {
      await navigator.share({
        title: post.author.displayName ?? "Oakmonte",
        text: post.caption ?? undefined,
        url,
      });
      onClose();
    } catch {
      // Dismissing the system sheet rejects with AbortError; nothing to say.
    }
  }

  const copyRow =
    copy === "copied" ? (
      <Row icon={Check} label="Link copied" sub={profileNote(post.author.username)} />
    ) : (
      <Row
        icon={Link2}
        label="Copy link"
        sub={url ? profileNote(post.author.username) : "This account has no public link yet"}
        disabled={!url}
        onPress={handleCopy}
      />
    );

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="share-scrim"
          className="fixed inset-0 z-[90] flex items-end justify-center bg-chat-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          role="presentation"
        >
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-label="Share post"
            className="relative w-full max-w-[560px] overflow-hidden rounded-t-[24px] bg-chat-bg text-chat-text shadow-2xl"
            style={{
              paddingBottom: "calc(var(--oak-nav-clearance, env(safe-area-inset-bottom)) + 16px)",
            }}
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 420, damping: 40 }}
            onClick={(e) => e.stopPropagation()}
          >
            <DragHandle onDismiss={onClose} />
            <header className="relative flex items-center justify-center px-4 pb-3">
              <h2 className="text-[16px] font-semibold">
                {!manage
                  ? "Share"
                  : step === "caption"
                    ? "Edit caption"
                    : step === "delete"
                      ? "Delete post"
                      : "Options"}
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="absolute right-3 flex h-10 w-10 items-center justify-center rounded-full text-chat-text active:scale-95"
              >
                <X size={20} />
              </button>
            </header>

            {manage && step === "caption" && (
              <div className="mx-4">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  maxLength={2200}
                  rows={4}
                  autoFocus
                  placeholder="Write a caption"
                  // 16px: anything smaller makes iOS zoom the page on focus.
                  className="w-full resize-none rounded-[18px] bg-chat-elevated px-4 py-3 text-[16px] leading-snug text-chat-text outline-none placeholder:text-chat-muted"
                />
                {manageError && <p className="mt-2 text-[13px] text-red-500">{manageError}</p>}
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setStep("menu")}
                    className="h-12 flex-1 rounded-full bg-chat-elevated text-[15px] font-semibold active:scale-[0.98]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setManageError(null);
                      try {
                        await manage.saveCaption(draft.trim());
                        onClose();
                      } catch (e) {
                        setManageError((e as Error).message || "Couldn't save the caption");
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="flex h-12 flex-1 items-center justify-center rounded-full bg-[#2151f5] text-[15px] font-semibold text-white active:scale-[0.98] disabled:opacity-60"
                  >
                    {busy ? <Loader2 size={18} className="animate-spin" /> : "Save"}
                  </button>
                </div>
              </div>
            )}

            {manage && step === "delete" && (
              <div className="mx-4">
                <p className="px-1 text-[15px] leading-snug text-chat-muted">
                  This post will be gone from your store and every feed. Products linked to it stay
                  listed. This can&apos;t be undone.
                </p>
                {manageError && <p className="mt-2 text-[13px] text-red-500">{manageError}</p>}
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setStep("menu")}
                    className="h-12 flex-1 rounded-full bg-chat-elevated text-[15px] font-semibold active:scale-[0.98]"
                  >
                    Keep it
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setManageError(null);
                      try {
                        await manage.deletePost();
                        onClose();
                      } catch (e) {
                        setManageError((e as Error).message || "Couldn't delete the post");
                        setBusy(false);
                      }
                    }}
                    className="flex h-12 flex-1 items-center justify-center rounded-full bg-red-600 text-[15px] font-semibold text-white active:scale-[0.98] disabled:opacity-60"
                  >
                    {busy ? <Loader2 size={18} className="animate-spin" /> : "Delete"}
                  </button>
                </div>
              </div>
            )}

            {(!manage || step === "menu") && (
              <div className="mx-4 overflow-hidden rounded-[18px] bg-chat-elevated">
                {copyRow}
                {copy === "manual" && url && (
                  <div className="border-t border-chat-border px-4 py-3">
                    <p className="mb-2 text-[12px] text-chat-muted">
                      Copying isn&apos;t allowed here. Press and hold the link to copy it.
                    </p>
                    <input
                      readOnly
                      value={url}
                      onFocus={(e) => e.currentTarget.select()}
                      // 16px: anything smaller makes iOS zoom the page on focus.
                      className="h-10 w-full rounded-[10px] bg-chat-soft px-3 text-[16px] text-chat-text outline-none"
                    />
                  </div>
                )}
                {post.media[0]?.type === "video" && (
                  <div className="border-t border-chat-border">
                    <SaveVideoRow
                      videoUrl={post.media[0].url}
                      ownerId={ownerId}
                      fallbackName={post.author.displayName ?? post.author.username ?? "Oakmonte"}
                    />
                  </div>
                )}
                {OFFLINE_VIDEOS_ENABLED && (
                  <div className="border-t border-chat-border">
                    <OfflineRow
                      save={save}
                      onSave={() => {
                        dismissOfflineSaveError(post.postId);
                        startOfflineSave(post);
                      }}
                      onCancel={() => cancelOfflineSave(post.postId)}
                      onView={() => {
                        onClose();
                        void navigate({ to: "/offline-videos" });
                      }}
                    />
                  </div>
                )}
                {!manage && (
                  <ReportContentButton
                    kind="post"
                    targetId={post.postId}
                    className="flex min-h-14 w-full items-center gap-3.5 border-t border-chat-border px-4 py-2.5 text-left text-[16px]"
                  />
                )}
                {canNativeShare && url && (
                  <div className="border-t border-chat-border">
                    <Row
                      icon={Share}
                      label="More options"
                      sub="Send with another app"
                      onPress={handleNativeShare}
                    />
                  </div>
                )}
              </div>
            )}

            {manage && step === "menu" && (
              <div className="mx-4 mt-3 overflow-hidden rounded-[18px] bg-chat-elevated">
                <Row
                  icon={Pencil}
                  label="Edit caption"
                  sub={manage.caption ? undefined : "This post has no caption yet"}
                  onPress={() => {
                    setDraft(manage.caption ?? "");
                    setManageError(null);
                    setStep("caption");
                  }}
                />
                {manage.editCover && (
                  <div className="border-t border-chat-border">
                    <Row
                      icon={ImageIcon}
                      label="Edit cover"
                      onPress={() => {
                        onClose();
                        manage.editCover?.();
                      }}
                    />
                  </div>
                )}
                <div className="border-t border-chat-border">
                  <Row
                    icon={PackagePlus}
                    label="Link products"
                    sub="Choose the pieces shown on this post"
                    onPress={() => {
                      onClose();
                      manage.linkProducts();
                    }}
                  />
                </div>
                <div className="border-t border-chat-border">
                  <Row
                    icon={Trash2}
                    iconClassName="text-red-500"
                    label="Delete post"
                    onPress={() => {
                      setManageError(null);
                      setStep("delete");
                    }}
                  />
                </div>
              </div>
            )}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

type SaveVideoState =
  | { status: "idle" }
  | { status: "preparing"; fraction: number }
  | { status: "ready"; blob: Blob; name: string }
  | { status: "saved" }
  | { status: "error"; message: string };

/** "Save video": the post's video with the Oakmonte mark and the store's name
 *  burned in (lib/watermark-video.ts), then the phone's own save flow. Two
 *  taps on purpose: encoding takes seconds, and the share sheet that saves to
 *  Photos only opens from a fresh tap, so "Save to Photos" is its own button. */
function SaveVideoRow({
  videoUrl,
  ownerId,
  fallbackName,
}: {
  videoUrl: string;
  ownerId?: string;
  fallbackName: string;
}) {
  const [state, setState] = useState<SaveVideoState>({ status: "idle" });

  async function prepare() {
    setState({ status: "preparing", fraction: 0 });
    try {
      let name = fallbackName;
      if (ownerId) {
        const { data } = await supabase
          .from("stores")
          .select("brand_name, store_username")
          .eq("owner_id", ownerId)
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();
        name = data?.brand_name || data?.store_username || name;
      }
      const { watermarkVideo } = await import("@/lib/watermark-video");
      const blob = await watermarkVideo(videoUrl, name, (fraction) =>
        setState({ status: "preparing", fraction }),
      );
      setState({ status: "ready", blob, name });
    } catch (err) {
      console.error("Save video failed", err);
      setState({ status: "error", message: "Couldn't prepare this video. Try again." });
    }
  }

  async function save(blob: Blob, name: string) {
    try {
      const { saveVideoFile } = await import("@/lib/watermark-video");
      const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
      await saveVideoFile(blob, `oakmonte-${slug || "video"}.mp4`);
      setState({ status: "saved" });
    } catch {
      // Dismissing the system share sheet rejects; keep the file ready.
    }
  }

  switch (state.status) {
    case "preparing":
      return (
        <Row
          icon={Loader2}
          iconClassName="animate-spin"
          label={`Preparing video… ${Math.round(state.fraction * 100)}%`}
          sub="Saving to gallery"
        />
      );
    case "ready":
      return (
        <Row
          icon={Download}
          label="Save to Photos"
          sub="Your video is ready"
          onPress={() => void save(state.blob, state.name)}
        />
      );
    case "saved":
      return <Row icon={Check} label="Video saved" sub="Check your gallery or downloads" />;
    case "error":
      return <Row icon={Download} label="Save video" sub={state.message} onPress={prepare} />;
    default:
      return (
        <Row
          icon={Download}
          label="Save video"
          sub="To your gallery"
          onPress={() => void prepare()}
        />
      );
  }
}

function profileNote(username: string | null): string {
  return username ? `Opens @${username}'s profile, where this post is` : "";
}

function OfflineRow({
  save,
  onSave,
  onCancel,
  onView,
}: {
  save: ReturnType<typeof useOfflineSave>;
  onSave: () => void;
  onCancel: () => void;
  onView: () => void;
}) {
  switch (save.status) {
    case "unsupported":
      return (
        <Row
          icon={Download}
          label="Save for offline"
          sub="This browser can't keep posts for offline viewing"
          disabled
        />
      );
    case "saving": {
      const fraction = downloadFraction(save.progress);
      const amount =
        fraction !== null
          ? `${Math.round(fraction * 100)}%`
          : save.progress.loaded > 0
            ? formatBytes(save.progress.loaded)
            : "";
      return (
        <Row
          icon={Loader2}
          iconClassName="animate-spin"
          label={amount ? `Saving… ${amount}` : "Saving…"}
          sub={
            <span
              className="mt-1.5 block h-1 w-full overflow-hidden rounded-full bg-chat-soft"
              role="progressbar"
              aria-label="Saving for offline"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={fraction !== null ? Math.round(fraction * 100) : undefined}
            >
              {/* No total from the server: an honest indeterminate sliver
                  that pulses, rather than a bar that pretends to know. */}
              <span
                className={`block h-full rounded-full bg-chat-text transition-[width] duration-150 ${
                  fraction === null ? "w-1/4 animate-pulse" : ""
                }`}
                style={fraction !== null ? { width: `${Math.max(3, fraction * 100)}%` } : undefined}
              />
            </span>
          }
          trailing={
            <button
              type="button"
              onClick={onCancel}
              aria-label="Cancel saving"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-chat-text/[0.07] text-chat-text active:scale-95"
            >
              <X size={18} />
            </button>
          }
        />
      );
    }
    case "saved":
      return (
        <Row
          icon={CheckCircle2}
          label="Saved offline"
          sub={`${formatBytes(save.entry.bytes)} · plays without a connection`}
          trailing={
            <button
              type="button"
              onClick={onView}
              className="h-10 rounded-full bg-chat-text px-4 text-[14px] font-semibold text-chat-inverse active:scale-95"
            >
              View
            </button>
          }
        />
      );
    case "error":
      return (
        <Row
          icon={AlertCircle}
          iconClassName="text-chat-danger"
          label="Couldn't save"
          sub={<span className="text-chat-danger">{save.error.message}</span>}
          trailing={
            save.error.code === "unsupported" ? undefined : (
              <button
                type="button"
                onClick={onSave}
                className="h-10 rounded-full bg-chat-text px-4 text-[14px] font-semibold text-chat-inverse active:scale-95"
              >
                Retry
              </button>
            )
          }
        />
      );
    default:
      return (
        <Row
          icon={Download}
          label="Save for offline"
          sub="Watch it later without a connection"
          onPress={onSave}
        />
      );
  }
}

/** One line of the action group. A button when it does something on its
 *  own; a plain row when its action is the trailing control (Cancel, View),
 *  so the two never nest one button inside another. */
function Row({
  icon: Icon,
  iconClassName = "",
  label,
  sub,
  onPress,
  disabled,
  trailing,
}: {
  icon: LucideIcon;
  iconClassName?: string;
  label: string;
  sub?: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  trailing?: ReactNode;
}) {
  const body = (
    <>
      <Icon size={21} strokeWidth={1.9} className={`shrink-0 ${iconClassName}`} />
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] leading-tight">{label}</span>
        {sub && (
          <span className="mt-0.5 block text-[12.5px] leading-snug text-chat-muted">{sub}</span>
        )}
      </span>
      {trailing}
    </>
  );
  const rowClass = "flex min-h-[56px] w-full items-center gap-3.5 px-4 py-2.5 text-left";
  if (onPress && !trailing) {
    return (
      <button
        type="button"
        onClick={onPress}
        disabled={disabled}
        className={`${rowClass} active:bg-chat-text/[0.08] disabled:opacity-45`}
      >
        {body}
      </button>
    );
  }
  return (
    <div className={`${rowClass} ${disabled ? "opacity-45" : ""}`} aria-disabled={disabled}>
      {body}
    </div>
  );
}

/** The grab bar: drag it down past a threshold (or flick) to dismiss. Same
 *  feel as the chat sheets (messages/Sheet.tsx). */
function DragHandle({ onDismiss }: { onDismiss: () => void }) {
  return (
    <motion.div
      className="flex h-6 shrink-0 cursor-grab touch-none items-center justify-center"
      drag="y"
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0, bottom: 0.9 }}
      dragSnapToOrigin
      onDragEnd={(_: unknown, info: PanInfo) => {
        if (info.offset.y > 70 || info.velocity.y > 500) onDismiss();
      }}
    >
      <span className="h-[5px] w-10 rounded-full bg-chat-text/25" />
    </motion.div>
  );
}
