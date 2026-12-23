import { describe, expect, test } from "bun:test";
import { resumeTusBytes } from "./resume-tus-bytes";

describe("resuming an iOS video upload", () => {
  test("sends only the bytes after the server's last confirmed offset", async () => {
    const sent: number[] = [];
    let acknowledged = 12;
    await resumeTusBytes(
      30,
      async () => acknowledged,
      async (offset) => {
        sent.push(offset);
        acknowledged += 9;
      },
    );
    expect(sent).toEqual([12, 21]);
  });

  test("never resends a completed upload even when the client lost the response", async () => {
    let sends = 0;
    await resumeTusBytes(
      30,
      async () => 30,
      async () => {
        sends++;
      },
    );
    expect(sends).toBe(0);
  });

  test("stops after repeated attempts with no acknowledged progress", async () => {
    const sent: number[] = [];
    await expect(
      resumeTusBytes(
        30,
        async () => 12,
        async (offset) => {
          sent.push(offset);
        },
      ),
    ).rejects.toThrow("upload paused");
    expect(sent).toEqual([12, 12, 12]);
  });

  test("rejects invalid or regressing server offsets", async () => {
    await expect(
      resumeTusBytes(
        30,
        async () => 31,
        async () => {},
      ),
    ).rejects.toThrow("progress");
    const offsets = [12, 8];
    await expect(
      resumeTusBytes(
        30,
        async () => offsets.shift()!,
        async () => {},
      ),
    ).rejects.toThrow("went backwards");
  });
});
