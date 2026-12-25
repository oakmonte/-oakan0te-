// The picture a seller sends into a chat or puts on their status: the photo,
// the store, the product, its price and a link short enough to type. The link
// is printed on it because some apps don't make links in messages tappable.
//
// Two shapes: a card for chats and posts, and a full screen (9:16) for stories
// and status, which would otherwise zoom into the card and cut its words off.
//
// Drawn on the phone; nothing is uploaded. Browser only.

const WIDTH = 1080;

/** A story's screen. Apps cover the top (whose story it is) and the bottom
 *  (the reply box), so only the photo goes under the top and nothing goes
 *  below `safeBottom`. */
export const STORY = { height: 1920, maxPhoto: 1350, safeBottom: 1640, pill: 100 } as const;

/** How tall a story's photo is: whatever the words leave, up to 4:5, so a
 *  short name gets a bigger photo and not a gap. */
export function storyPhotoHeight(lines: { store: boolean; title: number; price: boolean }): number {
  const words = (lines.store ? 56 : 0) + lines.title * 64 + (lines.price ? 88 : 0);
  return Math.min(STORY.maxPhoto, STORY.safeBottom - STORY.pill - 40 - words - 48);
}

export type PictureShape = "card" | "story";
const PAD = 56;
const FONT = 'Inter, "Helvetica Neue", Arial, sans-serif';

export type PictureContent = {
  title: string;
  /** Already written out ("₦12,500"), or null when it has none. */
  price: string | null;
  storeName: string;
  /** Without the https://. */
  link: string;
  photoUrl: string;
};

/** How tall the photo sits at full width: its own shape, between square and
 *  4:5, so a tall photo loses a sliver rather than the shoes. */
export function photoHeight(w: number, h: number): number {
  return Math.round(WIDTH * Math.min(1.25, Math.max(1, h / w)));
}

/** The part of a photo that fills a box, cut evenly from both sides. */
export function coverCrop(w: number, h: number, boxW: number, boxH: number) {
  const scale = Math.max(boxW / w, boxH / h);
  const sw = boxW / scale;
  const sh = boxH / scale;
  return { sx: (w - sw) / 2, sy: (h - sh) / 2, sw, sh };
}

/** `text` in at most `maxLines` lines, the last one cut with "…" if it has to
 *  be. A single word wider than a line is broken. */
export function wrapText(
  text: string,
  maxWidth: number,
  maxLines: number,
  measure: (s: string) => number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= maxWidth) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const char of word) {
      if (line && measure(line + char) > maxWidth) {
        lines.push(line);
        line = "";
      }
      line += char;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const last = [...kept[maxLines - 1]];
  while (last.length > 0 && measure(`${last.join("").trimEnd()}…`) > maxWidth) last.pop();
  kept[maxLines - 1] = `${last.join("").trimEnd()}…`;
  return kept;
}

/** Decoded through an <img>, which turns a phone photo the right way up on
 *  every browser. Fetched first, so the canvas may be read back. */
