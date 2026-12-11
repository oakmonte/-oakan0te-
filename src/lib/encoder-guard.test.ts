import { describe, expect, test } from "bun:test";

describe("encoder guard", () => {
  test("a TypeError from isConfigSupported reads as unsupported; real answers pass through", async () => {
    const calls: unknown[] = [];
    const fake = {
      isConfigSupported: async (config: { bitrateMode?: string }) => {
        calls.push(config);
        if (config.bitrateMode === "quantizer") throw new TypeError("Type error");
        return { supported: true, config };
      },
    };
    (globalThis as Record<string, unknown>).window = globalThis;
    (globalThis as Record<string, unknown>).VideoEncoder = fake;
    const { installEncoderGuard } = await import("./encoder-guard");
    installEncoderGuard();
    const enc = (globalThis as unknown as { VideoEncoder: typeof fake }).VideoEncoder;
    expect(await enc.isConfigSupported({ bitrateMode: "quantizer" })).toEqual({
      supported: false,
      config: { bitrateMode: "quantizer" },
    });
    expect((await enc.isConfigSupported({ bitrateMode: "variable" })).supported).toBe(true);
    expect(calls.length).toBe(2);
  });
});
