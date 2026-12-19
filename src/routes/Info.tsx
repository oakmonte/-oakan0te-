import { createFileRoute, Link } from "@tanstack/react-router";
import { canonicalLink, SHOPPABLE_VIDEOS_SLUG, SITE_DESCRIPTION } from "@/lib/seo";

const TITLE = "What is Oakmonte? Online stores for Nigerian fashion brands";

export const Route = createFileRoute("/Info")({
  head: () => ({
    meta: [
      { name: "theme-color", content: "#ffffff" },
      { title: TITLE },
      { name: "description", content: SITE_DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: SITE_DESCRIPTION },
      { name: "twitter:title", content: TITLE },
    ],
    links: [canonicalLink("/Info")],
  }),
  component: InfoPage,
});

function InfoPage() {
  return (
    <main className="mx-auto min-h-screen max-w-2xl bg-white px-4 py-10 text-neutral-900">
      <Link to="/" className="text-sm font-semibold uppercase tracking-wide text-neutral-500">
        Oakmonte
      </Link>
      <h1 className="mt-4 text-3xl font-extrabold leading-tight">What is Oakmonte?</h1>
      <p className="mt-3 text-lg text-neutral-700">
        Oakmonte helps fashion brands in Nigeria create their own online store. Each seller gets a
        hosted storefront, a product catalogue, a shoppable video feed and a dashboard for orders.
      </p>

      <section className="mt-8">
        <h2 className="text-xl font-bold">How do I sell through videos?</h2>
        <p className="mt-2 leading-relaxed text-neutral-700">
          Post a try-on, styling clip or collection preview and link the items in it. Shoppers can
          browse your feed, tap an item to see its options and check out on your store.
        </p>
        <Link
          to="/learn/$slug"
          params={{ slug: SHOPPABLE_VIDEOS_SLUG }}
          className="mt-2 inline-block underline underline-offset-4"
        >
          Read the shoppable video guide
        </Link>
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-bold">Can I take orders from Instagram or WhatsApp?</h2>
        <p className="mt-2 leading-relaxed text-neutral-700">
          Yes. Put your Oakmonte store link in your Instagram bio or share it on WhatsApp. Customers
          use that link to browse your catalogue, choose available sizes and colours, and order.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-bold">Can buyers message me on my website?</h2>
        <p className="mt-2 leading-relaxed text-neutral-700">
          Yes. Buyers can open Messages on your storefront to ask about sizes, products or an order.
          You can reply from your Oakmonte inbox and keep the conversation on the website.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-bold">How do payments and automated delivery work?</h2>
        <p className="mt-2 leading-relaxed text-neutral-700">
          Buyers pay in Naira through Paystack. For courier orders, Oakmonte shows live delivery
          rates at checkout. When you tap Book courier on the paid order, Oakmonte uses the details
          saved at checkout to arrange pickup. Buyers can follow the shipment from their order page
          when a tracking link is available. You can also arrange delivery yourself.
        </p>
        <Link to="/terms" hash="selling" className="mt-2 inline-block underline underline-offset-4">
          See seller fees
        </Link>
      </section>

      <nav aria-label="Seller resources" className="mt-10 flex flex-wrap items-center gap-4">
        <Link
          to="/set-up-store"
          className="rounded-full bg-neutral-900 px-4 py-2 text-sm font-semibold text-white"
        >
          Create your store
        </Link>
        <Link to="/learn" className="text-sm font-semibold underline underline-offset-4">
          Read the seller guides
        </Link>
      </nav>
    </main>
  );
}
