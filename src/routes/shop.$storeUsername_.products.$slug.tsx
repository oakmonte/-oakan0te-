import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { ChevronLeft, ShoppingBag } from "lucide-react";
import type { PublicProduct } from "@/lib/public-product.server";
import { jsonLdScript } from "@/lib/seo";
import { plainLine, shareMeta } from "@/lib/share-meta";
import { STOREFRONT_CACHE_CONTROL } from "@/lib/storefront-data";

const getProduct = createIsomorphicFn()
  .server(async (storeUsername: string, slug: string): Promise<PublicProduct | null> => {
    const { loadPublicProduct } = await import("@/lib/public-product.server");
    const hostname = new URL(getRequest().url).hostname;
    const product = await loadPublicProduct(storeUsername, slug, hostname);
    setResponseHeader(
      "Cache-Control",
      product?.canonicalReady ? STOREFRONT_CACHE_CONTROL : "no-store",
    );
    return product;
  })
  .client(async (storeUsername: string, slug: string): Promise<PublicProduct | null> => {
    const response = await fetch(
      "/api/catalog-product/" + encodeURIComponent(storeUsername) + "/" + encodeURIComponent(slug),
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Couldn't load this product (" + response.status + ")");
    return (await response.json()) as PublicProduct;
  });

const currency = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" });

function productJsonLd(product: PublicProduct) {
  return jsonLdScript({
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    ...(product.canonicalReady && { url: product.url }),
    ...(product.description && { description: product.description }),
    ...(product.photos.length && { image: product.photos }),
    ...(product.price !== null && {
      offers: {
        "@type": "Offer",
        price: product.price,
        priceCurrency: "NGN",
        availability: product.inStock
          ? "https://schema.org/InStock"
          : "https://schema.org/OutOfStock",
        ...(product.canonicalReady && { url: product.url }),
      },
    }),
  });
}

export const Route = createFileRoute("/shop/$storeUsername_/products/$slug")({
  loader: async ({ params }) => {
    const product = await getProduct(params.storeUsername, params.slug);
    if (!product) throw notFound();
    if (params.slug !== product.slug) {
      // With an unconfirmed connected domain, correct the slug on the current host.
      if (!product.canonicalReady) {
        throw redirect({
          to: "/shop/$storeUsername/products/$slug",
          params: { ...params, slug: product.slug },
        });
      }
      throw redirect({ href: product.url, statusCode: 301 });
    }
    return product;
  },
  head: ({ loaderData: product }) => {
    if (!product) return { meta: [{ title: "Product unavailable — Oakmonte" }] };
    return {
      meta: [
        { title: product.title + " — " + product.storeName },
        ...shareMeta({
          title: product.title,
          description: plainLine(product.description) || "Shop from " + product.storeName + ".",
          url: product.url,
          image: product.photos[0] ?? null,
          price: product.price,
        }),
      ],
      links: product.canonicalReady ? [{ rel: "canonical", href: product.url }] : [],
      scripts: [productJsonLd(product)],
    };
  },
  component: ProductPage,
  notFoundComponent: () => (
    <main className="mx-auto max-w-xl px-6 py-24 text-center">
      <h1 className="text-2xl font-bold">This product is unavailable</h1>
      <p className="mt-2 opacity-70">Check the link and try again.</p>
    </main>
  ),
});

function ProductPage() {
  const product = Route.useLoaderData();
  const { storeUsername } = Route.useParams();
  return (
    <div className="min-h-dvh bg-white text-neutral-950">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <Link
          to="/shop/$storeUsername"
          params={{ storeUsername }}
          className="inline-flex items-center gap-2 font-semibold"
        >
          <ChevronLeft size={20} aria-hidden="true" />
          {product.storeName}
        </Link>
        <Link
          to="/cart"
          className="inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold"
        >
          <ShoppingBag size={17} aria-hidden="true" />
          Cart
        </Link>
      </header>
      <main className="mx-auto grid max-w-6xl gap-8 px-5 pb-16 sm:px-8 md:grid-cols-2 md:pt-6">
        <div className="grid gap-2 sm:grid-cols-2">
          {product.photos.map((photo, index) => (
            <img
              key={photo}
              src={photo}
              alt={index === 0 ? product.title : ""}
              loading={index === 0 ? "eager" : "lazy"}
              className={
                "aspect-[4/5] w-full rounded-xl bg-neutral-100 object-cover " +
                (index === 0 ? "sm:col-span-2" : "")
              }
            />
          ))}
        </div>
        <section className="self-start md:py-5">
          <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">{product.title}</h1>
          {product.price !== null && (
            <p className="mt-4 text-xl font-semibold">
              {product.priceVaries ? "From " : ""}
              {currency.format(product.price)}
            </p>
          )}
          <p className="mt-3 text-sm font-medium text-neutral-600">
            {product.drop
              ? "Available when " + product.drop + " opens"
              : product.inStock
                ? "In stock"
                : product.price === null
                  ? "Unavailable"
                  : "Sold out"}
          </p>
          {product.inStock && (
            <Link
              to="/checkout/$productId"
              params={{ productId: product.id }}
              className="mt-5 inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-neutral-950 px-6 font-semibold text-white sm:w-auto"
            >
              Buy now
            </Link>
          )}
          {product.description && (
            <p className="mt-7 max-w-prose leading-relaxed text-neutral-700">
              {product.description}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
