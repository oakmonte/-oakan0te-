import { createFileRoute, Link } from "@tanstack/react-router";
import { ogImageMeta } from "@/lib/og-image";
import { track } from "@/lib/analytics";
import { LEARN_ARTICLES, canonicalLink } from "@/lib/seo";

const TITLE = "Guides for fashion sellers in Nigeria | Oakmonte";
const DESC =
  "Guides for Nigerian fashion sellers on opening an online store, taking orders from Instagram and creating shoppable videos.";

export const Route = createFileRoute("/learn/")({
  head: () => ({
    meta: [
      { name: "theme-color", content: "#ffffff" },
      { title: TITLE },
      { name: "description", content: DESC },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESC },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      ...ogImageMeta("sellers", "Oakmonte guides for fashion sellers"),
    ],
    links: [canonicalLink("/learn")],
  }),
  component: LearnIndex,
});

function LearnIndex() {
  return (
    <main className="mx-auto min-h-screen max-w-2xl bg-white px-4 py-10 text-neutral-900">
      <Link to="/" className="text-sm font-semibold uppercase tracking-wide text-neutral-500">
        Oakmonte
      </Link>
      <h1 className="mt-2 text-3xl font-extrabold leading-tight">Guides for fashion sellers</h1>
      <p className="mt-3 text-neutral-600">
        Open a fashion store in Nigeria, take orders from Instagram, and help shoppers buy the
        pieces they see in your videos.
      </p>
      <ul className="mt-8 space-y-4">
        {LEARN_ARTICLES.map((a) => (
          <li key={a.slug}>
            <Link
              to="/learn/$slug"
              params={{ slug: a.slug }}
              className="block rounded-2xl border border-neutral-200 p-4 active:bg-neutral-50"
            >
              <h2 className="text-lg font-bold">{a.title}</h2>
              <p className="mt-1 text-sm text-neutral-600">{a.description}</p>
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-10 rounded-2xl bg-neutral-900 p-5 text-white">
        <p className="font-bold">Ready to sell?</p>
        <p className="mt-1 text-sm text-neutral-300">
          Set up your storefront, add your catalogue, and share your shop link.
        </p>
        <Link
          to="/set-up-store"
          onClick={() => track("seller_guide_cta_clicked", { guide: "index" })}
          className="mt-3 inline-block rounded-full bg-white px-4 py-2 text-sm font-semibold text-neutral-900"
        >
          Sell on Oakmonte
        </Link>
      </div>
    </main>
  );
}
