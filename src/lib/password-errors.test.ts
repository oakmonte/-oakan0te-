import { describe, expect, test } from "bun:test";
import { currentPasswordError, newPasswordError } from "./password-errors";

describe("current password check", () => {
  test("a wrong password says so", () => {
    expect(currentPasswordError({ message: "Invalid login credentials", status: 400 })).toBe(
      "Your current password doesn't match.",
    );
  });
  test("a rate limit isn't read as a wrong password", () => {
    expect(currentPasswordError({ message: "x", status: 429 })).toMatch(/Too many tries/);
    expect(currentPasswordError({ message: "Email rate limit exceeded" })).toMatch(
      /Too many tries/,
    );
  });
  test("a dropped connection isn't either", () => {
    expect(currentPasswordError({ message: "Failed to fetch" })).toMatch(/connection/);
    expect(currentPasswordError({ message: "Load failed" })).toMatch(/connection/);
  });
});

describe("new password", () => {
  test("the same password as now", () => {
    expect(
      newPasswordError({
        code: "same_password",
        message: "New password should be different from the old password.",
      }),
    ).toMatch(/current password/);
  });
  test("a weak one keeps Supabase's reason", () => {
    expect(
      newPasswordError({
        code: "weak_password",
        message: "Password should be at least 8 characters.",
      }),
    ).toBe("Password should be at least 8 characters.");
  });
  test("a stale session asks to sign in again", () => {
    expect(newPasswordError({ code: "reauthentication_needed", message: "x" })).toMatch(
      /sign in again/,
    );
    expect(newPasswordError({ code: "session_not_found", message: "x" })).toMatch(/sign in again/);
  });
  test("rate limit and offline", () => {
    expect(newPasswordError({ status: 429, message: "x" })).toMatch(/Too many/);
    expect(
      newPasswordError({ message: "NetworkError when attempting to fetch resource." }),
    ).toMatch(/connection/);
  });
  test("anything else shows its message, or a plain fallback", () => {
    expect(newPasswordError({ message: "Something odd" })).toBe("Something odd");
    expect(newPasswordError(null)).toMatch(/Couldn't save/);
  });
});
