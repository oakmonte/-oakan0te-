import { BLANK_IMAGE } from "@/lib/blank-image";
import { isNativeApp } from "@/lib/native/platform";
import { toast } from "sonner";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeft,
  MapPin,
  Music,
  Hash,
  AtSign,
  Link2,
  X,
  Check,
  Globe,
  Users,
  Lock,
  ImageIcon,
} from "lucide-react";
import { useAfterShotContext } from "@/lib/after-shot-context";
import { useLockedViewport } from "@/hooks/use-locked-viewport";
import { useSession } from "@/hooks/use-session";
import { useActiveStore } from "@/hooks/use-own-store";
import { inSetupPostGoal } from "@/lib/setup-post-goal";
import { startPostUpload } from "@/lib/post-upload";
import { discardVideoEditorSession } from "@/lib/video-editor-session";
import { discardStudioSession } from "@/lib/studio/session";
import { clearAutosave } from "@/lib/studio/autosave";
import { discardPhotoEditorSession } from "@/lib/photo-carousel";
import { blockedContentMessage, findBlockedContent } from "@/lib/content-policy";
import CameraPanel from "@/components/camera/CameraPanel";
import { LinkProductsSheet } from "@/components/feed/LinkProductsSheet";
import { useLockedBanner } from "@/components/LockedBanner";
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

export const Route = createFileRoute("/create/after-shot/publish")({
  // Overrides root's #000000 theme-color, the same way store.tsx does for the
  // dashboard. Root declares black because nearly every screen in the app is
  // black — the camera, the editors, the feed, drafts. This one is the sole
  // white screen in the create flow, and a white page under a theme-color of
  // black is what put black bands above and below it: Safari paints its own
  // chrome with that colour, so the page ended up framed in a colour it
  // doesn't use anywhere.
  head: () => ({
    meta: [{ title: "New post — Oakmonte" }, { name: "theme-color", content: "#ffffff" }],
  }),
  component: PublishPage,
});

type Visibility = "public" | "followers" | "only_me";

const VISIBILITY_OPTIONS: {
  id: Visibility;
  label: string;
  description: string;
  Icon: LucideIcon;
}[] = [
  { id: "public", label: "Everyone", description: "Anyone can view this post", Icon: Globe },
  {
    id: "followers",
    label: "Followers",
    description: "Only people who follow you can view this post",
    Icon: Users,
  },
  { id: "only_me", label: "Only me", description: "Only you can view this post", Icon: Lock },
];

type ProductOption = { id: string; title: string; price: number | null; image: string | null };

