import { test, beforeEach, afterEach } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { startFakes, job, photo, STORE } from "./fake-services.js";

const { runCsvJob } = await import("../csv/index.js");

const FILE = "https://files.test/import.csv";
const template = readFileSync(new URL("./template.csv", import.meta.url), "utf-8");

let fakes;
beforeEach(() => {
  fakes = startFakes();
});
afterEach(() => fakes.stop());

const upload = (csv, platform = "csv", metadata) => {
  fakes.files[FILE] = csv;
  return runCsvJob(job(platform, FILE, metadata));
};

test("a Bumpa-shaped file imports", async () => {
  const outcome = await upload(template, "bumpa");
  assert.equal(outcome.status, "succeeded", outcome.summary);
  assert.ok(fakes.db.products.length > 0);
  for (const product of fakes.db.products) {
    assert.equal(product.source_platform, "bumpa");
    assert.equal(product.status, "draft");
    assert.equal(product.store_id, STORE);
  }
});

const HEAD =
  "Handle,Product Type,Product Title,Selling Price,Stock Qty,Weight (kg),SKU,Featured Brand,Option1 Type,Option1 Value,Main Image";
const PIC = "https://shop.test/a.jpg";
const shirt = (rows) => [HEAD, ...rows].join("\n");
const twoSizes = (price = 5000, stock = 4) =>
  shirt([
    `tee,Simple,Tee,3000,9,0.5,T,Acme,,,${PIC}`,
    `tee,variant,,${price},${stock},0.5,T-S,,Size,Small,`,
    `tee,variant,,${price},${stock},0.5,T-M,,Size,Medium,`,
  ]);
const variantBySku = (sku) => fakes.db.product_variants.find((v) => v.sku === sku);

test("the base row of a product with sizes is not something to buy", async () => {
  fakes.files[PIC] = photo;
  const outcome = await upload(twoSizes(), "bumpa");
  assert.equal(outcome.status, "succeeded", outcome.summary);
  assert.deepEqual(
    fakes.db.product_variants.map((v) => [v.sku, v.price]),
    [
      ["T-S", 5000],
      ["T-M", 5000],
    ],
  );
  assert.ok(
    fakes.db.product_variants.every((v) => v.main_image_url?.startsWith("https://cdn.test/csv/")),
  );
  assert.equal(fakes.db.product_variant_options.length, 2);
  assert.equal(fakes.db.products[0].is_complete, true);
});

test("a file with no Handle column goes by product name", async () => {
  const outcome = await upload("Name,Price,Quantity\nRed Bag,2000,3\nHat?,1000,1\n", "bumpa");
  assert.equal(outcome.status, "succeeded", outcome.summary);
  assert.deepEqual(
    fakes.db.products.map((p) => [p.title, p.handle]),
    [
      ["Red Bag", "red-bag"],
      ["Hat?", "hat"],
    ],
  );
});

test("a file with neither a name nor a handle says so", async () => {
  await assert.rejects(upload("Foo,Bar\n1,2\n"), /no product name or handle column/);
});

test("importing again keeps what the seller and buyers did since", async () => {
  fakes.files[PIC] = photo;
  await upload(twoSizes(), "bumpa");
  const product = fakes.db.products[0];
  Object.assign(product, {
    status: "active",
    category_id: "shirts",
    brand: "Mine",
    handle: "my-tee",
  });
  const small = variantBySku("T-S").id;
  const medium = variantBySku("T-M").id;
  fakes.db.offers.push({ id: "offer", variant_id: small });
  fakes.db.product_variant_stock.push(
    { id: "s1", variant_id: small, quantity: 4 },
    { id: "s2", variant_id: medium, quantity: 1 },
    { id: "s3", variant_id: medium, quantity: 3 },
  );
  variantBySku("T-S").main_image_url = "https://cdn.test/sellers-own.jpg";

  const again = twoSizes(6000, 7).replace(PIC, "").replace("Acme", "");
  const outcome = await upload(again, "bumpa");

  assert.equal(outcome.status, "succeeded", outcome.summary);
  assert.equal(fakes.db.products.length, 1);
  const { status, category_id, brand, handle, is_complete } = fakes.db.products[0];
  assert.deepEqual(
    { status, category_id, brand, handle, is_complete },
    {
      status: "active",
      category_id: "shirts",
      brand: "Mine",
      handle: "my-tee",
      is_complete: true,
    },
  );
  assert.deepEqual(
    fakes.db.product_variants.map((v) => v.id),
    [small, medium],
  );
  assert.equal(variantBySku("T-S").price, 6000);
  assert.equal(variantBySku("T-S").main_image_url, "https://cdn.test/sellers-own.jpg");
  assert.equal(fakes.db.offers.length, 1);
  assert.equal(fakes.db.product_variant_options.length, 2);
  // One place: follows the file. Split between places: left alone.
  assert.equal(variantBySku("T-S").stock_qty, 7);
  assert.equal(fakes.db.product_variant_stock.find((s) => s.id === "s1").quantity, 7);
  assert.equal(variantBySku("T-M").stock_qty, 4);
  assert.match(JSON.stringify(outcome.result.warnings), /split between pickup locations/);
});

test("importing again adds new sizes and removes dropped ones", async () => {
  await upload(twoSizes(), "bumpa");
  const small = variantBySku("T-S").id;
  await upload(twoSizes().replace("T-M,,Size,Medium", "T-L,,Size,Large"), "bumpa");
  assert.deepEqual(
    fakes.db.product_variants.map((v) => v.option1_value),
    ["Small", "Large"],
  );
  assert.equal(variantBySku("T-S").id, small);
  assert.deepEqual(
    fakes.db.product_option_values.map((v) => v.value),
    ["Small", "Large"],
  );
});

