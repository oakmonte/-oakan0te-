import type { FontId } from "./fonts";
import type { LayoutId } from "./layout-presets";

export type RemovableBlockId = "stats" | "promo" | "footer";

// Shown in the Layout menu's "Hidden sections" list, which is the only way
// back once a block is removed.
export const REMOVABLE_BLOCK_LABELS: Record<RemovableBlockId, string> = {
  stats: "Follower count",
  promo: "Drop banner",
  footer: "Community",
};

export const MAX_SLIDESHOW_IMAGES = 10;

/** The hero's style, the seller's pick in edit mode. "banner": the regular
 *  slideshow (tall 4:5 on a phone, a wide 2:1 strip on desktop) -- the
 *  default. "cards": the photos as a row of floating portrait cards, whole and
 *  uncropped, gliding and swaying. (The name predates cards on phones.) */
export type DesktopHero = "cards" | "banner";

export type TextFieldId =
  | "hero1"
  | "hero2"
  | "hero3"
  | "statsFollowersText"
  | "promoEyebrow"
  | "promoTitle"
  | "footerLabel"
  | "overlayLine1"
  | "overlayLine2"
  | "logoText";

// A present key with an empty string means "explicitly removed" — distinct
// from an absent key, which means "unmodified, show the theme's default."
export type ThemeTextEdits = Partial<Record<TextFieldId, string>>;
export type ThemeTextFonts = Partial<Record<TextFieldId, FontId>>;

// object-position percentages (0-100, matching CSS), set by dragging a
// cropped image in edit mode. Absent key means "centered" (50/50), not zero.
// scale is set by pinching the same image, edit mode only. Optional so a
// position saved before this existed still renders identically -- absent
// reads as 1, today's implicit behavior, not a value every caller must
// migrate to write.
export type CropPosition = { x: number; y: number; scale?: number };
export type ThemeImageCrops = Record<string, CropPosition>;

// The seller's edit-session draft. Every field only stores a DELTA from the
// theme's hardcoded defaults — an unset/empty value means "show the default,"
// never a copy of the default itself. Session-only: no persistence yet.
export type ThemeEditState = {
  layoutId: LayoutId;
  logoMode: "image" | "text";
  logoImage: string | null;
  slideshowImages: string[];
  // Keyed by slideshow image src. Preview-only, same as slideshowImages
  // itself: those srcs are blob: URLs that don't survive a reload, so a crop
  // tied to one is equally dead on reload — no separate persistence story
  // needed here.
  slideshowCrops: ThemeImageCrops;
  // width / height of the slideshow's crop frame. Null means "auto" — the
  // active slide's own natural ratio, today's behavior. Set once the seller
  // drags the resize handle; from then on every slide crops to this same
  // frame instead of each reflowing to its own shape. Same preview-only tier
  // as slideshowCrops — it's meaningless once slideshowImages resets on load.
  slideshowAspectRatio: number | null;
  // Keyed by `${section}:${tileId}:${photoUrl}` (section is "collections" or
  // "products") for the real-catalog tiles in
  // CollectionsGrid. Deliberately preview-only (not saved against the
  // product/collection itself) — repositioning here only changes how the
  // photo sits inside this theme's tile frame, not the source image, so it
  // doesn't need to follow the product everywhere else it's shown.
  tileCrops: ThemeImageCrops;
  text: ThemeTextEdits;
  textFonts: ThemeTextFonts;
  hiddenBlocks: RemovableBlockId[];
  // How many products/collections CollectionsGrid shows per row. Independent
  // of layoutId (which only reorders blocks) — its own dedicated toggle sits
  // in the catalog's first section header. Session-only for now, same as
  // tileCrops above — see useThemeCustomization.ts's SavedThemeCustomization
  // comment for why persisting it is a follow-up, not wired here yet.
  columns: 1 | 2;
  // Product and collection tiles without their card (the tinted box and
  // padding around photo + text), the way most shops show them: just the
  // photo, then a bigger name and price. Off by default -- the card is our
  // look; this is for sellers who'd rather not have it (Diadem, 2026-12-09).
  plainTiles: boolean;
  // Pin the blocks that sit below the collections/products grid (which ones
  // depends on layoutId) to the bottom of the screen, so a large catalogue
  // scrolls under them instead of burying them at the very end. null means
  // the seller hasn't chosen: it's then on only for a grid of more than 12
  // items (resolveStickyBottom in layout-presets.ts), so a store with a
  // handful of items doesn't get its grid covered. Persisted
  // (store_theme_customizations.sticky_bottom, nullable for the same reason).
  stickyBottom: boolean | null;
  desktopHero: DesktopHero;
};

export function createInitialEditState(): ThemeEditState {
  return {
    layoutId: "editorial",
    logoMode: "image",
    logoImage: null,
    slideshowImages: [],
    slideshowCrops: {},
    slideshowAspectRatio: null,
    tileCrops: {},
    text: {},
    textFonts: {},
    // Nothing hidden. The promo block is the DROP banner, and it hides
    // itself whenever the store has no live or upcoming drop (PromoBanner
    // via useStoreLiveDrop), so it never needs a default here. hiddenBlocks
    // only ever means "the seller removed this".
    hiddenBlocks: [],
    columns: 2,
    plainTiles: false,
    stickyBottom: null,
    // Floating cards by default (Diadem, 2026-11-26); the slideshow is the
    // option.
    desktopHero: "cards",
  };
}

// Everything a block needs to render its edit-mode affordances, pre-resolved
// by ThemePreviewSheet so blocks never have to know about defaults/fallbacks.
export type ThemeEditingProps = {
  isEditing: boolean;
  logoMode: "image" | "text";
  onLogoModeChange: (mode: "image" | "text") => void;
  logoImage: string | null;
  onLogoChange: (file: File) => void;
  slideshowImages: string[];
  onAddSlideshowImages: (files: FileList) => void;
  onRemoveSlideshowImage: (index: number) => void;
  onClearSlideshow: () => void;
  slideshowCrops: ThemeImageCrops;
  onSlideshowCropChange: (src: string, position: CropPosition) => void;
  slideshowAspectRatio: number | null;
  onSlideshowAspectRatioChange: (ratio: number) => void;
  tileCrops: ThemeImageCrops;
  onTileCropChange: (key: string, position: CropPosition) => void;
  text: ThemeTextEdits;
  onTextChange: (field: TextFieldId, value: string) => void;
  textFonts: ThemeTextFonts;
  onTextFontChange: (field: TextFieldId, font: FontId) => void;
  hiddenBlocks: RemovableBlockId[];
  onRemoveBlock: (block: RemovableBlockId) => void;
  onRestoreBlock: (block: RemovableBlockId) => void;
  layoutId: LayoutId;
  onLayoutChange: (id: LayoutId) => void;
  columns: 1 | 2;
  onColumnsChange: (columns: 1 | 2) => void;
  plainTiles: boolean;
  onPlainTilesChange: (plain: boolean) => void;
  onTileTapBlocked: () => void;
  /** The seller's choice, or null for "not chosen" -- see ThemeEditState. */
  stickyBottom: boolean | null;
  desktopHero: DesktopHero;
  /** Absent where the hero style can't be changed (the live storefront). */
  onDesktopHeroChange?: (hero: DesktopHero) => void;
};
