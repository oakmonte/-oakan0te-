import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ timeout: 90_000 });

// The one-page guest checkout, end to end on a phone: every reply (product,
// courier, order, Paystack) is faked here, so nothing is written to the shared
// database and no courier or payment call is made.

const PRODUCT = "00000000-0000-4000-8000-00000000c0de";
const ORDER = "00000000-0000-4000-8000-0000000000aa";
const PAY_PAGE = "https://checkout.paystack.com/e2e";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

const variant = (id: string, size: string, price: number, stock: number) => ({
  id,
  price,
  option1_name: "Size",
  option2_name: null,
  option3_name: null,
  option1_value: size,
  option2_value: null,
  option3_value: null,
  main_image_url: null,
  stock_qty: stock,
  continue_selling_out_of_stock: false,
});
const SIZES = [
  variant("v-small", "Small", 10000, 3),
  variant("v-medium", "Medium", 12000, 3),
  variant("v-large", "Large", 12000, 0),
];

type Fakes = {
  variants?: ReturnType<typeof variant>[];
  /** Answers to /api/orders, in turn; the last one repeats. */
  orders?: { status: number; body: unknown }[];
  /** Answers to /api/shipping/address, in turn; the last one repeats. */
  addresses?: { status: number; body: unknown }[];
};

async function fake(page: Page, { variants = SIZES, orders, addresses }: Fakes = {}) {
  const sent = {
    address: [] as Record<string, unknown>[],
    rates: [] as Record<string, unknown>[],
    orders: [] as Record<string, unknown>[],
  };
  const turn = <T>(list: T[], n: number) => list[Math.min(n, list.length - 1)];
  await page.route("**/relay/**", (r) => r.abort());
  await page.route("**/auth/v1/**", (r) => r.fulfill({ status: 500, headers: CORS, json: {} }));
  await page.route("**/rest/v1/products*", (r) =>
    r.fulfill({
      headers: CORS,
      json: {
        store_id: "store-1",
        title: "Linen dress",
        stores: { store_username: "amaka" },
        product_variants: variants,
      },
    }),
  );
  await page.route("**/api/checkout/status", (r) =>
    r.fulfill({ json: { payments: true, delivery: true } }),
  );
  await page.route("**/api/shipping/address", async (r) => {
    const body = r.request().postDataJSON();
    sent.address.push(body);
    const a = turn(
      addresses ?? [
        {
          status: 200,
          body: { addressCode: 77, formattedAddress: `${body.address}`, lat: 6.6, lng: 3.3 },
        },
      ],
      sent.address.length - 1,
    );
    await r.fulfill({ status: a.status, json: a.body });
  });
  await page.route("**/api/shipping/rates", async (r) => {
    const body = r.request().postDataJSON();
    sent.rates.push(body);
    const price = variants.find((v) => v.id === body.variantId)?.price ?? variants[0].price;
    await r.fulfill({
      json: {
        requestToken: "rt",
        itemsTotalKobo: price * 100,
        couriers: [
          { courierId: "2", serviceCode: "fast", name: "Fast", price: 4000, eta: "Tomorrow" },
          { courierId: "1", serviceCode: "slow", name: "Steady", price: 2500, eta: "3 days" },
        ],
      },
    });
  });
  await page.route("**/api/orders", async (r) => {
    sent.orders.push(r.request().postDataJSON());
    const a = turn(
      orders ?? [
        { status: 200, body: { orderId: ORDER, orderUrl: "/x", authorizationUrl: PAY_PAGE } },
      ],
      sent.orders.length - 1,
    );
    await r.fulfill({ status: a.status, json: a.body });
  });
  await page.route(`${PAY_PAGE}*`, (r) =>
    r.fulfill({ contentType: "text/html", body: "<h1>Paystack</h1>" }),
  );
  return sent;
}

const pay = (page: Page) => page.getByRole("button", { name: /^(Pay|Opening payment)/ });

/** Opens checkout and waits until React has the page. */
async function open(page: Page, search = "") {
  await page.goto(`/checkout/${PRODUCT}${search}`);
  await expect(page.getByText("Linen dress")).toBeVisible({ timeout: 30_000 });
}

async function fillForm(page: Page) {
  await page.getByPlaceholder(/^Full name/).fill("Ada Obi");
  await page.getByPlaceholder("Phone number").fill("08031234567");
  await page.getByPlaceholder("Address line 1").fill("12 Allen Avenue");
  await page.getByRole("button", { name: "State/Province/Region" }).click();
  await page.getByPlaceholder(/^Search state/).fill("Lagos");
  await page.getByRole("button", { name: "Lagos", exact: true }).click();
  await page.getByPlaceholder("City").fill("Ikeja");
}

test("a guest picks a size, fills one page and pays", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const sent = await fake(page);
  await open(page);

  // Everything is on this page already.
  await expect(page.getByText("Choose Size")).toBeVisible();
  await expect(page.getByPlaceholder("Phone number")).toBeVisible();
  await expect(page.getByText("No account needed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Large" })).toBeDisabled();

  await page.getByRole("button", { name: /^Medium/ }).click();
  await fillForm(page);

  // No Continue button: the price arrives by itself, for the size picked.
  await expect(pay(page)).toHaveText("Pay ₦14,500", { timeout: 10_000 });
  await page.screenshot({ path: `e2e/screens/${info.project.name}-checkout.png`, fullPage: true });
  expect(sent.address).toHaveLength(1);
  expect(sent.rates.at(-1)).toMatchObject({ variantId: "v-medium", addressCode: 77 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.getByRole("button", { name: "1 other delivery option" }).click();
  await page.getByRole("button", { name: /^Fast/ }).click();
  await expect(pay(page)).toHaveText("Pay ₦16,000");

  await pay(page).click();
  await expect(page).toHaveURL(PAY_PAGE);
  expect(sent.orders).toHaveLength(1);
  expect(sent.orders[0]).toMatchObject({
    variantId: "v-medium",
    serviceCode: "fast",
    phone: "+2348031234567",
    shownTotalKobo: 1600000,
  });
  expect(errors).toEqual([]);
});