test("a hiccup while updating is retried, without losing or doubling variants", async () => {
  await upload(twoSizes(), "bumpa");
  const ids = fakes.db.product_variants.map((v) => v.id);
  Object.assign(fakes.faults, { failInsertsTo: "product_variant_options", times: 1 });
  const outcome = await upload(twoSizes(), "bumpa");
  assert.equal(outcome.status, "succeeded", outcome.summary);
  assert.deepEqual(
    fakes.db.product_variants.map((v) => v.id),
    ids,
  );
  assert.equal(fakes.db.product_variant_options.length, 2);
});

test("a new product that fails halfway leaves nothing behind", async () => {
  Object.assign(fakes.faults, { failInsertsTo: "product_variants", times: 1 });
  const outcome = await upload(twoSizes(), "bumpa");
  assert.equal(outcome.status, "failed");
  assert.equal(fakes.db.products.length, 0);
  assert.equal(fakes.db.product_options.length, 0);
});

test("a web page behind a photo link is not saved as a photo", async () => {
  fakes.files[PIC] = { body: "<html>Sign in</html>", type: "text/html; charset=utf-8" };
  const outcome = await upload(twoSizes(), "bumpa");
  assert.equal(outcome.status, "succeeded", outcome.summary);
  assert.ok(fakes.db.product_variants.every((v) => v.main_image_url === null));
  assert.equal(fakes.db.products[0].is_complete, false);
  assert.match(JSON.stringify(outcome.result.warnings), /not a picture/);
});

test("a Shopify file: gallery photos, variant photos, and no made-up option", async () => {
  const at = (name) => `https://cdn.shop.test/${name}.jpg`;
  for (const name of ["front", "back", "red"]) fakes.files[at(name)] = photo;
  const outcome = await upload(
    [
      "Handle,Title,Body (HTML),Vendor,Type,Option1 Name,Option1 Value,Variant SKU,Variant Grams,Variant Inventory Qty,Variant Price,Image Src,Image Position,Variant Image",
      `dress,Dress,<p>Nice</p>,Acme,Dresses,Color,Red,D-R,300,5,9000,${at("front")},1,${at("red")}`,
      `dress,,,,,,Blue,D-B,300,2,9500,${at("back")},2,`,
      `dress,,,,,,,,,,,${at("red")},3,`,
      `mug,Mug,,Acme,Mugs,Title,Default Title,MUG,400,1,1500,${at("front")},1,`,
    ].join("\n"),
    "csv",
    { profile: "shopify" },
  );
  assert.equal(outcome.status, "succeeded", outcome.summary);
  const red = variantBySku("D-R");
  const blue = variantBySku("D-B");
  const mug = variantBySku("MUG");
  assert.equal(fakes.db.product_variants.length, 3);
  assert.notEqual(red.main_image_url, blue.main_image_url);
  assert.equal(red.additional_image_urls.length, 2);
  assert.equal(blue.additional_image_urls.length, 2);
  // Blue has no photo of its own, so it shows the product's first one, not "back".
  assert.equal(blue.main_image_url.split("/").pop(), mug.main_image_url.split("/").pop());
  assert.equal(mug.option1_name, null);
  assert.deepEqual(
    fakes.db.product_options.map((o) => o.name),
    ["Color"],
  );
});

test("a connected Shopify store imports, and again without duplicates", async () => {
  const { runShopifyJob } = await import("../shopify/job.js");
  const { SHOPIFY_API_VERSION } = await import("../shopify/client.js");
  fakes.db.store_credentials.push({
    store_id: STORE,
    shopify_shop_domain: "acme.myshopify.com",
    shopify_access_token: "plain-test-token",
  });
  fakes.files[PIC] = photo;
  const variant = (id, size) => ({
    id,
    title: size,
    sku: null,
    barcode: null,
    price: "5000.00",
    compareAtPrice: null,
    inventoryQuantity: 2,
    selectedOptions: [{ name: "Size", value: size }],
    image: null,
    inventoryItem: { unitCost: null, measurement: { weight: { value: 0.5, unit: "KILOGRAMS" } } },
  });
  const node = {
    id: "gid://shopify/Product/1",
    title: "Tee",
    handle: "tee",
    descriptionHtml: "<p>Soft</p>",
    vendor: "Acme",
    productType: "Shirts",
    featuredImage: { url: PIC },
    media: { nodes: [] },
    variants: { pageInfo: { hasNextPage: false }, nodes: [variant("v1", "S"), variant("v2", "M")] },
  };
  fakes.files[`https://acme.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`] = {
    type: "application/json",
    body: JSON.stringify({
      data: { products: { pageInfo: { hasNextPage: false }, nodes: [node] } },
    }),
  };

  const first = await runShopifyJob(job("shopify", null));
  assert.equal(first.status, "succeeded", first.summary);
  const ids = fakes.db.product_variants.map((v) => v.id);
  assert.equal(ids.length, 2);
  assert.equal(fakes.db.products[0].is_complete, true);
  assert.ok([...fakes.uploads.keys()].every((path) => !path.includes("gid:")));

  const second = await runShopifyJob(job("shopify", null));
  assert.equal(second.result.updated, 1);
  assert.deepEqual(
    fakes.db.product_variants.map((v) => v.id),
    ids,
  );
});
