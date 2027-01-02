import { productParam } from "./product-link";

/** Keep the identifier shorter than a UUID without losing any bits or introducing collisions. */
function productToken(id: string): string {
  const bytes = id.replaceAll("-", "").match(/../g) ?? [];
  return btoa(String.fromCharCode(...bytes.map((byte) => parseInt(byte, 16))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export function productPageSlug(product: { id: string; title: string }): string {
  const name = (product.title.trim() || "Untitled")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  const readable = [...name].slice(0, 80).join("").replace(/-+$/, "") || "product";
  return readable + "-" + productToken(product.id);
}

export function productIdFromSlug(slug: string): string | null {
  const token = /-([\w-]{22})$/.exec(slug)?.[1];
  if (!token) return null;
  const bytes = atob(token.replaceAll("-", "+").replaceAll("_", "/") + "==");
  const hex = Array.from(bytes, (byte) => byte.charCodeAt(0).toString(16).padStart(2, "0")).join(
    "",
  );
  const id = productParam(
    hex.replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5"),
  );
  return id && productToken(id) === token ? id : null;
}

export function productPageUrl(storeUrl: string, product: { id: string; title: string }): string {
  return storeUrl.replace(/\/$/, "") + "/products/" + encodeURIComponent(productPageSlug(product));
}
