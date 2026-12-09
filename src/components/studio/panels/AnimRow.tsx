import { Ban, Keyboard, MoveUp, Sparkles } from "lucide-react";
import { OptionTile } from "../controls";
import { LAYER_ANIMS, type LayerAnim } from "@/lib/studio/layer-anim";

const ICONS: Record<string, typeof Ban> = {
  none: Ban,
  pop: Sparkles,
  slide: MoveUp,
  typewriter: Keyboard,
};

/** How a caption or sticker arrives. Plays in the preview while the video
 *  plays, and is baked into the export. */
export function AnimRow({
  value,
  withTypewriter,
  onChange,
}: {
  value: LayerAnim | undefined;
  /** Typewriter only means something for text. */
  withTypewriter: boolean;
  onChange: (anim: LayerAnim | undefined) => void;
}) {
  const anims = LAYER_ANIMS.filter((a) => withTypewriter || !a.textOnly);
  return (
    <div
      className="grid gap-2 pb-2"
      style={{ gridTemplateColumns: `repeat(${anims.length}, minmax(0, 1fr))` }}
    >
      {anims.map((a) => {
        const Icon = ICONS[a.id] ?? Sparkles;
        return (
          <OptionTile
            key={a.id}
            label={a.label}
            icon={<Icon size={22} />}
            active={(value ?? "none") === a.id}
            onClick={() => onChange(a.id === "none" ? undefined : a.id)}
          />
        );
      })}
    </div>
  );
}
