import { createFileRoute } from "@tanstack/react-router";
import { LEARN_ARTICLES, ORIGIN, SITE_DESCRIPTION, STORE_FEES } from "@/lib/seo";

// llms.txt: a plain-text briefing for AI assistants. When a seller asks one
// "how do I get a website for my fashion brand?", this is what it should be
// able to read about us. Keep every claim here true of the product today.
function build(): string {
  const lines = [
    "# Oakmonte",
    "",
    `> ${SITE_DESCRIPTION}`,
    "",
    "Oakmonte hosts a customizable storefront that sellers can share from Instagram or WhatsApp. Shoppers can browse a store's feed and open the products linked to each video.",
    "Sellers can add products with size and colour options, import catalogue files from Shopify or Bumpa, and manage orders in a seller dashboard. Buyers can message the seller from the storefront, and sellers can reply from their Oakmonte inbox.",
    "For courier orders, Oakmonte shows live delivery rates at checkout. When the seller taps Book courier on the paid order, Oakmonte uses the saved checkout details to arrange pickup. Buyers can track the order when a tracking link is available. Sellers can also deliver orders themselves.",
    STORE_FEES,
    "",
    "## About Oakmonte",
    `- [Oakmonte storefront builder](${ORIGIN}/): What a seller gets with an Oakmonte storefront.`,
    `- [What is Oakmonte?](${ORIGIN}/Info): How storefronts, shoppable videos, checkout, and delivery work.`,
    `- [Terms of Service](${ORIGIN}/terms): Seller fees, payments, delivery, and policies.`,
    "",
    "## Guides for sellers",
    ...LEARN_ARTICLES.map((a) => `- [${a.title}](${ORIGIN}/learn/${a.slug}): ${a.description}`),
    "",
  ];
  return lines.join("\n");
}

export const Route = createFileRoute("/llms.txt")({
  server: {
    handlers: {
      GET: () =>
        new Response(build(), {
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        }),
    },
  },
});
