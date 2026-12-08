// The seller's own photo as a video's cover.
//
// Kept apart from exportCover() on purpose. A frame cover is a moment of the
// finished edit, so it goes through the grade and the overlays like the video
// does. A photo is a picture the seller already made — a flat-lay, a lookbook
// shot, a designed thumbnail — and none of the edit applies to it: the grade is
// per clip (which clip's?), captions and stickers are timed to moments (which
// moment?), and either would be painting over finished work. So it is only
// fitted to the video's frame, the way the seller placed it, and downscaled.
//
// The photo is kept downscaled but UNCROPPED until export, with a focus point
// for where the crop sits. Cropping at pick time would bake in the frame shape
// as it was then; a seller who picks a photo and then switches Canvas to the
// product card would get a cover in the old shape.

export type CoverPhoto = {
  /** Downscaled, orientation applied, never cropped. */
  blob: Blob;
  url: string;
  width: number;
  height: number;
};

/** Where the crop sits, 0–1 on each axis: 0 shows the left/top edge, 1 the
 *  right/bottom, 0.5 the middle. Same meaning as a CSS object-position
 *  percentage, which is how the preview shows it — so on-screen and baked
 *  covers are the same crop by construction. */
export type CoverFocus = { x: number; y: number };

export const CENTRE_FOCUS: CoverFocus = { x: 0.5, y: 0.5 };

/** Long edge kept from the picked photo. Above the export's 1280 so a cover
 *  cropped hard out of a landscape photo still has the pixels for a full-size
 *  portrait frame; well below a 12MP phone photo, which would be ~48MB
 *  decoded and is how a tab gets killed on a budget phone. */
const MAX_EDGE = 1920;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** The part of a srcW×srcH image that fills an outW×outH frame, as
 *  `object-fit: cover` would show it with `focus` as object-position. */
export function coverCrop(
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  focus: CoverFocus,
): { sx: number; sy: number; sw: number; sh: number } {
  const scale = Math.max(outW / srcW, outH / srcH);
  const sw = Math.min(srcW, outW / scale);
  const sh = Math.min(srcH, outH / scale);
  return {
    sx: (srcW - sw) * clamp01(focus.x),
    sy: (srcH - sh) * clamp01(focus.y),
    sw,
    sh,
  };
}

/** Whether the photo has anything to drag: false when its shape already
 *  matches the frame, so the whole of it shows. */
export function canPan(srcW: number, srcH: number, frameAspect: number): boolean {
  return Math.abs(srcW / srcH / frameAspect - 1) > 0.01;
}

/** The focus after dragging the photo by dx,dy screen pixels inside a
 *  boxW×boxH frame. Dragging right shows more of the left, so the focus moves
 *  the other way; the photo's edge never comes inside the frame. */
export function panFocus(
  start: CoverFocus,
  dx: number,
  dy: number,
  srcW: number,
  srcH: number,
  boxW: number,
  boxH: number,
): CoverFocus {
  const scale = Math.max(boxW / srcW, boxH / srcH);
  const overX = srcW * scale - boxW;
  const overY = srcH * scale - boxH;
  return {
    x: overX > 0.5 ? clamp01(start.x - dx / overX) : 0.5,
    y: overY > 0.5 ? clamp01(start.y - dy / overY) : 0.5,
  };
}

type Drawable = ImageBitmap | HTMLImageElement;

async function decode(blob: Blob): Promise<Drawable> {
  if (typeof createImageBitmap === "function") {
    try {
      // "from-image" applies the EXIF orientation, so a phone photo isn't
      // used on its side.
      return await createImageBitmap(blob, { imageOrientation: "from-image" });
    } catch {
      /* fall through to <img>, which is how Safari decodes HEIC */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function sizeOf(image: Drawable): { width: number; height: number } {
  return "naturalWidth" in image
    ? { width: image.naturalWidth, height: image.naturalHeight }
    : { width: image.width, height: image.height };
}

function release(image: Drawable) {
  if ("close" in image) image.close();
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Couldn't save that photo"))),
      "image/jpeg",
      quality,
    ),
  );
}

/** Reads a picked file into a cover photo. Throws a message fit to show when
 *  it isn't an image this phone can open. */
export async function loadCoverPhoto(file: Blob): Promise<CoverPhoto> {
  let image: Drawable;
  try {
    image = await decode(file);
  } catch {
    throw new Error("Couldn't open that photo. Try another one.");
  }
  const { width: w, height: h } = sizeOf(image);
  if (!w || !h) {
    release(image);
    throw new Error("Couldn't open that photo. Try another one.");
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
  const width = Math.round(w * scale);
  const height = Math.round(h * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    release(image);
    throw new Error("Couldn't open that photo. Try another one.");
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  release(image);
  const blob = await toJpeg(canvas, 0.92);
  return { blob, url: URL.createObjectURL(blob), width, height };
}

/** The cover as it will be posted: the photo cropped to the video's frame at
 *  `focus`, at the video's own output size. */
export async function bakeCoverPhoto(
  photo: CoverPhoto,
  focus: CoverFocus,
  outW: number,
  outH: number,
): Promise<Blob> {
  const image = await decode(photo.blob);
  try {
    const { width, height } = sizeOf(image);
    const { sx, sy, sw, sh } = coverCrop(width, height, outW, outH, focus);
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, outW, outH);
    return await toJpeg(canvas, 0.92);
  } finally {
    release(image);
  }
}
