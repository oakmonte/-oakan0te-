import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";
import {
  logStaffAction,
  readJson,
  requireStaff,
  staffError,
  staffJson,
  UUID_RE,
  type StaffRole,
} from "@/lib/staff.server";
import { isStaffLoginEmail, STAFF_NAME_RE, staffLoginEmail } from "@/lib/staff-logins";

// The staff team: who can open /staff, and the one-time links that let each
// of them set their own password. Admins only.
//
// GET    -> every staff_members row with its login and last sign-in.
// POST   {name, role} -> makes <name>@staff.oakmonte.store if it doesn't exist,
//        gives it that role, and returns a one-time "set your password" token
//        (also how a forgotten password is reset). Nothing is emailed: the
//        admin sends the link to the person. Only staff-domain logins can get
//        a link here, so this can never be used to take over a customer's
//        account.
// DELETE ?user_id= -> takes someone off the team (their login stays, but
//        requireStaff refuses it from then on).
export const Route = createFileRoute("/api/staff/team")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        if (auth.staff.role !== "admin") return staffError("Admins only", 403);

        const { data: rows, error } = await supabaseAdmin
          .from("staff_members")
          .select("user_id, role, added_at")
          .order("added_at", { ascending: true });
        if (error) return staffError("Could not load the team", 500);

        const members = await Promise.all(
          (rows ?? []).map(async (row) => {
            const { data } = await supabaseAdmin.auth.admin.getUserById(row.user_id);
            const user = data?.user;
            return {
              user_id: row.user_id,
              role: row.role,
              email: user?.email ?? null,
              staff_login: isStaffLoginEmail(user?.email),
              has_password: user?.user_metadata?.has_password === true,
              last_sign_in_at: user?.last_sign_in_at ?? null,
              is_you: row.user_id === auth.staff.id,
            };
          }),
        );
        return staffJson({ members });
      },

      POST: async ({ request }: { request: Request }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        if (auth.staff.role !== "admin") return staffError("Admins only", 403);

        const body = await readJson(request);
        const name = typeof body?.name === "string" ? body.name.trim().toLowerCase() : "";
        const role: StaffRole = body?.role === "admin" ? "admin" : "support";
        if (!STAFF_NAME_RE.test(name)) {
          return staffError("Use a short name: letters, numbers and dashes, like judah", 400);
        }
        const email = staffLoginEmail(name);

        // Creating an existing login fails harmlessly; the link call below
        // works either way and tells us the account's id.
        const created = await supabaseAdmin.auth.admin.createUser({
          email,
          email_confirm: true,
          user_metadata: { full_name: name.charAt(0).toUpperCase() + name.slice(1), staff: true },
        });
        if (created.error && !/already|registered|exists/i.test(created.error.message)) {
          console.error("staff team: createUser failed", created.error);
          return staffError("Could not create the login", 500);
        }

        const { data, error } = await supabaseAdmin.auth.admin.generateLink({
          type: "recovery",
          email,
        });
        const tokenHash = data?.properties?.hashed_token;
        const userId = data?.user?.id;
        if (error || !tokenHash || !userId || !isStaffLoginEmail(data.user.email)) {
          console.error("staff team: generateLink failed", error);
          return staffError("Could not create a setup link", 500);
        }

        // An admin can't demote themselves here by accident.
        const keepRole = userId === auth.staff.id ? auth.staff.role : role;
        const { error: upsertError } = await supabaseAdmin
          .from("staff_members")
          .upsert({ user_id: userId, role: keepRole }, { onConflict: "user_id" });
        if (upsertError) {
          console.error("staff team: upsert failed", upsertError);
          return staffError("Could not add them to the team", 500);
        }

        await logStaffAction(auth.staff, created.error ? "staff_setup_link" : "staff_added", {
          userId,
          detail: { name, role: keepRole },
        });
        return staffJson({ name, email, role: keepRole, token_hash: tokenHash });
      },

      DELETE: async ({ request }: { request: Request }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;
        if (auth.staff.role !== "admin") return staffError("Admins only", 403);

        const userId = new URL(request.url).searchParams.get("user_id") ?? "";
        if (!UUID_RE.test(userId)) return staffError("Not found", 404);
        if (userId === auth.staff.id) return staffError("You can't remove yourself", 400);

        const { error } = await supabaseAdmin.from("staff_members").delete().eq("user_id", userId);
        if (error) return staffError("Could not remove them", 500);
        await logStaffAction(auth.staff, "staff_removed", { userId });
        return staffJson({ ok: true });
      },
    },
  },
});
