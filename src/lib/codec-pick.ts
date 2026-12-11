import { installEncoderGuard } from "@/lib/encoder-guard";
import { getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, Quality } from "mediabunny";

// Called, not a bare import: package.json's sideEffects:false drops bare
// imports from the production build (see encoder-guard.ts).
installEncoderGuard();

// Choosing an encoder codec, safely, for every export path (Studio, the clip
// editor, after-shot). Use these, never getFirstEncodable*Codec directly.
//
// mediabunny's check is VideoEncoder.isConfigSupported, which iOS Safari can
// answer with a bare TypeError ("Type error @ isConfigSupported") instead of
// "no" -- and the rejected promise stays cached for the page's life, so "Try
// again" failed the same way. A check that throws says nothing about whether
// encoding works, so fall back to the codec every phone encodes (H.264 / AAC)
// and let the real encoder have its say. Studio had this guard first; the
// clip editor and after-shot didn't, and showed "Couldn't make your video".

/** The quality every export encodes at: "high", always as a bitrate.
 *  mediabunny's QUALITY_HIGH asks the encoder for quantizer rate control
 *  first, and iOS Safari throws a bare TypeError at that request instead of
 *  saying no -- the "Couldn't make your video" of 2026-12-11. preferBitrate
 *  never makes that request. Use this, never QUALITY_HIGH, for encoding. */
export const EXPORT_QUALITY = new Quality({ quality: "high", preferBitrate: true });

type VideoCodecs = Parameters<typeof getFirstEncodableVideoCodec>[0];
type VideoOptions = NonNullable<Parameters<typeof getFirstEncodableVideoCodec>[1]>;
type AudioCodecs = Parameters<typeof getFirstEncodableAudioCodec>[0];
type AudioOptions = NonNullable<Parameters<typeof getFirstEncodableAudioCodec>[1]>;

export async function pickVideoCodec(codecs: VideoCodecs, options: VideoOptions) {
  try {
    return await getFirstEncodableVideoCodec(codecs, options);
  } catch (err) {
    console.warn(
      `video codec check threw at ${options.width}x${options.height}; trying avc directly`,
      err,
    );
    return codecs.includes("avc") ? ("avc" as const) : (codecs[0] ?? null);
  }
}

export async function pickAudioCodec(codecs: AudioCodecs, options: AudioOptions) {
  try {
    return await getFirstEncodableAudioCodec(codecs, options);
  } catch (err) {
    console.warn("audio codec check threw; trying aac directly", err);
    return codecs.includes("aac") ? ("aac" as const) : (codecs[0] ?? null);
  }
}
