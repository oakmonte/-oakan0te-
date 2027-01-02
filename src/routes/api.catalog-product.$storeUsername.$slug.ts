import { createFileRoute } from "@tanstack/react-router";
import { STOREFRONT_CACHE_CONTROL } from "@/lib/storefront-data";

// In-app navigation uses the same public reads as a direct, server-rendered visit.
export const Route = createFileRoute("/api/catalog-product/$storeUsername/$slug")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const { loadPublicProduct } = await import("@/lib/public-product.server");
        try {
          const product = await loadPublicProduct(
            params.storeUsername,
            params.slug,
            new URL(request.url).hostname,
          );
          return Response.json(product, {
            status: product ? 200 : 404,
            headers: {
              "Cache-Control": product?.canonicalReady ? STOREFRONT_CACHE_CONTROL : "no-store",
            },
          });
        } catch (error) {
          console.error("api/catalog-product:", error);
          return Response.json(
            { error: "Couldn't load this product" },
            {
              status: 500,
              headers: { "Cache-Control": "no-store" },
            },
          );
        }
      },
    },
  },
});
