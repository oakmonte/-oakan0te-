// navigator.share for the Android app.
//
// Android's WebView has no Web Share API at all, though Chrome on the same
// phone does, and the site leans on it: sharing a post or a store link, and
// "Save to phone" everywhere a browser can't save (the share sheet is how a web
// page reaches Photos). Without it the share rows silently disappear
// (PostShareSheet checks for navigator.share) and saves fall through to a
// download link the WebView ignores.
//
// So the app gets navigator.share / navigator.canShare backed by the native
// share sheet, with the web API's contract: files allowed, and a dismissed
// sheet rejecting with an AbortError, which every caller already treats as
// "cancelled". Every call site keeps working unchanged. Saves that should go
// straight to the gallery instead use saveFileToPhone (save-file.ts).
//
// Installed only inside the app, and only where the WebView lacks the API
// (a future WebView that ships it keeps its own).

import { writeHandoffFile } from "./files";

type ShareNavigator = Navigator & {
  share?: (data?: ShareData) => Promise<void>;
  canShare?: (data?: ShareData) => boolean;
};

export function installSharePolyfill(): void {
  const nav = navigator as ShareNavigator;
  if (typeof nav.share === "function") return;

  const share = async (data: ShareData = {}) => {
    const { Share } = await import("@capacitor/share");
    const files = data.files?.length
      ? await Promise.all(data.files.map((file) => writeHandoffFile(file, file.name)))
      : undefined;
    try {
      await Share.share({
        title: data.title,
        text: data.text,
        url: data.url,
        files,
        dialogTitle: data.title ?? "Share",
      });
    } catch (err) {
      throw new DOMException(err instanceof Error ? err.message : "Share cancelled", "AbortError");
    }
  };

  const canShare = (data?: ShareData) =>
    !!data && !!(data.url || data.text || data.title || data.files?.length);

  Object.defineProperty(navigator, "share", { value: share, configurable: true, writable: true });
  Object.defineProperty(navigator, "canShare", {
    value: canShare,
    configurable: true,
    writable: true,
  });
}
