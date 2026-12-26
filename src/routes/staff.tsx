import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  Flag,
  Inbox as InboxIcon,
  MoreHorizontal,
  Search,
  ShieldAlert,
  Store as StorePlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  Avatar,
  buttonClass,
  ErrorNote,
  inputClass,
  secondaryButtonClass,
} from "@/components/staff/staff-ui";
import { needsReply, useStaffInbox } from "@/lib/staff-inbox-store";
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
import { PasswordInput } from "@/components/PasswordInput";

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

type Tab = { to: string; label: string; short: string; icon: LucideIcon; exact: boolean };

const TABS: Tab[] = [
  { to: "/staff", label: "Inbox", short: "Inbox", icon: InboxIcon, exact: true },
  { to: "/staff/users", label: "Lookup", short: "Lookup", icon: Search, exact: false },
  { to: "/staff/new-store", label: "New store", short: "New store", icon: StorePlus, exact: false },
  {
    to: "/staff/disputes",
    label: "Disputes & payouts",
    short: "Disputes",
    icon: ShieldAlert,
    exact: false,
  },
  { to: "/staff/reports", label: "Content reports", short: "Reports", icon: Flag, exact: false },
  { to: "/staff/signals", label: "Signals", short: "Signals", icon: Activity, exact: false },
];
const ADMIN_TABS: Tab[] = [
  { to: "/staff/team", label: "Team", short: "Team", icon: Users, exact: false },
];
// The phone's bottom bar holds the four everyday tabs; the rest sit under More.
const BOTTOM_COUNT = 4;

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
    return <div className="min-h-dvh bg-[#f7f5f0]" aria-busy="true" />;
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

  return <StaffShell me={me} />;
}

