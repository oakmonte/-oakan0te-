// What a password change says when Supabase refuses it. Pure, so each case is
// tested (password-errors.test.ts). Before, every failure of the current-
// password check read "doesn't match" -- a rate limit or a dropped signal
// included -- and a refused new password showed Supabase's raw text.

export type AuthErrorLike = { message?: string; status?: number; code?: string } | null;

function rateLimited(e: AuthErrorLike) {
  return (
    e?.status === 429 ||
    e?.code === "over_request_rate_limit" ||
    /rate limit/i.test(e?.message ?? "")
  );
}

function offline(e: AuthErrorLike) {
  return /fetch|network|load failed/i.test(e?.message ?? "") && !e?.status;
}

export function currentPasswordError(e: AuthErrorLike): string {
  if (rateLimited(e)) return "Too many tries. Wait a few minutes, then try again.";
  if (offline(e)) return "Couldn't reach Oakmonte. Check your connection and try again.";
  return "Your current password doesn't match.";
}

export function newPasswordError(e: AuthErrorLike): string {
  if (rateLimited(e)) return "Too many tries. Wait a few minutes, then try again.";
  if (offline(e)) return "Couldn't reach Oakmonte. Check your connection and try again.";
  if (e?.code === "same_password" || /different from the old/i.test(e?.message ?? "")) {
    return "That's your current password. Choose a new one.";
  }
  if (e?.code === "weak_password" || /weak|at least|characters/i.test(e?.message ?? "")) {
    return e?.message || "That password is too easy to guess. Try a longer one.";
  }
  if (
    e?.code === "reauthentication_needed" ||
    e?.code === "session_not_found" ||
    e?.code === "session_missing"
  ) {
    return "For your security, sign in again, then change your password.";
  }
  return e?.message || "Couldn't save your password. Try again.";
}
