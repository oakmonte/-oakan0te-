import { describe, expect, test } from "bun:test";
import {
  appleAppId,
  buildAppleAppSiteAssociation,
  isValidTeamId,
} from "./apple-app-site-association";

const TEAM = "AB12CD34EF";
const BUNDLE = "store.oakmonte.app";

describe("appleAppId", () => {
  test("joins team id and bundle id with a dot", () => {
    expect(appleAppId(TEAM, BUNDLE)).toBe("AB12CD34EF.store.oakmonte.app");
  });

  test("rejects invalid team ids", () => {
    for (const bad of ["", "ab12cd34ef", "AB12CD34E", "AB12CD34EFG", "AB12-D34EF", " AB12CD34E"]) {
      expect(isValidTeamId(bad)).toBe(false);
      expect(() => appleAppId(bad, BUNDLE)).toThrow();
      expect(() => buildAppleAppSiteAssociation({ teamId: bad, bundleId: BUNDLE })).toThrow();
    }
    expect(isValidTeamId(undefined)).toBe(false);
    expect(isValidTeamId(TEAM)).toBe(true);
  });
});

describe("buildAppleAppSiteAssociation", () => {
  const aasa = buildAppleAppSiteAssociation({ teamId: TEAM, bundleId: BUNDLE });
  const [detail] = aasa.applinks.details;

  test("claims the app id in applinks", () => {
    expect(aasa.applinks.details).toHaveLength(1);
    expect(detail.appIDs).toEqual([`${TEAM}.${BUNDLE}`]);
  });

  test("excludes come before the catch-all, which is last", () => {
    const last = detail.components.at(-1)!;
    expect(last["/"]).toBe("*");
    expect(last.exclude).toBeUndefined();
    const rest = detail.components.slice(0, -1);
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.every((c) => c.exclude === true)).toBe(true);
    expect(rest.map((c) => c["/"])).toEqual(
      expect.arrayContaining(["/api/*", "/.well-known/*", "/auth/*", "/order/*", "/staff*"]),
    );
  });

  test("webcredentials names the same app id", () => {
    expect(aasa.webcredentials.apps).toEqual(detail.appIDs);
  });
});