test("backing out of Paystack keeps everything typed", async ({ page }) => {
  await fake(page);
  await open(page, "?variant=v-small");
  await fillForm(page);
  await expect(pay(page)).toHaveText("Pay ₦12,500", { timeout: 10_000 });
  await pay(page).click();
  await expect(page).toHaveURL(PAY_PAGE);
  await page.goBack();
  await expect(page.getByPlaceholder(/^Full name/)).toHaveValue("Ada Obi", { timeout: 30_000 });
  await expect(page.getByPlaceholder("City")).toHaveValue("Ikeja");
  await expect(pay(page)).toHaveText("Pay ₦12,500", { timeout: 10_000 });
  await expect(pay(page)).toBeEnabled();
});

test("Pay points at what's missing instead of doing nothing", async ({ page }) => {
  const sent = await fake(page);
  await open(page);
  await pay(page).click();
  await expect(page.getByText("Pick one to carry on.")).toBeInViewport();
  await page.getByRole("button", { name: /^Small/ }).click();
  await page.getByPlaceholder(/^Full name/).fill("Ada");
  await pay(page).click();
  await expect(page.getByText("Enter your first and last name.")).toBeInViewport();
  await expect(page.getByPlaceholder(/^Full name/)).toBeFocused();
  expect(sent.address).toHaveLength(0);
  expect(sent.orders).toHaveLength(0);
});

test("a dearer total is shown before it can be paid", async ({ page }) => {
  const sent = await fake(page, {
    orders: [
      {
        status: 409,
        body: { code: "total_changed", totalKobo: 1300000, error: "The total is now ₦13,000." },
      },
      { status: 200, body: { orderId: ORDER, orderUrl: "/x", authorizationUrl: PAY_PAGE } },
    ],
  });
  await open(page, "?variant=v-small");
  await fillForm(page);
  await expect(pay(page)).toHaveText("Pay ₦12,500", { timeout: 10_000 });
  await pay(page).click();
  await expect(page.getByText("The total is now ₦13,000.")).toBeVisible();
  await expect(pay(page)).toHaveText("Pay ₦13,000");
  await pay(page).click();
  await expect(page).toHaveURL(PAY_PAGE);
  expect(sent.orders.map((o) => o.shownTotalKobo)).toEqual([1250000, 1300000]);
});

test("an address couriers refuse can be fixed on the spot", async ({ page }) => {
  await fake(page, {
    addresses: [
      { status: 422, body: { error: "We couldn't find that address." } },
      {
        status: 200,
        body: { addressCode: 78, formattedAddress: "14 Allen Avenue", lat: 1, lng: 1 },
      },
    ],
  });
  await open(page, "?variant=v-small");
  await fillForm(page);
  await expect(page.getByText("We couldn't find that address.")).toBeVisible({ timeout: 10_000 });
  await expect(pay(page)).toHaveText("Pay");
  await page.getByPlaceholder("Address line 1").fill("14 Allen Avenue");
  await expect(pay(page)).toHaveText("Pay ₦12,500", { timeout: 10_000 });
});

test("Back closes the state list, not the checkout", async ({ page }) => {
  await fake(page);
  await open(page, "?variant=v-small");
  await page.getByPlaceholder(/^Full name/).fill("Ada Obi");
  await page.getByRole("button", { name: "State/Province/Region" }).click();
  await expect(page.getByPlaceholder(/^Search state/)).toBeVisible();
  await page.goBack();
  await expect(page.getByPlaceholder(/^Search state/)).toBeHidden();
  await expect(page.getByPlaceholder(/^Full name/)).toHaveValue("Ada Obi");
});

test("a size that sold out since the link was shared asks for another", async ({ page }) => {
  await fake(page);
  await open(page, "?variant=v-large");
  await expect(page.getByText("That one just sold out. These are left.")).toBeVisible();
  await page.getByRole("button", { name: /^Small/ }).click();
  await expect(page.getByText("Choose Size")).toBeHidden();
  await expect(page.getByRole("button", { name: "Change", exact: true })).toBeVisible();
});

test("a guest's paid order offers its link to keep", async ({ page }) => {
  await fake(page);
  await page.route(`**/api/orders/${ORDER}*`, (r) =>
    r.fulfill({
      json: {
        id: ORDER,
        status: "paid",
        itemsKobo: 1000000,
        deliveryKobo: 250000,
        totalKobo: 1250000,
        courierName: "Steady",
        selfDelivered: false,
        deliveryTopUp: null,
        canPayTopUp: false,
        trackingUrl: null,
        storeName: "Amaka",
        sellerUsername: "amaka",
        shipTo: { name: "Ada Obi", address: "12 Allen Avenue" },
        items: [],
        createdAt: new Date().toISOString(),
        declineReason: null,
        refund: "none",
        refundKobo: 0,
        timeline: [],
        viewerIsBuyer: true,
        storeUsername: "amaka",
        deliveryCode: null,
        payoutHold: null,
        selfProblem: null,
        unsent: null,
      },
    }),
  );
  await page.goto(`/order/${ORDER}?t=secret`);
  await expect(page.getByText("Keep this link")).toBeVisible({ timeout: 30_000 });
  const href = await page.getByRole("link", { name: "Save to WhatsApp" }).getAttribute("href");
  expect(decodeURIComponent(href ?? "")).toContain(`/order/${ORDER}?t=secret`);
});
