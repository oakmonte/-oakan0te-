// Shopify OAuth catalogue import.
//
// The app owns the OAuth dance (api.shopify.install -> api.shopify.callback)
// and parks the token in store_credentials. This side does the part that would
// time out on Cloudflare: walking a seller's whole catalogue and committing it
// one product at a time.

import { supabase } from "../lib/supabase.js";
import { decryptField, fieldContext } from "../../field-encryption.server";
import { log } from "../lib/logger.js";
import { STATUS, jobMetadata } from "../lib/jobs.js";
import { runPlan } from "../lib/run-plan.js";
import { fetchAllProducts, SHOPIFY_API_VERSION } from "./client.js";
import { mapShopifyProductsToPlan } from "./map.js";

/**
 * store_credentials is the right home for tokens (it is the table with RLS on,
 * and it keeps them out of the row the storefront reads). `stores` also has
 * shopify_* columns from an older connect flow — those are legacy, and are
 * only read here as a fallback for a store connected before the move.
 */
async function loadShopifyCredentials(storeId) {
  const { data, error } = await supabase
    .from("store_credentials")
    .select("shopify_shop_domain, shopify_access_token")
    .eq("store_id", storeId)
    .maybeSingle();

  if (error) throw new Error(`Could not read store credentials: ${error.message}`);

  if (data?.shopify_access_token && data?.shopify_shop_domain) {
    return {
      shop: data.shopify_shop_domain,
      token: await decryptField(
        data.shopify_access_token,
        fieldContext.shopifyAccessToken(storeId),
      ),
      source: "store_credentials",
    };
  }

  const legacy = await supabase
    .from("stores")
    .select("shopify_shop_domain, shopify_access_token")
    .eq("id", storeId)
    .maybeSingle();

  if (legacy.error) throw new Error(`Could not read store: ${legacy.error.message}`);

  if (legacy.data?.shopify_access_token && legacy.data?.shopify_shop_domain) {
    log.warn("Using legacy shopify credentials from stores, not store_credentials", { storeId });
    return {
      shop: legacy.data.shopify_shop_domain,
      token: legacy.data.shopify_access_token,
      source: "stores (legacy)",
    };
  }

  throw new Error("This store has no Shopify connection — connect Shopify before importing.");
}

export async function runShopifyJob(job, progress) {
  const jobLog = log.child({ jobId: job.id, storeId: job.store_id, platform: "shopify" });

  if (!job.store_id) throw new Error("Job is missing store_id");

  const meta = jobMetadata(job);
  const { shop, token, source } = await loadShopifyCredentials(job.store_id);
  jobLog.info("Loaded Shopify credentials", { shop, source, apiVersion: SHOPIFY_API_VERSION });

  const { products: nodes, truncatedVariants } = await fetchAllProducts(shop, token);
  jobLog.info("Fetched Shopify catalogue", { products: nodes.length });

  if (nodes.length === 0) {
    return {
      status: STATUS.SUCCEEDED,
      summary: "Shopify returned no products — nothing to import.",
      result: { stage: "fetch", source: "shopify", shop, productsPlanned: 0 },
    };
  }

  const { products, warnings } = mapShopifyProductsToPlan(nodes, { storeId: job.store_id });

  for (const handle of truncatedVariants) {
    warnings.push({
      handle,
      warning:
        "This product has more than 100 variants in Shopify; only the first 100 were read. Split it, or import the rest by CSV.",
    });
  }

  const plan = { products, warnings, skippedRows: [] };

  // A dry run stops here: the plan artifact is written and validated, and
  // nothing is committed. Useful for checking a big catalogue's mapping before
  // it becomes rows — set metadata.dryRun = true on the job.
  if (meta.dryRun) {
    const { runPlanDryRun } = await import("../lib/dry-run.js");
    return runPlanDryRun(job, plan, {
      source: "shopify",
      artifact: { shop, apiVersion: SHOPIFY_API_VERSION },
    });
  }

  return runPlan(job, plan, {
    source: "shopify",
    artifact: { shop, apiVersion: SHOPIFY_API_VERSION, productsFetched: nodes.length },
    result: { shop },
    progress,
  });
}
