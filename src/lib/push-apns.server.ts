// Push to iPhones, straight to Apple (APNs), no Firebase on iOS.
//
// OWNED BY THE iOS APP WORK (native-ios). This is the agreed signature as a
// stub: it sends nothing until that work fills it in with token-based (.p8)
// auth over HTTP/2. push.server.ts calls it for every 'ios' row in
// push_devices and deletes the row on "invalid-token".

export type ApnsMessage = { title: string; body: string; url: string; kind: string };

let warned = false;

export async function sendApns(
  token: string,
  message: ApnsMessage,
): Promise<"ok" | "invalid-token" | "error"> {
  void token;
  void message;
  if (!warned) {
    warned = true;
    console.warn("push: APNs sender not implemented yet; iOS devices get no pushes");
  }
  return "error";
}
