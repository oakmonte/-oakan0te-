import type { ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronDown, Mail, MessageCircle } from "lucide-react";
import { CONTACT_EMAIL } from "@/components/legal/legal-facts";
import { SUPPORT_CHAT_ID } from "@/lib/chat/model";

const TITLE = "Oakmonte Support";
const DESCRIPTION = "Get help with orders, your account, or running a store on Oakmonte.";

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

const linkClass = "font-medium underline underline-offset-4 hover:text-brand-accent";
const contactClass =
  "flex items-start gap-3 rounded-xl border border-brand-text/15 p-4 hover:border-brand-text/40";

function SupportQuestion({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group border-b border-brand-text/10">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 rounded-sm py-3 font-medium [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 text-brand-text/60 group-open:rotate-180"
        />
      </summary>
      <div className="space-y-3 pb-4 text-[15px] leading-relaxed text-brand-text/80">
        {children}
      </div>
    </details>
  );
}

function SupportPage() {
  return (
    <div className="min-h-dvh bg-brand-bg text-brand-text">
      <header className="border-b border-brand-text/10 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-16 max-w-3xl items-center px-5 sm:px-8">
          <Link to="/" aria-label="Oakmonte home" className="flex h-11 items-center rounded-sm">
            <img src="/favicon.png" alt="" className="h-8 w-auto" />
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-16">
        <h1 className="font-display text-4xl tracking-tight sm:text-6xl">{TITLE}</h1>
        <p className="mt-4 leading-relaxed text-brand-text/80">{DESCRIPTION}</p>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <a href={`mailto:${CONTACT_EMAIL}`} className={contactClass}>
            <Mail aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            <span className="min-w-0">
              <span className="block font-semibold">Email support</span>
              <span className="block break-words text-sm text-brand-text/75">{CONTACT_EMAIL}</span>
            </span>
          </a>
          <Link
            to="/messages/$chatId"
            params={{ chatId: SUPPORT_CHAT_ID }}
            className={contactClass}
          >
            <MessageCircle aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
            <span>
              <span className="block font-semibold">Chat with support</span>
              <span className="block text-sm text-brand-text/75">Sign in to use Messages</span>
            </span>
          </Link>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-brand-text/75">
          For order help, include your order number and a short description of what happened.
        </p>

        <section className="mt-10" aria-labelledby="orders-help">
          <h2 id="orders-help" className="border-b border-brand-text/15 pb-3 text-xl font-semibold">
            Orders and delivery
          </h2>
          <SupportQuestion title="Where do I find my order?">
            <p>
              Sign in with the account you used to buy the item. Open the seller’s storefront, then
              go to <strong>Messages → Orders</strong>. Open the order to see payment and delivery
              updates.
            </p>
          </SupportQuestion>
          <SupportQuestion title="What if I was charged and my order still shows as unpaid?">
            <p>
              Check the order status before paying again. If it still shows as unpaid, contact
              support with the order number and when you paid.
            </p>
          </SupportQuestion>
          <SupportQuestion title="How do I get help with a delivery or an item I received?">
            <p>
              Open the order and tap <strong>Report a problem</strong> when available. You can also
              message the seller from their storefront or contact Oakmonte support above. Share your
              delivery code only once you have the package.
            </p>
          </SupportQuestion>
        </section>

        <section className="mt-10" aria-labelledby="account-help">
          <h2
            id="account-help"
            className="border-b border-brand-text/15 pb-3 text-xl font-semibold"
          >
            Account and privacy
          </h2>
          <SupportQuestion title="What if I can’t sign in?">
            <p>
              Use the same sign-in method and account you used before. For an email code, check Spam
              and Updates and use the most recent code you received. Email support if you still
              can’t get in.
            </p>
            <Link to="/sign-in" className={linkClass}>
              Go to sign in
            </Link>
          </SupportQuestion>
          <SupportQuestion title="How do I delete my account or request data deletion?">
            <p>
              Open Settings while signed in to delete your account. The deletion instructions
              explain how to request help if you can’t access your account.
            </p>
            <Link to="/data-deletion" className={linkClass}>
              Read the account and data deletion instructions
            </Link>
          </SupportQuestion>
        </section>

        <section className="mt-10" aria-labelledby="seller-help">
          <h2 id="seller-help" className="border-b border-brand-text/15 pb-3 text-xl font-semibold">
            Running a store
          </h2>
          <SupportQuestion title="Why isn’t my product showing on my storefront?">
            <p>
              Open Products in your store dashboard. Find the item, check its listing status, and
              publish it if it’s still a draft. Check the storefront to see what buyers see.
            </p>
            <Link to="/store/products" className={linkClass}>
              Open store products
            </Link>
          </SupportQuestion>
          <SupportQuestion title="Where do I manage orders from my buyers?">
            <p>
              Open Orders in your store dashboard. Select an order to see the items, payment status,
              and delivery actions available for that order.
            </p>
            <Link to="/store/orders" className={linkClass}>
              Open store orders
            </Link>
          </SupportQuestion>
        </section>

        <section className="mt-10" aria-labelledby="report-help">
          <h2 id="report-help" className="border-b border-brand-text/15 pb-3 text-xl font-semibold">
            Reporting content
          </h2>
          <SupportQuestion title="How do I report a post, product, or store?">
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong>Post.</strong> Open the post’s share menu and choose Report post.
              </li>
              <li>
                <strong>Product.</strong> Open the product page and choose Report product.
              </li>
              <li>
                <strong>Store.</strong> Open the storefront and use the flag icon to report it.
              </li>
            </ul>
            <p>Choose a reason and add any details that will help Oakmonte review the report.</p>
          </SupportQuestion>
        </section>

        <footer className="mt-10 flex flex-wrap gap-x-5 gap-y-3 text-sm text-brand-text/80">
          <Link to="/privacy" className={linkClass}>
            Privacy policy
          </Link>
          <Link to="/terms" className={linkClass}>
            Terms of service
          </Link>
          <Link to="/data-deletion" className={linkClass}>
            Account and data deletion
          </Link>
        </footer>
      </main>
    </div>
  );
}
