// Proof of where a validated delivery address is: its state and country, as
// Shipbubble placed it, bound to its address_code.
//
// A seller's own delivery fee depends on the buyer being in the seller's state,
// another state or another country (product-delivery.ts). Taken straight from
// the checkout request, a buyer could name the seller's state for an address
// anywhere and pay the within-state fee. So /api/shipping/address signs what
// Shipbubble said about the address, and the rates and order routes read the
// state and country from that signature, never from the request.
//
// Same keying as sound-url-signature.server.ts: derived from the service role
// key, so there is no new secret to configure and no unsigned fallback.

const KEY_INFO = "oakmonte-address-place-v1";
/** A day: long enough for a checkout left open, short enough not to matter. */
const TTL_SECONDS = 24 * 60 * 60;

let cachedKey: Promise<CryptoKey> | null = null;

function signingKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;
  const secret = process.env.MY_SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return Promise.reject(new Error("address-place: no server secret"));
  cachedKey = crypto.subtle
    .importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
    ])
    .then((base) =>
      crypto.subtle
        .sign("HMAC", base, new TextEncoder().encode(KEY_INFO))
        .then((derived) =>
          crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, [
            "sign",
          ]),
        ),
    );
  return cachedKey;
}

function b64url(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromB64url(encoded: string): string | null {
  try {
    const bin = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

async function mac(payload: string): Promise<string> {
  const sig = await crypto.subtle.sign(
    "HMAC",
    await signingKey(),
    new TextEncoder().encode(payload),
  );
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type AddressPlace = { state: string; country: string };

/** A token for this address's place, or null if it can't be signed. */
export async function signAddressPlace(
  addressCode: number,
  place: AddressPlace,
): Promise<string | null> {
  try {
    const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS;
    const payload = JSON.stringify([addressCode, place.state, place.country, exp]);
    return `${b64url(payload)}.${await mac(payload)}`;
  } catch (error) {
    console.error("address-place: could not sign", error);
    return null;
  }
}

/** Whether an address, as written, says it's in `state`. For an address no
 *  courier recognised, where the state is only the buyer's word: the fee it
 *  earns has to match what the seller is shown. */
export function addressNames(address: string, state: string): boolean {
  const plain = (s: string) =>
    ` ${s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()} `;
  return state.trim().length > 0 && plain(address).includes(plain(state));
}

/** The place a token vouches for, if it is ours, unexpired and for this
 *  address_code; otherwise null. */
export async function verifyAddressPlace(
  token: unknown,
  addressCode: number,
): Promise<AddressPlace | null> {
  if (typeof token !== "string" || token.length > 600) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const payload = fromB64url(token.slice(0, dot));
  if (!payload) return null;
  try {
    const expected = await mac(payload);
    const sig = token.slice(dot + 1);
    if (expected.length !== sig.length) return null;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
    if (diff !== 0) return null;
    const [code, state, country, exp] = JSON.parse(payload) as [number, string, string, number];
    if (code !== addressCode || !(exp > Date.now() / 1000)) return null;
    return { state: String(state ?? ""), country: String(country ?? "") };
  } catch {
    return null;
  }
}
