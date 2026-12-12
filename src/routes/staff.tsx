import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { buttonClass, ErrorNote, inputClass } from "@/components/staff/staff-ui";
import { useSession } from "@/hooks/use-session";
import {
  sendEmailCode,
  signInWithGoogle,
  signInWithPassword,
  signOut,
  verifyEmailCode,
} from "@/lib/auth";
import { staffLoginEmail } from "@/lib/staff-logins";
import { isStaffDemo, StaffApiError, staffApi, unlockStaffDemo } from "@/lib/staff-api";

// The staff back-office shell. Whether to show it is decided by
// /api/staff/me, which checks public.staff_members server-side -- but that
// answer only decides what this layout RENDERS. The real gate is that every
// /api/staff/* handler runs requireStaff() itself; nothing here is trusted.
export const Route = createFileRoute("/staff")({
  head: () => ({
    meta: [{ title: "Staff — Oakmonte" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: StaffLayout,
});

type Me = { email: string | null; role: "admin" | "support" };

const TABS = [
  { to: "/staff", label: "Inbox", exact: true },
  { to: "/staff/users", label: "Lookup", exact: false },
  { to: "/staff/disputes", label: "Disputes & payouts", exact: false },
  { to: "/staff/signals", label: "Signals", exact: false },
  { to: "/staff/new-store", label: "New store", exact: false },
] as const;
const ADMIN_TABS = [{ to: "/staff/team", label: "Team", exact: false }] as const;

function StaffLayout() {
  const { session, loading } = useSession();
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<"checking" | "ok" | "signin" | "locked">("checking");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (loading) return;
    if (!session && !isStaffDemo()) {
      setState("signin");
      return;
    }
    let cancelled = false;
    staffApi<Me>("/api/staff/me")
      .then((data) => {
        if (cancelled) return;
        setMe(data);
        setState("ok");
      })
      .catch((err) => {
        if (cancelled) return;
        // The sample-data preview answers 401 until its password is entered.
        const locked = isStaffDemo() && err instanceof StaffApiError && err.status === 401;
        setState(locked ? "locked" : "signin");
      });
    return () => {
      cancelled = true;
    };
  }, [loading, session, attempt]);

  if (state === "checking") {
    return <div className="min-h-dvh bg-neutral-50" aria-busy="true" />;
  }

  if (state === "locked") {
    return (
      <DemoPassword
        onUnlocked={() => {
          setState("checking");
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  if (state === "signin") {
    return (
      <StaffSignIn
        signedInAs={session?.user?.email ?? null}
        onSignedIn={() => {
          setState("checking");
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  const tabs = me?.role === "admin" ? [...TABS, ...ADMIN_TABS] : TABS;

  return (
    <div className="min-h-dvh bg-neutral-50 text-neutral-900">
      <header className="sticky top-0 z-10 border-b border-neutral-200 bg-white pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-5xl items-center gap-4 px-4 py-3">
          <span className="text-sm font-semibold">Oakmonte staff</span>
          <nav className="flex gap-1 overflow-x-auto">
            {tabs.map((tab) => (
              <Link
                key={tab.to}
                to={tab.to}
                activeOptions={{ exact: tab.exact }}
                className="whitespace-nowrap rounded-md px-3 py-1.5 text-sm text-neutral-600"
                activeProps={{ className: "bg-neutral-900 text-white" }}
              >
                {tab.label}
              </Link>
            ))}
          </nav>
          <span className="ml-auto hidden truncate text-xs text-neutral-500 sm:block">
            {me?.email?.split("@")[0]} · {me?.role}
          </span>
          <button
            type="button"
            onClick={() => void signOut().then(() => window.location.assign("/staff"))}
            className="ml-auto shrink-0 text-xs text-neutral-500 underline sm:ml-0"
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <Outlet />
      </main>
    </div>
  );
}

/** Staff sign-in: a name ("judah") and that person's own password. The name
 *  maps to <name>@staff.oakmonte.store (see staff-logins.ts); a full email
 *  also works, for an admin's own account. Being signed in proves nothing by
 *  itself -- /api/staff/me still has to find a staff_members row. */
function StaffSignIn({
  signedInAs,
  onSignedIn,
}: {
  signedInAs: string | null;
  onSignedIn: () => void;
}) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !password || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (signedInAs) await signOut();
      const { error: signInError } = await signInWithPassword(staffLoginEmail(name), password);
      if (signInError) {
        setError("That name and password don't match.");
        return;
      }
      onSignedIn();
    } catch {
      setError("Couldn't sign in. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-neutral-50 px-6 text-neutral-900">
      <form
        onSubmit={submit}
        className="w-full max-w-sm space-y-3 rounded-xl border border-neutral-200 bg-white p-6"
      >
        <h1 className="text-lg font-semibold">Oakmonte staff</h1>
        {signedInAs ? (
          <p className="text-sm text-neutral-600">
            <strong>{signedInAs}</strong> isn't a staff login. Signing in below signs it out of this
            browser.
          </p>
        ) : null}
        <input
          autoFocus
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="username"
          placeholder="Your name, e.g. judah"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputClass}
          aria-label="Name"
        />
        <input
          type="password"
          autoComplete="current-password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputClass}
          aria-label="Password"
        />
        <ErrorNote>{error}</ErrorNote>
        <button
          type="submit"
          disabled={busy || !name.trim() || !password}
          className={`${buttonClass} w-full`}
        >
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <EmailCodeSignIn onSignedIn={onSignedIn} />
        <p className="text-xs text-neutral-500">
          No password yet? Ask an admin for your setup link.{" "}
          <Link to="/" className="underline">
            Oakmonte home
          </Link>
        </p>
      </form>
    </div>
  );
}

/** For a staff account that signs in with an email rather than a staff name
 *  and password (an admin's own Oakmonte account): a code is emailed, and
 *  typing it signs in. Never creates an account; /api/staff/me still decides
 *  whether the account is staff. */
function EmailCodeSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const google = async () => {
    try {
      localStorage.setItem("oak-staff-return", "1");
    } catch {
      // Without storage it still signs in; you just land on the home page.
    }
    const { error: googleError } = await signInWithGoogle();
    if (googleError) setError("Couldn't start Google sign-in.");
  };

  if (!open) {
    return (
      <div className="flex flex-col items-start gap-2">
        <button type="button" onClick={() => void google()} className="text-sm underline">
          Continue with Google
        </button>
        <button type="button" onClick={() => setOpen(true)} className="text-sm underline">
          Sign in with an email code instead
        </button>
        <ErrorNote>{error}</ErrorNote>
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (!sent) {
        const { error: sendError } = await sendEmailCode(email.trim().toLowerCase(), {
          createUser: false,
        });
        if (sendError) setError("Couldn't send a code to that email.");
        else setSent(true);
      } else {
        const { error: verifyError } = await verifyEmailCode(
          email.trim().toLowerCase(),
          code.trim(),
        );
        if (verifyError) setError("That code isn't right, or it has expired.");
        else onSignedIn();
      }
    } catch {
      setError("Couldn't reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 border-t border-neutral-200 pt-3">
      <input
        type="email"
        autoComplete="email"
        placeholder="Your Oakmonte email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        disabled={sent}
        className={inputClass}
        aria-label="Email"
      />
      {sent ? (
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          placeholder="Code from the email"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className={inputClass}
          aria-label="Email code"
        />
      ) : null}
      <ErrorNote>{error}</ErrorNote>
      <button
        type="button"
        onClick={(e) => void submit(e as unknown as FormEvent)}
        disabled={busy || !email.trim() || (sent && !code.trim())}
        className={`${buttonClass} w-full`}
      >
        {busy ? "Please wait…" : sent ? "Sign in" : "Email me a code"}
      </button>
    </div>
  );
}

/** The password screen for the sample-data preview (see api.staff-demo.$.ts).
 *  The password is checked on the server, which sets an HttpOnly cookie. */
function DemoPassword({ onUnlocked }: { onUnlocked: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (await unlockStaffDemo(password)) onUnlocked();
      else setError("That password isn't right.");
    } catch {
      setError("Couldn't check the password. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-neutral-50 px-6 text-neutral-900">
      <form
        onSubmit={submit}
        className="w-full max-w-sm space-y-3 rounded-xl border border-neutral-200 bg-white p-6"
      >
        <h1 className="text-lg font-semibold">Oakmonte staff preview</h1>
        <p className="text-sm text-neutral-600">Sample data only. Enter the preview password.</p>
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-base focus:border-neutral-900 focus:outline-none"
          aria-label="Preview password"
        />
        {error ? (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={busy || !password}
          className="w-full rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? "Checking…" : "Open"}
        </button>
      </form>
    </div>
  );
}