function PublishPage() {
  useLockedViewport();
  const navigate = useNavigate();
  // The composite after-shot made, when it made one; otherwise the source
  // itself. The source stays untouched underneath so Back reopens the edit.
  const { media: source, output, setMedia, setOutput } = useAfterShotContext();
  const media = output ?? source;
  const setPublished = output ? setOutput : setMedia;
  const { user, loading: sessionLoading } = useSession();
  // Signed out at the moment of posting: the installed iOS app starts with
  // its own, empty storage jar, and a session can lapse mid-edit. This used to
  // return silently — a whole edited video and a Post button that did nothing.
  const [signedOutOpen, setSignedOutOpen] = useState(false);
  const { store } = useActiveStore();

  const [caption, setCaption] = useState("");
  const [location, setLocation] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [taggedProducts, setTaggedProducts] = useState<ProductOption[]>([]);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const { banner: lockedBanner, showLocked } = useLockedBanner();
  const [coverOpen, setCoverOpen] = useState(false);
  // Only guards against a double-tap in the brief tick before navigate()
  // unmounts this page — the actual upload runs in the background via
  // post-upload.ts and isn't gated on this.
  const [submitting, setSubmitting] = useState(false);
  const captionRef = useRef<HTMLTextAreaElement>(null);

  // The caption is the likeliest place in the whole app for "DM me on IG", so
  // the same rule the text tool enforces applies here.
  //
  // `allowHandles` is the one difference, and it is a real exception rather
  // than a loophole: `@` is Oakmonte's OWN mention affordance on this screen —
  // there is a button right under the caption that types one. Blocking a bare
  // @name here would break a shipped feature in the name of a rule about other
  // platforms. "@shop" beside "ig" is still refused, because the platform word
  // is caught on its own.
  const blockedCaption = useMemo(
    () => findBlockedContent(caption, { allowHandles: true }),
    [caption],
  );

  const insertToken = (token: string) => {
    const el = captionRef.current;
    const start = el?.selectionStart ?? caption.length;
    const end = el?.selectionEnd ?? caption.length;
    const next = caption.slice(0, start) + token + caption.slice(end);
    setCaption(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  // Posting/saving used to await the whole upload before doing anything
  // else, so the seller was stuck on this screen — sometimes for a while, on
  // a big video — with nothing to do but watch a "Posting…" button. Now the
  // upload is fired in the background (post-upload.ts) and this navigates
  // away immediately; PostUploadToast (mounted globally in __root.tsx)
  // reports progress and errors wherever the seller ends up.
  const publish = useCallback(
    (status: "published" | "draft") => {
      if (submitting) return;
      if (!user) {
        if (!sessionLoading) setSignedOutOpen(true);
        return;
      }
      // Belt as well as braces. The button is already disabled, but this is
      // the last point before the caption becomes a row in the database, and
      // a disabled button is a UI state rather than a guarantee.
      if (blockedCaption.length > 0) return;
      setSubmitting(true);

      // Every carousel item, cover first. `files` is repeated and `mediaTypes`
      // is positional, so the two must be appended in lockstep.
      const items = [{ type: media.type, blob: media.blob }, ...(media.extra ?? [])];
      const fd = new FormData();
      for (const [i, item] of items.entries()) {
        fd.append("files", item.blob, `media-${i}.${item.type === "video" ? "mp4" : "jpg"}`);
      }
      fd.set("mediaTypes", JSON.stringify(items.map((i) => i.type)));
      if (media.origin) fd.set("createdWith", media.origin);
      // The post's sound. Usually it rides alongside the media rather than
      // inside it, and the feed plays it over muted media. The video editor is
      // the exception: it mixed the track into the MP4 during export, so it
      // sends no bytes at all and only the credit — a post with both would
      // play two things at once.
      if (media.audio) {
        if (media.audio.bakedIn) {
          fd.set("audioBakedIn", "1");
        } else if (media.audio.blob) {
          // The bytes branch is what a recorded voiceover would use. It
          // currently never runs, since nothing sets `blob` any more.
          fd.set("audio", media.audio.blob, "audio");
        } else {
          // A catalogue track travels as a URL and the server fetches it, so a
          // phone on mobile data never downloads several megabytes only to
          // upload them straight back.
          fd.set("audioSource", media.audio.url);
        }
        fd.set("audioName", media.audio.name);

        const credit = media.audio.credit;
        if (credit) {
          if (credit.attribution) fd.set("audioAttribution", credit.attribution);
          fd.set("audioLicence", credit.licence);
          fd.set("audioSourceUrl", credit.sourceUrl);
        }
      }
      if (media.poster) fd.set("thumbnail", media.poster.blob, "thumbnail.jpg");
      if (caption.trim()) fd.set("caption", caption.trim());
      if (location.trim()) fd.set("location", location.trim());
      fd.set("visibility", visibility);
      fd.set("status", status);
      if (taggedProducts.length > 0) {
        fd.set("productIds", JSON.stringify(taggedProducts.map((p) => p.id)));
      }

      startPostUpload(fd, status);

      // The post is on its way, so the video editor's parked timeline is
      // finished with. Left behind, the next "New video" would open onto this
      // edit instead of an empty one.
      discardVideoEditorSession();
      discardStudioSession();
      // The device copy of a New video edit goes once THAT edit is posted —
      // not when some other post goes out while it waits to be resumed.
      if (media.origin === "video-editor") void clearAutosave();
      if (media.origin !== "native-photo") discardPhotoEditorSession();

      // FormData already holds the Blobs themselves (not the object URLs),
      // so it's safe to release ours now instead of waiting for the
      // now-backgrounded upload to finish.
      URL.revokeObjectURL(media.url);
      if (media.poster) URL.revokeObjectURL(media.poster.url);
      // The untouched source under an after-shot composite has no one else to
      // free it once this screen navigates away.
      if (output) {
        URL.revokeObjectURL(source.url);
        if (source.poster && source.poster.url !== media.poster?.url) {
          URL.revokeObjectURL(source.poster.url);
        }
      }
      media.extra?.forEach((item) => URL.revokeObjectURL(item.url));
      // Safe here and only here. The photo editor's copy of this URL is freed
      // by the session discard just above, at the same moment; the after-shot
      // path has no session, so without this its track would leak. The back
      // button deliberately revokes nothing, which is what lets either editor
      // still play the sound you picked when you return to it.
      //
      // Guarded on `blob` because only a track we hold bytes for has a URL we
      // made. A catalogue track's URL belongs to the provider, and revoking
      // that is meaningless. Nothing sets `blob` today, so this never fires —
      // it stays correct for the voiceover path rather than being a no-op
      // someone has to re-derive later.
      if (media.audio?.blob) URL.revokeObjectURL(media.audio.url);

      // Not the storefront preview (a store mid-setup shows "isn't ready
      // yet" there). Setting up: back to the dashboard and its checklist.
      // Otherwise: the store's profile, where the new post shows up. The
      // upload carries on behind either (PostUploadToast).
      if (inSetupPostGoal() || !store?.store_username) {
        navigate({ to: "/store", replace: true });
      } else {
        navigate({
          to: "/store-profile/$storeUsername",
          params: { storeUsername: store.store_username },
          replace: true,
        });
      }
    },
    [
      store?.store_username,
      user,
      sessionLoading,
      submitting,
      media,
      output,
      source,
      caption,
      location,
      visibility,
      taggedProducts,
      navigate,
      blockedCaption,
    ],
  );

  // Posting with no product linked: a shopper watching it has nothing to buy,
  // which on a store's feed is almost always an oversight. Ask once; drafts
  // aren't asked (they're not live yet).
  const [noProductsOpen, setNoProductsOpen] = useState(false);
  const requestPost = () => {
    if (!user) publish("published");
    else if (taggedProducts.length === 0) setNoProductsOpen(true);
    else publish("published");
  };

  const activeVisibility = VISIBILITY_OPTIONS.find((v) => v.id === visibility)!;

  return (
    <div
      className="fixed inset-0 bg-white text-black overflow-y-auto"
      style={{ fontFamily: "'SF Pro', system-ui, sans-serif" }}
    >
      <div className="flex items-center justify-between px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-3">
        <button
          // Back to the editor the post actually came FROM. This used to be
          // hardcoded to the after-shot screen, which a video-editor post
          // never passes through — you'd tap back and land in a different
          // editor holding your finished video.
          onClick={() => {
            if (media.origin === "native-photo") {
              void navigate({ to: "/create", search: { tab: "create" } });
              return;
            }
            void navigate({
              to:
                media.origin === "video-editor"
                  ? "/create/studio"
                  : media.origin === "photo-editor"
                    ? "/create/photo-editor"
                    : "/create/after-shot",
            });
          }}
          aria-label={media.origin === "native-photo" ? "Back to Create" : "Back to editor"}
          className="oak-motion-control flex items-center justify-center w-9 h-9 -ml-1 active:scale-90"
        >
          <ArrowLeft size={20} />
        </button>
        <span className="text-[15px] font-semibold">New post</span>
        <span className="w-9" />
      </div>

      <div className="px-4 pb-40">
        {/* The post, with Edit cover on it. Caption, location and visibility
            are hidden for now (commented out below) -- restore when wanted. */}
        <div className="flex justify-center pt-2">
          <div className="w-48 h-64 shrink-0 rounded-2xl overflow-hidden bg-gray-100 relative">
            {media.type === "photo" ? (
              <img src={media.url} alt="" className="w-full h-full object-cover" />
            ) : media.poster ? (
              <img src={media.poster.url} alt="" className="w-full h-full object-cover" />
            ) : (
              <video
                src={media.url}
                muted
                playsInline
                disablePictureInPicture
                disableRemotePlayback
                className="w-full h-full object-cover"
              />
            )}
            {/* How many items are actually going. Without it a carousel looks
                identical to a single photo on the one screen where you commit
                to posting it. */}
            {media.extra && media.extra.length > 0 && (
              <span className="absolute right-1.5 top-1.5 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-white">
                1/{media.extra.length + 1}
              </span>
            )}
            {/* The cover is the frame the whole feed judges this post by, and
                until now it was whatever the export happened to leave — with
                no way to change it from the screen where you can see it. */}
            {media.type === "video" && (
              <button
                type="button"
                onClick={() => setCoverOpen(true)}
                className="oak-motion-control absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-black/55 py-2.5 text-[13px] font-semibold text-white active:scale-95"
              >
                <ImageIcon size={14} /> Edit cover
              </button>
            )}
          </div>

          {/* Caption: hidden for now.
          <div className="flex-1 flex flex-col min-w-0">
            <textarea
              ref={captionRef}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Write a caption that gets people talking…"
              rows={4}
              maxLength={2200}
              className="flex-1 bg-transparent text-[15px] placeholder:text-gray-400 focus:outline-none resize-none"
            />
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => insertToken("#")}
                aria-label="Add hashtag"
                className="oak-motion-control flex items-center justify-center w-8 h-8 rounded-full bg-gray-100 active:scale-90"
              >
                <Hash size={15} />
              </button>
              {/ * Mentions aren't live yet: padlocked, and a tap says so. * /}
              <button
                type="button"
                onClick={() => showLocked("Tagging people is unavailable for now")}
                aria-label="Mention someone (unavailable)"
                className="oak-motion-control relative flex items-center justify-center w-8 h-8 rounded-full bg-gray-100 text-gray-400 active:scale-90"
              >
                <AtSign size={15} />
                <span className="absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded-full bg-black text-white">
                  <Lock size={9} strokeWidth={3} />
                </span>
              </button>
              <span className="text-[11px] text-gray-400">{caption.length}/2200</span>
            </div>
          </div> */}
        </div>

        {blockedCaption.length > 0 && (
          <p className="oak-motion-fade mt-3 rounded-xl bg-amber-50 px-3.5 py-2.5 text-[12px] leading-snug text-amber-900">
            {blockedContentMessage(blockedCaption)}
          </p>
        )}

        {/* Location: hidden for now.
        {/ * Location * /}
        <div className="oak-motion-fade flex items-center gap-2.5 mt-5 rounded-xl border border-gray-200 px-3.5 py-3">
          <MapPin size={17} className="text-gray-400 shrink-0" />
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Add location"
            className="flex-1 bg-transparent text-[14px] placeholder:text-gray-400 focus:outline-none min-w-0"
          />
          {location && (
            <button onClick={() => setLocation("")} aria-label="Clear location">
              <X size={15} className="text-gray-400" />
            </button>
          )}
        </div> */}

        {/* The sound, when there is one. Read-only here — it is chosen and
            auditioned in the photo editor, and this screen's job is to show
            what is about to go out, not to become a second place to set it. */}
        {media.audio && (
          <div className="oak-motion-fade flex items-center gap-2.5 mt-3 rounded-xl border border-gray-200 px-3.5 py-3">
            <Music size={17} className="text-gray-400 shrink-0" />
            <span className="flex-1 truncate text-[14px]">{media.audio.name}</span>
            <span className="text-[11px] text-gray-400">Sound</span>
          </div>
        )}

        {/* What the licence obliges, shown before the post goes out rather
            than only after. A seller who can see the credit that will appear
            under their post is a seller who can change their mind about the
            track while changing it is still free. */}
        {media.audio?.credit?.attribution && (
          <p className="mt-1.5 px-1 text-[11px] leading-snug text-gray-400">
            Credited as “{media.audio.credit.attribution}”
          </p>
        )}

        {/* Linked products. "Link", not "tag": these are what a viewer finds
            in Listed items when they swipe on the post, which is a connection
            to something buyable rather than a label on a picture. */}
        {/* Desktop: a compact row, not a bar across the whole page. */}
        <div className="mt-5 md:mx-auto md:max-w-md">
          <button
            type="button"
            onClick={() => setTagPickerOpen(true)}
            className="oak-motion-control flex h-16 items-center gap-3 w-full rounded-2xl border-[1.5px] border-gray-900 px-4 text-left active:scale-[0.99]"
          >
            <Link2 size={20} className="text-gray-400 shrink-0" />
            <span className="flex-1 text-[14px]">
              {taggedProducts.length > 0
                ? `${taggedProducts.length} product${taggedProducts.length > 1 ? "s" : ""} linked`
                : "Link products"}
            </span>
            <span className="text-[12px] text-gray-400">Edit</span>
          </button>
          <p className="pl-1 pt-1.5 text-[13px] text-gray-700">
            So your customers can buy at a swipe.
          </p>

          {taggedProducts.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pt-2.5" style={{ scrollbarWidth: "none" }}>
              {taggedProducts.map((p) => (
                <div
                  key={p.id}
                  className="oak-motion-pop shrink-0 flex items-center gap-2 rounded-full bg-gray-100 pl-1 pr-2.5 py-1"
                >
                  <img
                    src={p.image ?? BLANK_IMAGE}
                    alt=""
                    className="w-6 h-6 rounded-full object-cover"
                  />
                  <span className="text-[12px] max-w-[110px] truncate">{p.title}</span>
                  <button
                    onClick={() => setTaggedProducts((prev) => prev.filter((x) => x.id !== p.id))}
                    aria-label={`Remove ${p.title} tag`}
                  >
                    <X size={12} className="text-gray-400" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Visibility: hidden for now (posts stay at the default).
        {/ * Visibility * /}
        <button
          type="button"
          onClick={() => setVisibilityOpen(true)}
          className="oak-motion-control flex items-center gap-2.5 w-full rounded-xl border border-gray-200 px-3.5 py-3 mt-3 text-left active:scale-[0.99]"
        >
          <activeVisibility.Icon size={17} className="text-gray-400 shrink-0" />
          <span className="flex-1 text-[14px]">{activeVisibility.description}</span>
          <span className="text-[12px] text-gray-400">Change</span>
        </button> */}
      </div>

      {/* Footer. On a tablet or laptop the buttons line up with the form's
          own max-w-md column above them, instead of stretching edge to edge;
          the white fade still runs the full width behind them. */}
      <div
        className="fixed left-0 right-0 bottom-0 flex gap-3 px-4 pt-3 md:px-[max(1rem,calc((100%_-_28rem)/2))]"
        style={{
          paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)",
          background: "linear-gradient(to top, #fff 60%, rgba(255,255,255,0))",
        }}
      >
        <button
          type="button"
          onClick={() => publish("draft")}
          disabled={submitting || blockedCaption.length > 0}
          className="oak-motion-control flex-1 rounded-full border border-gray-300 py-3.5 text-[14px] font-semibold disabled:opacity-50 active:scale-[0.98]"
        >
          Save to Drafts
        </button>
        <button
          type="button"
          onClick={requestPost}
          disabled={submitting || blockedCaption.length > 0}
          className="oak-motion-control flex-[1.3] rounded-full py-3.5 text-[14px] font-bold disabled:opacity-50 active:scale-[0.98]"
          style={{ background: "#000", color: "#fff" }}
        >
          Post
        </button>
      </div>

      <VisibilityPanel
        open={visibilityOpen}
        selected={visibility}
        onClose={() => setVisibilityOpen(false)}
        onSelect={(v) => {
          setVisibility(v);
          setVisibilityOpen(false);
        }}
      />

      {coverOpen && media.type === "video" && (
        <CoverPickerSheet
          url={media.url}
          onClose={() => setCoverOpen(false)}
          onPick={(poster) => {
            setPublished({ ...media, poster });
            setCoverOpen(false);
          }}
        />
      )}

      {/* The same Link products sheet a published post uses (search, status
          and collection filters), with postId null: nothing is written until
          the post itself is, and the picks ride along as productIds. */}
      <LinkProductsSheet
        open={tagPickerOpen}
        onClose={() => setTagPickerOpen(false)}
        postId={null}
        linked={taggedProducts}
        onChange={setTaggedProducts}
      />
      {lockedBanner}

      <AlertDialog open={noProductsOpen} onOpenChange={setNoProductsOpen}>
        <AlertDialogContent className="max-w-[92vw] rounded-2xl sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>No product linked</AlertDialogTitle>
            <AlertDialogDescription>
              Shoppers watching this post won't have anything to buy from it. Link the pieces it
              shows?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col gap-2 sm:flex-col">
            <AlertDialogAction
              onClick={() => setTagPickerOpen(true)}
              className="h-12 rounded-full bg-black text-[15px] font-semibold text-white hover:bg-black"
            >
              Link products
            </AlertDialogAction>
            <AlertDialogCancel
              onClick={() => publish("published")}
              className="m-0 h-11 rounded-full border border-gray-400 bg-white text-gray-900 hover:bg-white"
            >
              Post anyway
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Signing in leaves this screen, and the edit lives only in memory
          (capture-handoff.ts), so offer to keep a copy first. */}
      <AlertDialog open={signedOutOpen} onOpenChange={setSignedOutOpen}>
        <AlertDialogContent className="max-w-[92vw] rounded-2xl sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>Sign in to post</AlertDialogTitle>
            <AlertDialogDescription>
              You're signed out. Signing in leaves this screen, so save your{" "}
              {media.type === "video" ? "video" : "photo"} to your phone first, then post it from
              your gallery.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col gap-2 sm:flex-col">
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void saveToDevice(media.blob, media.type);
              }}
              className="h-12 rounded-full bg-black text-[15px] font-semibold text-white hover:bg-black"
            >
              Save to phone
            </AlertDialogAction>
            <AlertDialogCancel
              onClick={() => navigate({ to: "/sign-in" })}
              className="m-0 h-11 rounded-full border border-gray-400 bg-white text-gray-900 hover:bg-white"
            >
              Sign in
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** The share sheet where there is one (iOS has no download folder a seller
 *  would find; "Save Video" lives in the share sheet), a plain download
 *  otherwise. */
async function saveToDevice(blob: Blob, type: "photo" | "video") {
  const ext = type === "video" ? "mp4" : blob.type === "image/png" ? "png" : "jpg";
  const file = new File([blob], `oakmonte-post.${ext}`, {
    type: blob.type || (type === "video" ? "video/mp4" : "image/jpeg"),
  });
  // The Android/iOS app: straight into the gallery (src/lib/native/save-file.ts).
  if (isNativeApp()) {
    try {
      const { saveFileToPhone } = await import("@/lib/native/save-file");
      if ((await saveFileToPhone(file)) === "saved") toast("Saved to your gallery");
    } catch (err) {
      console.error("Save to phone failed", err);
      toast.error("Couldn't save to your phone. Try again.");
    }
    return;
  }
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Pick which frame of the video represents the post.
 *
 *  A plain <video> seek rather than a decode through mediabunny: the source is
 *  a local blob the browser can already scrub, and one frame does not justify
 *  spinning up the full demuxer. Capturing is a canvas read, which is safe
 *  here for the same reason — the blob is same-origin, so the canvas never
 *  gets tainted. Or the seller uploads an image of their own instead. */
function CoverPickerSheet({
  url,
  onPick,
  onClose,
}: {
  url: string;
  onPick: (poster: { blob: Blob; url: string }) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [at, setAt] = useState(0);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // An uploaded cover, redrawn as a JPEG no longer than 1440px on its long
  // side: a phone photo can be 10MB+, far more than a feed thumbnail needs.
  const pickImage = useCallback(
    async (file: File) => {
      if (saving) return;
      setSaving(true);
      try {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        const blob = await new Promise<Blob | null>((done) =>
          canvas.toBlob(done, "image/jpeg", 0.9),
        );
        if (blob) onPick({ blob, url: URL.createObjectURL(blob) });
      } catch {
        // Not an image the browser can read: stay on the frame picker.
      } finally {
        setSaving(false);
      }
    },
    [onPick, saving],
  );

  const capture = useCallback(() => {
    const video = videoRef.current;
    if (!video || saving) return;
    setSaving(true);
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return setSaving(false);
    ctx.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        setSaving(false);
        if (blob) onPick({ blob, url: URL.createObjectURL(blob) });
      },
      "image/jpeg",
      0.92,
    );
  }, [onPick, saving]);

  return (
    <div className="fixed inset-0 z-50 flex min-h-dvh flex-col bg-black text-white">
      <div className="flex h-14 items-center justify-between px-4 pt-[env(safe-area-inset-top)]">
        <button onClick={onClose} type="button" className="-ml-1 text-sm text-white/70">
          Cancel
        </button>
        <span className="text-[15px] font-semibold">Choose cover</span>
        <button
          onClick={capture}
          type="button"
          disabled={saving}
          className="text-sm font-semibold disabled:opacity-40"
        >
          Done
        </button>
      </div>

      <div className="flex flex-1 items-center justify-center px-6">
        <video
          ref={videoRef}
          src={url}
          muted
          playsInline
          disablePictureInPicture
          disableRemotePlayback
          preload="auto"
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          className="max-h-full w-full rounded-xl object-contain"
        />
      </div>

      <div className="flex items-center gap-3 px-6 py-4">
        <span className="text-[12px] tabular-nums text-white/60">{at.toFixed(1)}s</span>
        <input
          type="range"
          min={0}
          max={Math.max(duration, 0.1)}
          step={0.05}
          value={at}
          onChange={(e) => {
            const next = Number(e.target.value);
            setAt(next);
            if (videoRef.current) videoRef.current.currentTime = next;
          }}
          aria-label="Cover frame"
          className="oak-adjust-range flex-1"
        />
      </div>
      <div
        className="flex justify-center px-6"
        style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 20px)" }}
      >
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={saving}
          className="oak-motion-control flex items-center gap-2 rounded-full bg-white/15 px-5 py-2.5 text-[14px] font-semibold active:scale-95 disabled:opacity-40"
        >
          <ImageIcon size={16} /> Upload an image
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void pickImage(file);
          }}
        />
      </div>
    </div>
  );
}

function VisibilityPanel({
  open,
  selected,
  onClose,
  onSelect,
}: {
  open: boolean;
  selected: Visibility;
  onClose: () => void;
  onSelect: (v: Visibility) => void;
}) {
  return (
    <CameraPanel open={open} onClose={onClose} title="Who can view this post" height={340} light>
      <div className="flex flex-col gap-1.5 pb-4">
        {VISIBILITY_OPTIONS.map(({ id, label, description, Icon }) => {
          const active = id === selected;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelect(id)}
              className="oak-motion-control flex items-center gap-3 rounded-xl px-3 py-3 text-left text-black active:scale-[0.99]"
              style={{ background: active ? "#f3f4f6" : "transparent" }}
            >
              <Icon size={19} className="shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-[14px] font-semibold">{label}</p>
                <p className="text-[12px] text-gray-500 truncate">{description}</p>
              </div>
              {active && <Check size={18} />}
            </button>
          );
        })}
      </div>
    </CameraPanel>
  );
}