function StaffShell({ me }: { me: Me | null }) {
  const { threads } = useStaffInbox();
  const waiting = needsReply(threads).length;
  const path = useRouterState({ select: (r) => r.location.pathname });
  const [more, setMore] = useState(false);
  const tabs = me?.role === "admin" ? [...TABS, ...ADMIN_TABS] : TABS;
  const bottom = tabs.slice(0, BOTTOM_COUNT);
  const rest = tabs.slice(BOTTOM_COUNT);
  const isActive = (t: Tab) => (t.exact ? path === t.to : path.startsWith(t.to));
  const who = me?.email?.split("@")[0] ?? "";
  const signOutNow = () => void signOut().then(() => window.location.assign("/staff"));

  // Close the More sheet whenever the page changes.
  useEffect(() => setMore(false), [path]);

  const badge = (t: Tab) =>
    t.to === "/staff" && waiting > 0 ? (
      <span className="rounded-full bg-red-600 px-1.5 text-[11px] font-semibold leading-[18px] text-white">
        {waiting > 99 ? "99+" : waiting}
      </span>
    ) : null;

  return (
    <div className="min-h-dvh bg-[#f7f5f0] text-stone-900">
      <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-[#f7f5f0]/90 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-6 px-4">
          <Link to="/staff" className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-900 text-[13px] font-bold text-white">
              O
            </span>
            <span className="text-[15px] font-semibold tracking-tight">Oakmonte staff</span>
          </Link>
          <nav className="hidden items-center gap-1 md:flex" aria-label="Staff sections">
            {tabs.map((t) => (
              <Link
                key={t.to}
                to={t.to}
                activeOptions={{ exact: t.exact }}
                className={`flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm transition ${isActive(t) ? "bg-emerald-900 font-medium text-white" : "text-stone-600 hover:bg-stone-200/60"}`}
              >
                {t.label}
                {badge(t)}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-right text-xs leading-tight text-stone-500 sm:block">
              <span className="block font-medium text-stone-800">{who}</span>
              {me?.role}
            </span>
            <Avatar seed={who} label={who} size="sm" />
            <button
              type="button"
              onClick={signOutNow}
              className="hidden rounded-full px-3 py-1.5 text-xs text-stone-500 hover:bg-stone-200/60 md:block"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-5 md:pb-10 md:pt-8">
        <Outlet />
      </main>

      {/* Phone: the everyday tabs under the thumb. */}
      <nav
        aria-label="Staff sections"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-stone-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-5">
          {bottom.map((t) => {
            const Icon = t.icon;
            const on = isActive(t);
            return (
              <Link
                key={t.to}
                to={t.to}
                className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] ${on ? "font-semibold text-emerald-900" : "text-stone-500"}`}
              >
                <span className="relative">
                  <Icon className="h-[22px] w-[22px]" strokeWidth={on ? 2.25 : 1.75} />
                  {t.to === "/staff" && waiting > 0 ? (
                    <span className="absolute -right-2.5 -top-1.5 rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-4 text-white">
                      {waiting > 99 ? "99+" : waiting}
                    </span>
                  ) : null}
                </span>
                {t.short}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMore((v) => !v)}
            aria-expanded={more}
            className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] ${more || rest.some(isActive) ? "font-semibold text-emerald-900" : "text-stone-500"}`}
          >
            <MoreHorizontal className="h-[22px] w-[22px]" strokeWidth={1.75} />
            More
          </button>
        </div>
      </nav>

      {more ? (
        <div className="fixed inset-0 z-30 md:hidden" onClick={() => setMore(false)}>
          <div className="absolute inset-0 bg-stone-900/30" />
          <div
            className="absolute inset-x-0 bottom-0 rounded-t-3xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-stone-300" />
            <p className="px-2 pb-2 text-xs text-stone-500">
              Signed in as <strong className="text-stone-800">{who}</strong> · {me?.role}
            </p>
            <ul className="space-y-1">
              {rest.map((t) => {
                const Icon = t.icon;
                return (
                  <li key={t.to}>
                    <Link
                      to={t.to}
                      className="flex min-h-12 items-center gap-3 rounded-xl px-3 text-[15px] active:bg-stone-100"
                    >
                      <Icon className="h-5 w-5 text-stone-500" />
                      {t.label}
                    </Link>
                  </li>
                );
              })}
              <li>
                <button
                  type="button"
                  onClick={signOutNow}
                  className="flex min-h-12 w-full items-center rounded-xl px-3 text-left text-[15px] text-stone-600 active:bg-stone-100"
                >
                  Sign out
                </button>
              </li>
            </ul>
          </div>
        </div>
      ) : null}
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
    <div className="flex min-h-dvh items-center justify-center bg-[#f7f5f0] px-5 text-stone-900">
      <form
        onSubmit={submit}
        className="w-full max-w-sm space-y-3 rounded-3xl border border-stone-200 bg-white p-6 shadow-sm"
      >
        <div className="flex items-center gap-2.5 pb-1">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-emerald-900 text-base font-bold text-white">
            O
          </span>
          <h1 className="text-lg font-semibold tracking-tight">Oakmonte staff</h1>
        </div>
        {signedInAs ? (
          <p className="text-sm text-stone-600">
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
        <PasswordInput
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
        <p className="text-xs text-stone-500">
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
      <div className="flex flex-col items-stretch gap-1 border-t border-stone-200 pt-3">
        <button
          type="button"
          onClick={() => void google()}
          className={`${secondaryButtonClass} w-full`}
        >
          Continue with Google
        </button>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full py-2 text-sm text-stone-600 underline"
        >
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
    <div className="space-y-2 border-t border-stone-200 pt-3">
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
    <div className="flex min-h-dvh items-center justify-center bg-[#f7f5f0] px-5 text-stone-900">
      <form
        onSubmit={submit}
        className="w-full max-w-sm space-y-3 rounded-3xl border border-stone-200 bg-white p-6 shadow-sm"
      >
        <h1 className="text-lg font-semibold">Oakmonte staff preview</h1>
        <p className="text-sm text-stone-600">Sample data only. Enter the preview password.</p>
        <PasswordInput
          autoFocus
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-lg border border-stone-300 px-3 py-2 text-base focus:border-stone-900 focus:outline-none"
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
          className="w-full rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? "Checking…" : "Open"}
        </button>
      </form>
    </div>
  );
}
