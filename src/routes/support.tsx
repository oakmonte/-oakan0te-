import { createFileRoute, Link } from "@tanstack/react-router";
import { CONTACT_EMAIL } from "@/components/legal/legal-facts";
import { SUPPORT_CHAT_ID } from "@/lib/chat/model";

const TITLE = "Oakmonte Support";
const DESCRIPTION = "Contact Oakmonte for help with your account, store, or order.";

export const Route = createFileRoute("/support")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
    ],
  }),
  component: SupportPage,
});

const linkClass = "font-medium text-brand-accent underline underline-offset-4";

function SupportPage() {
  return (
    <div className="min-h-dvh bg-brand-bg text-brand-text">
      <header className="border-b border-brand-text/10 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-16 max-w-3xl items-center px-5 sm:px-8">
          <Link to="/" aria-label="Oakmonte home">
            <img src="/favicon.png" alt="" className="h-8 w-auto" />
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-16">
        <h1 className="font-display text-4xl tracking-tight sm:text-6xl">{TITLE}</h1>
        <p className="mt-4 text-base leading-relaxed text-brand-text/75">{DESCRIPTION}</p>

        <div className="mt-8 divide-y divide-brand-text/10 border-y border-brand-text/10">
          <section className="space-y-2 py-5" aria-labelledby="email-support">
            <h2 id="email-support" className="text-lg font-semibold">
              Email us
            </h2>
            <p className="leading-relaxed text-brand-text/75">
              You can reach us even if you can’t sign in. If you’re asking about an order, include
              your order number.
            </p>
            <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>
              {CONTACT_EMAIL}
            </a>
          </section>

          <section className="space-y-2 py-5" aria-labelledby="in-app-support">
            <h2 id="in-app-support" className="text-lg font-semibold">
              Chat with support
            </h2>
            <p className="leading-relaxed text-brand-text/75">
              Sign in to message Oakmonte directly and see our replies in Messages.
            </p>
            <Link to="/messages/$chatId" params={{ chatId: SUPPORT_CHAT_ID }} className={linkClass}>
              Open Oakmonte Support in Messages
            </Link>
          </section>

          <section className="space-y-2 py-5" aria-labelledby="account-deletion">
            <h2 id="account-deletion" className="text-lg font-semibold">
              Account and data deletion
            </h2>
            <Link to="/data-deletion" className={linkClass}>
              How to delete your account or request data deletion
            </Link>
          </section>
        </div>
      </main>
    </div>
  );
}
