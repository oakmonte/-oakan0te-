import type { ReactNode } from "react";
import { Check, Film, ImagePlus, Loader2, RefreshCw, SquareArrowUp } from "lucide-react";
import { StudioSheet } from "../controls";
import type { CoverFocus } from "@/lib/studio/cover-photo";

// The still buyers see before the video plays. Two kinds, side by side so the
// seller can see both and which one is in use: a frame of the video (graded
// and captioned like the video, picked on the preview above) or a photo of
// their own (used as it is — see cover-photo.ts). Switching between them is a
// tap on the other card; neither is thrown away until it's replaced.

export type CoverKind = "frame" | "photo";

export function CoverPanel({
  aspect,
  using,
  frameUrl,
  frameIsHere,
  photoUrl,
  photoFocus,
  busy,
  onUseFrame,
  onSelectFrame,
  onChoosePhoto,
  onSelectPhoto,
  onDone,
}: {
  /** The video's frame shape, so both cards show the cover as it will be. */
  aspect: number;
  using: CoverKind;
  /** The frame picked so far, or null for the default (start of the video). */
  frameUrl: string | null;
  /** The preview is showing the picked frame right now. */
  frameIsHere: boolean;
  photoUrl: string | null;
  photoFocus: CoverFocus;
  busy: CoverKind | null;
  /** Make the frame on the preview the cover. */
  onUseFrame: () => void;
  onSelectFrame: () => void;
  onChoosePhoto: () => void;
  onSelectPhoto: () => void;
  onDone: () => void;
}) {
  const photoPosition = `${photoFocus.x * 100}% ${photoFocus.y * 100}%`;

  return (
    <StudioSheet title="Cover" onDone={onDone}>
      <div className="grid grid-cols-2 gap-3 pb-3" role="radiogroup" aria-label="Cover">
        <CoverCard
          label="Video frame"
          selected={using === "frame"}
          onClick={onSelectFrame}
          aspect={aspect}
          imageUrl={frameUrl}
          busy={busy === "frame"}
          empty={
            <>
              <Film size={24} />
              <span className="text-[13px] font-medium">Start of video</span>
            </>
          }
        />
        <CoverCard
          label="Your photo"
          selected={using === "photo"}
          onClick={photoUrl ? onSelectPhoto : onChoosePhoto}
          aspect={aspect}
          imageUrl={photoUrl}
          objectPosition={photoPosition}
          busy={busy === "photo"}
          empty={
            <>
              <ImagePlus size={24} />
              <span className="text-[13px] font-medium">Choose photo</span>
            </>
          }
        />
      </div>

      {/* One action, and it's always the one that fits the card in use: take
          the frame on the preview, or swap the photo for another. */}
      <div className="pb-2">
        {using === "frame" ? (
          frameIsHere && frameUrl ? (
            <ActionButton tone="done" icon={<Check size={19} />} disabled>
              This frame is your cover
            </ActionButton>
          ) : (
            <ActionButton
              icon={
                busy === "frame" ? (
                  <Loader2 size={19} className="animate-spin" />
                ) : (
                  <SquareArrowUp size={19} />
                )
              }
              onClick={onUseFrame}
              disabled={busy !== null}
            >
              Use this frame
            </ActionButton>
          )
        ) : (
          <ActionButton
            tone="secondary"
            icon={
              busy === "photo" ? (
                <Loader2 size={19} className="animate-spin" />
              ) : (
                <RefreshCw size={18} />
              )
            }
            onClick={onChoosePhoto}
            disabled={busy !== null}
          >
            Choose another photo
          </ActionButton>
        )}
      </div>
    </StudioSheet>
  );
}

function CoverCard({
  label,
  selected,
  onClick,
  aspect,
  imageUrl,
  objectPosition,
  busy,
  empty,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
  aspect: number;
  imageUrl: string | null;
  objectPosition?: string;
  busy: boolean;
  empty: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      onClick={onClick}
      className="oak-motion-control relative flex h-[128px] flex-col overflow-hidden rounded-2xl active:scale-[0.97]"
      style={{
        background: "rgba(255,255,255,0.08)",
        boxShadow: selected ? "0 0 0 2.5px #fff" : "inset 0 0 0 1px rgba(255,255,255,0.14)",
      }}
    >
      <div className="relative flex min-h-0 flex-1 items-center justify-center pt-2.5">
        {imageUrl ? (
          <>
            {/* The cover itself is drawn at the video's shape; this blurred
                copy fills the rest of the card so a tall cover in a wide card
                doesn't sit in a void. */}
            <img
              src={imageUrl}
              alt=""
              aria-hidden
              draggable={false}
              className="absolute inset-0 h-full w-full scale-125 object-cover opacity-45 blur-xl"
            />
            <div
              className="relative h-full overflow-hidden rounded-lg shadow-[0_4px_14px_rgba(0,0,0,0.45)]"
              style={{ aspectRatio: String(aspect), maxWidth: "88%" }}
            >
              <img
                src={imageUrl}
                alt=""
                draggable={false}
                className="h-full w-full object-cover"
                style={{ objectPosition }}
              />
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-white/80">{empty}</div>
        )}
        {busy && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/45">
            <Loader2 size={22} className="animate-spin" />
          </div>
        )}
        {selected && (
          <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-white text-black shadow">
            <Check size={15} strokeWidth={3} />
          </span>
        )}
      </div>
      <span className="relative flex h-9 shrink-0 items-center justify-center text-[14px] font-semibold">
        {label}
      </span>
    </button>
  );
}

function ActionButton({
  children,
  icon,
  onClick,
  disabled,
  tone = "primary",
}: {
  children: ReactNode;
  icon: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  tone?: "primary" | "secondary" | "done";
}) {
  const look =
    tone === "primary"
      ? "bg-white text-black disabled:opacity-50"
      : tone === "secondary"
        ? "bg-white/[0.14] text-white disabled:opacity-50"
        : "bg-white/[0.08] text-white/85";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`oak-motion-control flex h-12 w-full items-center justify-center gap-2 rounded-full text-[16px] font-semibold active:scale-[0.98] ${look}`}
    >
      {icon}
      {children}
    </button>
  );
}
