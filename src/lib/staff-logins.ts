// Staff logins are ordinary Supabase email/password accounts on a domain only
// staff use, so a staff member signs in with just their name ("judah") and
// their own password. Nothing is ever emailed to these addresses: an admin
// makes a one-time "set your password" link in /staff/team and sends it to
// the person directly.
//
// Shared by the client (sign-in form) and the server (api.staff.team).

export const STAFF_EMAIL_DOMAIN = "staff.oakmonte.store";

/** Lowercase letters, digits and dashes; starts with a letter. */
export const STAFF_NAME_RE = /^[a-z][a-z0-9-]{1,23}$/;

/** "Judah" -> "judah@staff.oakmonte.store". A full email is kept as typed, so
 *  an admin can still sign in here with their own account. */
export function staffLoginEmail(nameOrEmail: string): string {
  const v = nameOrEmail.trim().toLowerCase();
  return v.includes("@") ? v : `${v}@${STAFF_EMAIL_DOMAIN}`;
}

export function isStaffLoginEmail(email: string | null | undefined): boolean {
  return !!email && email.toLowerCase().endsWith(`@${STAFF_EMAIL_DOMAIN}`);
}

/** Minimum length for a staff password (they open real customer data). */
export const STAFF_PASSWORD_MIN = 10;
