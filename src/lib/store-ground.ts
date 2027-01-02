import { useSyncExternalStore } from "react";

// The colour a store's page sits on, kept on the phone when a shopper opens the
// store, so its checkout can look like the same shop (CheckoutShell).

const KEY = "oakmonte:store-grounds";
const KEEP = 20;
const HEX = /^#[0-9a-f]{6}$/i;

function readAll(): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return saved && typeof saved === "object" ? (saved as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function rememberGround(storeId: string, ground: string) {
  if (!HEX.test(ground)) return;
  try {
    // Newest last, so the oldest stores are the ones let go.
    const { [storeId]: _old, ...rest } = readAll();
    const entries = [...Object.entries(rest), [storeId, ground]].slice(-KEEP);
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Storage blocked: checkout is black, as it always was.
  }
}

const never = () => () => {};

/** The remembered ground of `storeId`, or null (always null on the server). */
export function useStoreGround(storeId: string | null | undefined): string | null {
  return useSyncExternalStore(
    never,
    () => {
      const ground = storeId ? readAll()[storeId] : undefined;
      return ground && HEX.test(ground) ? ground : null;
    },
    () => null,
  );
}

/** What checkout paints with on `ground`: black with white text when unknown. */
export function pageColors(ground: string | null | undefined) {
  const bg = ground && HEX.test(ground) ? ground : "#000000";
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  const dark = (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.5;
  return { bg, ink: dark ? "#ffffff" : "#0a0a0a", bad: dark ? "#f87171" : "#c02626" };
}
