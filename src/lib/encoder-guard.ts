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

type Config = Record<string, unknown>;
type Support = { supported?: boolean; config?: unknown };
type CheckFn = (config: Config) => Promise<Support>;
type EncoderClass = {
  isConfigSupported: CheckFn;
  prototype: { configure: (config: Config) => void };
};

// Settings a phone can encode without. A browser that throws on one of them
// (an enum value it doesn't know) is asked again with them left out.
const OPTIONAL_KEYS = [
  "bitrateMode",
  "latencyMode",
  "alpha",
  "hardwareAcceleration",
  "contentHint",
  "scalabilityMode",
] as const;

/** The config with only what every encoder understands. */
export function basicConfig(config: Config): Config {
  const out: Config = { ...config };
  for (const key of OPTIONAL_KEYS) delete out[key];
  return out;
}

const GUARDED = Symbol.for("oakmonte.encoderGuard");

function guard(Encoder: EncoderClass | undefined) {
  if (!Encoder || typeof Encoder.isConfigSupported !== "function") return;
  const marked = Encoder as unknown as Record<symbol, boolean>;
  if (marked[GUARDED]) return;
  marked[GUARDED] = true;

  const check = Encoder.isConfigSupported.bind(Encoder) as CheckFn;
  Encoder.isConfigSupported = async (config: Config) => {
    try {
      return await check(config);
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
      console.warn("encoder config check threw a TypeError", config, err);
      // Quantizer encoding needs bitrateMode "quantizer" itself, so leaving
      // it out would be a different config: just say no, and mediabunny
      // moves on to its plain-bitrate one.
      if (config?.bitrateMode === "quantizer") return { supported: false, config };
      // Anything else: ask about the basic version. configure() below drops
      // the same settings if the browser throws on them there too.
      try {
        const basic = await check(basicConfig(config));
        return { supported: !!basic.supported, config };
      } catch {
        return { supported: false, config };
      }
    }
  };

  const configure = Encoder.prototype.configure;
  if (typeof configure === "function") {
    Encoder.prototype.configure = function (this: unknown, config: Config) {
      try {
        configure.call(this, config);
      } catch (err) {
        if (!(err instanceof TypeError)) throw err;
        console.warn("encoder configure threw a TypeError; using basic settings", config, err);
        configure.call(this, basicConfig(config));
      }
    };
  }
}

let installed = false;

/** Installs the guard once. Safe on the server and in browsers without
 *  WebCodecs (does nothing there). */
export function installEncoderGuard(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const g = globalThis as unknown as { VideoEncoder?: EncoderClass; AudioEncoder?: EncoderClass };
  guard(g.VideoEncoder);
  guard(g.AudioEncoder);
}
