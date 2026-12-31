// Shopify Admin GraphQL client.
//
// GraphQL rather than REST, for one specific reason: REST returns product and
// variant ids as bare JSON numbers, and `JSON.parse` silently rounds anything
// past 2^53 - 1. Shopify's ids are short enough today that they survive, but
// "short enough today" is not a property you want your reconciliation key to
// depend on — a rounded id imports fine, looks right, and then fails to match
// on the next sync, producing duplicates instead of updates. GraphQL returns
// `gid://shopify/Product/123` strings, so the question never arises.
//
// See the platform-import-contract skill, "External ids are strings. Always."

import { log } from "../lib/logger.js";

// Pinned, not "latest". An unpinned version silently changes field
// availability under a worker nobody redeployed.
export const SHOPIFY_API_VERSION = "2024-10";

// Shopify rejects any single query whose REQUESTED cost exceeds 1,000 points
// (MAX_COST_EXCEEDED), before running it. Requested cost multiplies through
// nested connections: products(first) x variants(first) x the objects on each
// variant. The old 25 products x 100 variants asked for roughly 18,000, so
// every import failed on the first call, however small the store.
//
// So the first page stays small (3 products, 20 variants each: ~600-800 even if
// a variant costs 12), and any product with more variants than fit is topped up
// by its own follow-up query. Keep these in step if fields are added to
// VARIANT_FIELDS -- each extra object per variant is multiplied by both.
const PRODUCTS_PER_PAGE = 3;
const VARIANTS_FIRST_PAGE = 20;
const VARIANTS_PER_FOLLOWUP = 40;

const VARIANT_FIELDS = `
  id
  title
  sku
  barcode
  price
  compareAtPrice
  inventoryQuantity
  selectedOptions { name value }
  image { url }
  inventoryItem {
    unitCost { amount }
    measurement { weight { value unit } }
  }
`;

const PRODUCTS_QUERY = `
  query OakmonteProducts($cursor: String) {
    products(first: ${PRODUCTS_PER_PAGE}, after: $cursor, sortKey: ID) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        title
        handle
        descriptionHtml
        vendor
        productType
        featuredImage { url }
        media(first: 6) {
          nodes { ... on MediaImage { image { url } } }
        }
        variants(first: ${VARIANTS_FIRST_PAGE}) {
          pageInfo { hasNextPage endCursor }
          nodes { ${VARIANT_FIELDS} }
        }
      }
    }
  }
`;

const MORE_VARIANTS_QUERY = `
  query OakmonteMoreVariants($id: ID!, $cursor: String) {
    product(id: $id) {
      variants(first: ${VARIANTS_PER_FOLLOWUP}, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { ${VARIANT_FIELDS} }
      }
    }
  }
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const MAX_THROTTLE_RETRIES = 6;

/**
 * One GraphQL call. Shopify answers HTTP 200 with an `errors` array for query
 * problems, so a non-throwing fetch is not success — check both.
 */
async function graphql(shop, token, query, variables) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: "POST",
      headers: {
        "X-Shopify-Access-Token": token,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ query, variables }),
    });

    if (response.status === 401 || response.status === 403) {
      throw new Error(
        `Shopify rejected the access token (${response.status}). The seller may have uninstalled the app, or the token is missing the read_products scope — they need to reconnect.`,
      );
    }

    // Rate limited at the HTTP level: wait as told and go again.
    if (response.status === 429 && attempt < MAX_THROTTLE_RETRIES) {
      const waitSeconds = Number(response.headers.get("Retry-After")) || 2;
      await sleep(waitSeconds * 1000);
      continue;
    }

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`Shopify API error ${response.status}: ${body.slice(0, 300)}`);
    }

    const payload = await response.json();

    if (payload.errors?.length) {
      const first = payload.errors[0];
      const code = first.extensions?.code;

      // The cost bucket is empty; it refills continuously, so waiting is the fix.
      if (code === "THROTTLED" && attempt < MAX_THROTTLE_RETRIES) {
        await sleep(2000 * (attempt + 1));
        continue;
      }
      if (code === "ACCESS_DENIED") {
        throw new Error(
          `Shopify denied access to a field (${first.message ?? "ACCESS_DENIED"}). The app's scopes need read_products and read_inventory, then the seller must reconnect to grant them.`,
        );
      }
      throw new Error(`Shopify GraphQL error: ${first.message ?? JSON.stringify(first)}`);
    }

    return payload.data;
  }
}

/** Pulls the variants that didn't fit on a product's first page. */
async function fetchRemainingVariants(shop, token, product) {
  let cursor = product.variants.pageInfo.endCursor;
  let guard = 0;
  while (cursor && guard < 50) {
    guard += 1;
    const data = await graphql(shop, token, MORE_VARIANTS_QUERY, { id: product.id, cursor });
    const page = data.product?.variants;
    if (!page) break;
    product.variants.nodes.push(...page.nodes);
    product.variants.pageInfo = page.pageInfo;
    if (!page.pageInfo.hasNextPage) break;
    cursor = page.pageInfo.endCursor;
  }
}

/**
 * Walks every page of the seller's catalogue.
 *
 * `sortKey: ID` gives a stable order, which matters because the walk is not
 * atomic — a seller editing products mid-import would otherwise be able to
 * shuffle a product across a page boundary and have it skipped entirely.
 *
 * @returns {Promise<Array>} raw Shopify product nodes
 */
export async function fetchAllProducts(shop, token, { maxProducts = 5000 } = {}) {
  const products = [];
  const truncatedVariants = [];
  let cursor = null;

  for (;;) {
    const data = await graphql(shop, token, PRODUCTS_QUERY, { cursor });
    const page = data.products;

    for (const node of page.nodes) {
      // The first page only holds VARIANTS_FIRST_PAGE variants (see the cost
      // note at the top), so most real products need the rest fetched. Anything
      // still unfinished after that is reported rather than silently dropped.
      if (node.variants.pageInfo.hasNextPage) {
        await fetchRemainingVariants(shop, token, node);
      }
      if (node.variants.pageInfo.hasNextPage) {
        truncatedVariants.push(node.handle ?? node.id);
      }
      products.push(node);
    }

    if (!page.pageInfo.hasNextPage) break;
    if (products.length >= maxProducts) {
      log.warn("Stopped paginating Shopify products at the safety cap", { maxProducts });
      break;
    }
    cursor = page.pageInfo.endCursor;
  }

  return { products, truncatedVariants };
}
