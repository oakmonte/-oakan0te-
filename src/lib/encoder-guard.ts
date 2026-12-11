// iOS Safari's VideoEncoder/AudioEncoder.isConfigSupported THROWS a bare
// TypeError ("Type error @ isConfigSupported") for a config it doesn't
// understand, instead of answering { supported: false } as the spec says.
//
// mediabunny (1.52) asks first for quantizer rate control
// (bitrateMode: "quantizer"), a value WebKit's enum doesn't have, and only
// tries its plain-bitrate config if the first answer is "no". The throw skips
// that fallback, so every export on an iPhone failed with "Couldn't make your
// video" -- in Studio, the clip editor and after-shot alike, however the codec
// was chosen (codec-pick.ts only guarded the choice, not this second check,
// which mediabunny makes again when it opens the encoder).
//
// So the check is wrapped once, for the whole page: a TypeError from it becomes
// the "no" it means, and mediabunny moves on to a config the phone encodes.
// Anything else (a real "no", other errors) passes through untouched.
//
// Every export module CALLS installEncoderGuard() at its top level. A bare
// `import "@/lib/encoder-guard"` is dropped from the production build,
// because package.json declares "sideEffects": false -- which is how the
// first version of this fix never reached a phone.

type CheckFn<C, S> = (config: C) => Promise<S>;

function guard<C, S>(target: { isConfigSupported: CheckFn<C, S> } | undefined) {
  if (!target || typeof target.isConfigSupported !== "function") return;
  if ((target.isConfigSupported as { __oakGuarded?: boolean }).__oakGuarded) return;
  const original = target.isConfigSupported.bind(target) as CheckFn<C, S>;
  const wrapped: CheckFn<C, S> = async (config) => {
    try {
      return await original(config);
    } catch (err) {
      if (err instanceof TypeError) {
        console.warn(
          "encoder config check threw a TypeError; treating it as unsupported",
          config,
          err,
        );
        return { supported: false, config } as S;
      }
      throw err;
    }
  };
  (wrapped as { __oakGuarded?: boolean }).__oakGuarded = true;
  target.isConfigSupported = wrapped;
}

let installed = false;

/** Installs the guard once. Safe on the server and in browsers without
 *  WebCodecs (does nothing there). */
export function installEncoderGuard(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const g = globalThis as {
    VideoEncoder?: { isConfigSupported: CheckFn<unknown, unknown> };
    AudioEncoder?: { isConfigSupported: CheckFn<unknown, unknown> };
  };
  guard(g.VideoEncoder);
  guard(g.AudioEncoder);
}
