import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { buttonClass, ErrorNote, inputClass } from "@/components/staff/staff-ui";
import { setAccountPassword } from "@/lib/auth";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { STAFF_PASSWORD_MIN } from "@/lib/staff-logins";
import { PasswordInput } from "@/components/PasswordInput";

// Where a staff "set your password" link lands (made in /staff/team). Trades
// the one-time token in the URL fragment for that staff login's session, has
// the person choose their own password, then opens /staff.
//
// Outside the /staff layout: nobody is a signed-in staff member yet here.
export const Route = createFileRoute("/staff-setup")({
  head: () => ({
    meta: [{ title: "Set your password — Oakmonte staff" }, { name: "robots", content: "noindex" }],
  }),
  component: StaffSetup,
});

let tokenOnce: string | null | undefined;

function StaffSetup() {
  const navigate = useNavigate();
  const [stage, setStage] = useState<"checking" | "signed-in-elsewhere" | "ready" | "bad">(
    "checking",
  );
  const [email, setEmail] = useState<string | null>(null);
  // Uncontrolled, read at submit: iOS Safari's "Suggest Strong Password" fills
  // the fields without React's onChange ever firing (as in create-password).
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const exchange = async () => {
    const tokenHash = tokenOnce;
    if (!tokenHash) {
      setStage("bad");
      return;
    }
    const { data, error: verifyError } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: "recovery",
    });
    tokenOnce = null; // single-use either way
    if (verifyError || !data.session) {
      setStage("bad");
      return;
    }
    setEmail(data.session.user.email ?? null);
    setStage("ready");
  };

  useEffect(() => {
    // Read once per page load: the fragment is cleared straight away so the
    // token doesn't sit in the address bar or history.
    if (tokenOnce === undefined) {
      tokenOnce = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("t");
      window.history.replaceState(null, "", window.location.pathname);
    }
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      // Using the link replaces whoever is signed in here; say so first.
      if (data.session) {
        setEmail(data.session.user.email ?? null);
        setStage("signed-in-elsewhere");
        return;
      }
      await exchange();
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const password = passwordRef.current?.value ?? "";
    const confirm = confirmRef.current?.value ?? "";
    if (password.length < STAFF_PASSWORD_MIN) {
      setError(`Use at least ${STAFF_PASSWORD_MIN} characters.`);
      return;
    }
    if (password !== confirm) {
      setError("The two passwords don't match.");
      return;
    }
    setBusy(true);
    setError(null);
    const { error: saveError } = await setAccountPassword(password);
    setBusy(false);
    if (saveError) {
      setError(saveError.message || "Couldn't save the password. Try again.");
      return;
    }
    navigate({ to: "/staff", replace: true });
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-stone-50 px-6 text-stone-900">
      <div className="w-full max-w-sm space-y-3 rounded-xl border border-stone-200 bg-white p-6">
        <h1 className="text-lg font-semibold">Oakmonte staff</h1>

        {stage === "checking" ? (
          <p className="text-sm text-stone-600">Checking your link…</p>
        ) : null}

        {stage === "bad" ? (
          <p className="text-sm text-stone-600">
            This link has already been used or has expired. Ask an admin for a new one.
          </p>
        ) : null}

        {stage === "signed-in-elsewhere" ? (
          <>
            <p className="text-sm text-stone-600">
              You're signed in here as <strong>{email}</strong>. Continuing signs that account out
              of this browser and sets up your staff login instead.
            </p>
            <button
              type="button"
              className={`${buttonClass} w-full`}
              onClick={async () => {
                setStage("checking");
                await supabase.auth.signOut({ scope: "local" });
                await exchange();
              }}
            >
              Continue
            </button>
          </>
        ) : null}

        {stage === "ready" ? (
          <form onSubmit={save} className="space-y-3">
            <p className="text-sm text-stone-600">
              Choose your password. You'll sign in with your name
              {email ? (
                <>
                  {" "}
                  (<strong>{email.split("@")[0]}</strong>)
                </>
              ) : null}{" "}
              and this password.
            </p>
            {/* Lets password managers save it against the right username. */}
            {/* Not type="hidden": password managers skip hidden fields. */}
            <input
              type="text"
              autoComplete="username"
              value={email ?? ""}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              className="sr-only"
            />
            <PasswordInput
              autoFocus
              autoComplete="new-password"
              placeholder="New password"
              ref={passwordRef}
              className={inputClass}
              aria-label="New password"
            />
            <PasswordInput
              autoComplete="new-password"
              placeholder="Type it again"
              ref={confirmRef}
              className={inputClass}
              aria-label="Confirm password"
            />
            <ErrorNote>{error}</ErrorNote>
            <button type="submit" disabled={busy} className={`${buttonClass} w-full`}>
              {busy ? "Saving…" : "Save and open the staff site"}
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
