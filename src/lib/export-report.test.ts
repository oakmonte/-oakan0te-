import { describe, expect, test } from "bun:test";
import { failureProps, reportExportFailed } from "./export-report";

describe("export failure report", () => {
  test("carries where, stage, the error and the first stack frames", () => {
    const err = new TypeError("Type error");
    err.stack =
      "isConfigSupported@[native code]\n@https://oakmonte.store/assets/src-x.js:8:1\nmore\nmore";
    const p = failureProps(err, { where: "studio", stage: "encode", extra: { clips: 3 } });
    expect(p.where).toBe("studio");
    expect(p.stage).toBe("encode");
    expect(p.error_name).toBe("TypeError");
    expect(p.error_message).toBe("Type error");
    expect(String(p.error_at).split(" | ")).toHaveLength(3);
    expect(p.clips).toBe(3);
  });

  test("long messages are cut short; non-errors still report", () => {
    const p = failureProps("x".repeat(1000), { where: "trim" });
    expect(String(p.error_message).length).toBeLessThanOrEqual(301);
    expect(p.error_name).toBe("string");
    expect(p.error_at).toBeNull();
  });

  test("reporting never throws (analytics off in tests)", () => {
    expect(() => reportExportFailed(new Error("boom"), { where: "after-shot" })).not.toThrow();
  });
});