async function loadPhoto(url: string): Promise<HTMLImageElement> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Photo download failed (${res.status})`);
  const local = URL.createObjectURL(await res.blob());
  try {
    const img = new Image();
    img.src = local;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(local);
  }
}

/** The app's own font, if it arrives quickly; the phone's otherwise. */
async function loadFont(): Promise<void> {
  const fonts = Promise.all(
    [500, 600, 700].map((weight) => document.fonts.load(`${weight} 48px Inter`, "A₦")),
  );
  await Promise.race([fonts, new Promise((done) => setTimeout(done, 1500))]).catch(() => {});
}

/** The largest size, down to `min`, at which `text` fits. */
function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: number,
  size: number,
  min: number,
  maxWidth: number,
): void {
  for (let px = size; px >= min; px -= 2) {
    ctx.font = `${weight} ${px}px ${FONT}`;
    if (ctx.measureText(text).width <= maxWidth) return;
  }
}

export async function drawProductPicture(
  content: PictureContent,
  shape: PictureShape = "card",
): Promise<Blob> {
  const [photo] = await Promise.all([loadPhoto(content.photoUrl), loadFont()]);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No canvas");
  if (shape === "story") drawStory(ctx, content, photo);
  else drawCard(ctx, content, photo);

  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("The picture came out empty"))),
      "image/jpeg",
      0.9,
    ),
  );
}

/** The photo across the top, on the grey that shows behind a cut-out one. */
function drawPhoto(ctx: CanvasRenderingContext2D, photo: HTMLImageElement, height: number) {
  ctx.fillStyle = "#f3f3f1";
  ctx.fillRect(0, 0, WIDTH, height);
  const { sx, sy, sw, sh } = coverCrop(photo.naturalWidth, photo.naturalHeight, WIDTH, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(photo, sx, sy, sw, sh, 0, 0, WIDTH, height);
}

function drawStory(
  ctx: CanvasRenderingContext2D,
  content: PictureContent,
  photo: HTMLImageElement,
): void {
  ctx.canvas.width = WIDTH;
  ctx.canvas.height = STORY.height;
  const inner = WIDTH - PAD * 2;
  ctx.fillStyle = "#111";
  ctx.fillRect(0, 0, WIDTH, STORY.height);

  const measure = (t: string) => ctx.measureText(t).width;
  ctx.font = `500 36px ${FONT}`;
  const [store] = wrapText(content.storeName, inner, 1, measure);
  const titleFont = `600 52px ${FONT}`;
  ctx.font = titleFont;
  const title = wrapText(content.title, inner, 2, measure);
  const photoH = storyPhotoHeight({
    store: !!store,
    title: title.length,
    price: !!content.price,
  });
  drawPhoto(ctx, photo, photoH);

  ctx.textBaseline = "alphabetic";
  let y = photoH + 40;
  if (store) {
    ctx.fillStyle = "#b4b4b0";
    ctx.font = `500 36px ${FONT}`;
    ctx.fillText(store, PAD, y + 34);
    y += 56;
  }
  ctx.fillStyle = "#fff";
  ctx.font = titleFont;
  for (const line of title) {
    ctx.fillText(line, PAD, y + 50);
    y += 64;
  }
  if (content.price) {
    ctx.font = `700 68px ${FONT}`;
    ctx.fillText(content.price, PAD, y + 74);
    y += 88;
  }

  const { pill } = STORY;
  const top = y + 48;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  // Two half circles and the lines between them: ctx.roundRect is missing on
  // older iPhones.
  ctx.arc(PAD + pill / 2, top + pill / 2, pill / 2, Math.PI / 2, Math.PI * 1.5);
  ctx.arc(WIDTH - PAD - pill / 2, top + pill / 2, pill / 2, Math.PI * 1.5, Math.PI / 2);
  ctx.fill();
  ctx.fillStyle = "#111";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  fitFont(ctx, content.link, 600, 42, 22, inner - pill);
  ctx.fillText(content.link, WIDTH / 2, top + pill / 2 + 2, inner - pill);
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  content: PictureContent,
  photo: HTMLImageElement,
): void {
  const canvas = ctx.canvas;
  const inner = WIDTH - PAD * 2;

  const titleFont = `600 50px ${FONT}`;
  ctx.font = titleFont;
  const title = wrapText(content.title, inner, 2, (s) => ctx.measureText(s).width);
  ctx.font = `500 34px ${FONT}`;
  const [store] = wrapText(content.storeName, inner, 1, (s) => ctx.measureText(s).width);

  const photoH = photoHeight(photo.naturalWidth, photo.naturalHeight);
  const STRIP = 124;
  const bandH = 44 + (store ? 54 : 0) + title.length * 62 + (content.price ? 88 : 0) + 40;
  canvas.width = WIDTH;
  canvas.height = photoH + bandH + STRIP;

  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, WIDTH, canvas.height);
  drawPhoto(ctx, photo, photoH);

  ctx.textBaseline = "alphabetic";
  let y = photoH + 44;
  if (store) {
    ctx.fillStyle = "#6b6b6b";
    ctx.font = `500 34px ${FONT}`;
    ctx.fillText(store, PAD, y + 32);
    y += 54;
  }
  ctx.fillStyle = "#111";
  ctx.font = titleFont;
  for (const line of title) {
    ctx.fillText(line, PAD, y + 48);
    y += 62;
  }
  if (content.price) {
    ctx.font = `700 64px ${FONT}`;
    ctx.fillText(content.price, PAD, y + 70);
  }

  ctx.fillStyle = "#111";
  ctx.fillRect(0, canvas.height - STRIP, WIDTH, STRIP);
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  fitFont(ctx, content.link, 600, 46, 22, inner);
  ctx.fillText(content.link, PAD, canvas.height - STRIP / 2 + 2, inner);
}

/** A file name a phone's gallery and a laptop both take. */
export function pictureFileName(title: string, shape: PictureShape = "card"): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "product"}${shape === "story" ? "-story" : ""}.jpg`;
}
