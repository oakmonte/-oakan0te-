import { describe, expect, test } from "bun:test";

// A stand-in for iOS Safari's encoder: throws a bare TypeError for any enum
// value it doesn't know (as WebIDL does), instead of answering "unsupported".
class SafariLikeEncoder {
  static checks: Record<string, unknown>[] = [];
  static configured: Record<string, unknown>[] = [];
  static known = { bitrateMode: ["constant", "variable"], alpha: ["discard"] } as Record<
    string,
    string[]
  >;
  static validate(config: Record<string, unknown>) {
    for (const [key, values] of Object.entries(SafariLikeEncoder.known)) {
      const v = config[key];
      if (v !== undefined && !values.includes(String(v))) throw new TypeError("Type error");
    }
  }
  static async isConfigSupported(config: Record<string, unknown>) {
    SafariLikeEncoder.checks.push(config);
    SafariLikeEncoder.validate(config);
    return { supported: true, config };
  }
  configure(config: Record<string, unknown>) {
    SafariLikeEncoder.validate(config);
    SafariLikeEncoder.configured.push(config);
  }
}

(globalThis as Record<string, unknown>).window = globalThis;
(globalThis as Record<string, unknown>).VideoEncoder = SafariLikeEncoder;

const load = async () => {
  const mod = await import("./encoder-guard");
  mod.installEncoderGuard();
  return mod;
};

describe("encoder guard", () => {
  test("quantizer mode that Safari throws on reads as unsupported", async () => {
    await load();
    const r = await SafariLikeEncoder.isConfigSupported({
      codec: "avc1",
      bitrateMode: "quantizer",
    });
    expect(r.supported).toBe(false);
  });

  test("a plain variable-bitrate config passes straight through", async () => {
    await load();
    const r = await SafariLikeEncoder.isConfigSupported({ codec: "avc1", bitrateMode: "variable" });
    expect(r.supported).toBe(true);
  });

  test("another unknown setting: asked again without it, and configure drops it too", async () => {
    await load();
    const config = { codec: "avc1", bitrate: 1e6, bitrateMode: "variable", alpha: "keep" };
    const r = await SafariLikeEncoder.isConfigSupported(config);
    expect(r.supported).toBe(true);
    new SafariLikeEncoder().configure(config);
    const last = SafariLikeEncoder.configured.at(-1)!;
    expect(last.alpha).toBeUndefined();
    expect(last.bitrate).toBe(1e6);
  });

  test("installing twice wraps once", async () => {
    const { installEncoderGuard } = await load();
    const before = SafariLikeEncoder.isConfigSupported;
    installEncoderGuard();
    expect(SafariLikeEncoder.isConfigSupported).toBe(before);
  });
});
