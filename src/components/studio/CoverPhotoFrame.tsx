import { useRef, useState } from "react";
import { Move } from "lucide-react";
import { GLASS_RIM, glassClear } from "@/lib/liquid-glass";
import { canPan, panFocus, type CoverFocus, type CoverPhoto } from "@/lib/studio/cover-photo";

// The seller's cover photo shown in the preview, in the video's own frame, so
// they see exactly what buyers will — and drag it to choose what the frame
// keeps. Sits over everything else in the preview while the Cover panel is
// open on "Your photo"; the video is still underneath for when they go back
// to picking a frame.
export function CoverPhotoFrame({
  photo,
  focus,
  aspect,
  onFocus,
}: {
  photo: CoverPhoto;
  focus: CoverFocus;
  /** The frame's shape — whether there's anything to drag. */
  aspect: number;
  onFocus: (focus: CoverFocus) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: CoverFocus } | null>(null);
  const [dragging, setDragging] = useState(false);
  const movable = canPan(photo.width, photo.height, aspect);

  return (
    <div
      ref={ref}
      className="absolute inset-0 z-30 select-none overflow-hidden bg-black"
      style={{ touchAction: "none", cursor: movable ? (dragging ? "grabbing" : "grab") : "auto" }}
      onPointerDown={(e) => {
        if (!movable || drag.current) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: focus };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        const box = ref.current?.getBoundingClientRect();
        if (!d || d.id !== e.pointerId || !box) return;
        onFocus(
          panFocus(
            d.start,
            e.clientX - d.x,
            e.clientY - d.y,
            photo.width,
            photo.height,
            box.width,
            box.height,
          ),
        );
      }}
      onPointerUp={(e) => {
        if (drag.current?.id !== e.pointerId) return;
        drag.current = null;
        setDragging(false);
      }}
      onPointerCancel={(e) => {
        if (drag.current?.id !== e.pointerId) return;
        drag.current = null;
        setDragging(false);
      }}
    >
      <img
        src={photo.url}
        alt={movable ? "Your cover photo. Drag to move it in the frame." : "Your cover photo"}
        draggable={false}
        className="absolute inset-0 h-full w-full object-cover"
        style={{ objectPosition: `${focus.x * 100}% ${focus.y * 100}%` }}
      />
      {/* The four-way arrow alone: the preview can be narrower than any
          sentence, and a clipped "Drag to mo" says less than the icon. */}
      {movable && (
        <span
          aria-hidden
          className={`pointer-events-none absolute bottom-3 left-1/2 flex h-10 w-10 -translate-x-1/2 items-center justify-center rounded-full text-white transition-opacity duration-200 ${GLASS_RIM}`}
          style={{ ...glassClear, opacity: dragging ? 0 : 1 }}
        >
          <Move size={20} />
        </span>
      )}
    </div>
  );
}
