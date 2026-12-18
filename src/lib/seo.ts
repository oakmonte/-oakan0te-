// Shared SEO facts: the production origin, the /learn articles, and the
// JSON-LD builders. /learn pages, llms.txt and the sitemap all read from here,
// so an article added once shows up in the page, the sitemap and llms.txt.
//
// Only claim what the product does today. These pages are quoted by search
// engines and AI assistants, so a wrong sentence here gets repeated for us.

export const ORIGIN = "https://oakmonte.store";

export const SITE_DESCRIPTION =
  "Build an online store for your fashion brand in Nigeria with Oakmonte. Add shoppable videos, accept Naira payments through Paystack, and manage orders and delivery.";

export const STORE_FEES =
  "Opening an Oakmonte store is free. On a sale, Oakmonte charges 3% of the item price and Paystack charges a 1.5% processing fee. Delivery is charged separately.";

export type LearnArticle = {
  slug: string;
  title: string;
  /** Meta description + the card blurb on /learn. */
  description: string;
  /** ISO date; bump when the content changes. */
  updated: string;
  intro: string;
  sections: { heading: string; paragraphs: string[] }[];
  faq: { q: string; a: string }[];
  sources?: { label: string; href: string }[];
};

export const LEARN_ARTICLES: LearnArticle[] = [
  {
    slug: "how-to-get-a-website-for-your-fashion-brand-in-nigeria",
    title: "How to create an online store for your fashion brand in Nigeria",
    description:
      "Set up a website for your Nigerian fashion brand, list sizes and stock, accept Naira payments, and share your shop on Instagram or WhatsApp.",
    updated: "2026-12-18",
    intro:
      "To sell clothes online in Nigeria, you need a store link, product listings with prices in Naira, a way to take payment, and a delivery plan. With Oakmonte, you can put those on your own hosted storefront and link the clothes you sell directly from videos on the site.",
    sections: [
      {
        heading: "Set up your storefront",
        paragraphs: [
          "Create a seller account, name your shop, and choose a storefront theme. Oakmonte hosts the website and gives you a shareable store link. Add your logo and check what the storefront looks like on a phone before sharing it.",
        ],
      },
      {
        heading: "Build a catalogue customers can buy from",
        paragraphs: [
          "Start with the pieces you can fulfil now. Give each listing a clear name, photos, a price in Naira, and stock for each size and colour you actually sell. Add garment measurements and say whether the fit is close, relaxed, or oversized.",
          "If you have listings in Shopify or Bumpa, you can bring them over using a CSV export. Review the imported photos, prices, and stock before publishing.",
        ],
      },
      {
        heading: "Set up checkout and decide how you will deliver",
        paragraphs: [
          "Add your payout and pickup details. Buyers pay at checkout through Paystack. Sellers can arrange delivery themselves or book an available courier through Oakmonte. Decide which option you can reliably fulfil before you share the shop.",
        ],
      },
      {
        heading: "Test the shopping journey before you share the link",
        paragraphs: [
          "Open your public storefront on a phone. Check that a shopper can find a product, choose a size and colour, add it to the cart, and see the delivery options at checkout. Then put your store link in your Instagram bio or share it with customers on WhatsApp.",
        ],
      },
    ],
    faq: [
      {
        q: "Do I need to know how to code to make a fashion website?",
        a: "You can build an Oakmonte storefront by choosing a theme and adding your catalogue. Oakmonte hosts the shop.",
      },
      {
        q: "How much does it cost to open an Oakmonte shop?",
        a: STORE_FEES,
      },
    ],
  },
  {
    slug: "sell-fashion-on-instagram-without-a-website",
    title: "How to take fashion orders from Instagram without relying on DMs",
    description:
      "Keep posting on Instagram and move sizes, stock, payments, and delivery addresses into a storefront your customers can open from your bio.",
    updated: "2026-12-18",
    intro:
      "Keep using Instagram to show your clothes and send shoppers to one store link to order. Buyers can check the price, choose a size, pay, and enter their delivery details in checkout. On Oakmonte, those orders come into your seller dashboard.",
    sections: [
      {
        heading: "Send shoppers from your posts to one store link",
        paragraphs: [
          "Add your storefront link to your Instagram bio. When you post a new drop, send shoppers to that link and use the same product names in the caption and your catalogue so people can find the items you showed.",
          "For example, if a Reel features the Asake wrap skirt, add it to your storefront under that name. In the caption, say where to find it and whether shoppers should look for it in a specific collection.",
        ],
      },
      {
        heading: "Put the questions you answer in DMs on the product page",
        paragraphs: [
          "Start with the questions you get most often. Show the price, available colours and sizes, and actual garment measurements. If one colour or size is sold out, update it in the catalogue so shoppers see the current options.",
        ],
      },
      {
        heading: "Give buyers one place to order and pay",
        paragraphs: [
          "On Oakmonte, shoppers use Paystack at checkout and enter their delivery details there. Use your seller dashboard to review the order and arrange fulfilment. Save a short reply with your store link for people who still ask how to buy in DMs.",
        ],
      },
    ],
    faq: [
      {
        q: "Do I need an Instagram Shop to take orders this way?",
        a: "You can use a link in your Instagram bio to send shoppers to your Oakmonte storefront. They buy on your storefront through Paystack checkout.",
      },
      {
        q: "Can I share the same store link on WhatsApp?",
        a: "Yes. Share the same link on WhatsApp so customers can browse the same catalogue and check out on your storefront.",
      },
    ],
  },
  {
    slug: "shoppable-videos-for-fashion-stores",
    title: "How to add shoppable videos to your fashion store",
    description:
      "Create a shoppable video feed for your fashion store. Learn how to link products to try-on videos, styling clips, and new-drop previews.",
    updated: "2026-12-18",
    intro:
      "A shoppable video lets a customer open the products shown in the clip. On an Oakmonte storefront, shoppers can scroll a feed of your posts, tap a linked item, then choose a size or colour and check out on the store.",
    sections: [
      {
        heading: "Start with a product shoppers can already order",
        paragraphs: [
          "Publish the listing with a price, photos, and the sizes and colours in stock. Make the name easy to recognise when it appears beside the video.",
        ],
      },
      {
        heading: "Film something the product photos cannot show",
        paragraphs: [
          "For a dress, show how it falls while you walk, then show the closure and fabric up close. For a try-on, mention the size worn and give buyers measurements on the product page. A new-drop clip can show several pieces together as long as shoppers can tell which ones are linked.",
        ],
      },
      {
        heading: "Link the products when you publish the video",
        paragraphs: [
          "Create a video post in Oakmonte and attach the products featured in it before publishing. For a styled outfit, link the top and trousers separately if both are for sale. Open the feed as a shopper and tap each link to check that it opens the right listing.",
        ],
      },
      {
        heading: "Send people to the store where they can shop the clip",
        paragraphs: [
          "Share your store link in your Instagram bio or a WhatsApp message. Tell people what they will find on the site, such as a try-on for your new drop with the matching items linked in the feed.",
        ],
      },
    ],
    faq: [
      {
        q: "What is the difference between a product video and a shoppable video?",
        a: "A product video shows an item. A shoppable video also links to the listing so the viewer can see the price, choose an available option, and buy it.",
      },
      {
        q: "Can I link more than one product to a video?",
        a: "Yes. An Oakmonte video post can link several products, so shoppers can open the individual pieces in an outfit.",
      },
    ],
  },
  {
    slug: "oakmonte-vs-shopify-and-bumpa",
    title: "Oakmonte vs Shopify and Bumpa for Nigerian fashion sellers",
    description:
      "Compare Oakmonte, Shopify, and Bumpa for a Nigerian fashion brand, including pricing models, store features, and catalogue imports.",
    updated: "2026-12-18",
    intro:
      "Oakmonte gives fashion brands a hosted online store with a shoppable video feed. Shopify offers a general-purpose commerce platform with themes and an app ecosystem. Bumpa combines a store website with sales and inventory tools for Nigerian businesses.",
    sections: [
      {
        heading: "Choose around how you sell today",
        paragraphs: [
          "If customers ask how pieces fit or what they look like in motion, try building a storefront with a feed of linked try-ons on Oakmonte. If your workflow needs particular apps or several sales channels, check which Shopify plan supports them. If your team sells offline as well as online, check Bumpa’s sales records and inventory tools.",
        ],
      },
      {
        heading: "Compare features and fees using a typical order",
        paragraphs: [
          STORE_FEES,
          "Shopify and Bumpa offer paid plans. Check the current plan, payment provider fees, any extra tools you need, and delivery for a typical order in your business. The plan fee is only one part of that total.",
        ],
      },
      {
        heading: "Check an imported catalogue before you switch",
        paragraphs: [
          "Oakmonte can import catalogue files exported from Shopify and Bumpa. Test a small batch first and check sizes, colours, prices, images, and stock against the original. Keep the old store link where it is until you have checked the new store and checkout.",
        ],
      },
    ],
    faq: [
      {
        q: "Can I try Oakmonte while keeping my current online store?",
        a: "Yes. You can open an Oakmonte storefront and bring over some products to try out the shopping experience before you change where you send customers.",
      },
      {
        q: "What can shoppers do in an Oakmonte video feed?",
        a: "Shoppers can scroll through videos on your storefront and open the products linked to each clip to see the listing and purchase options.",
      },
    ],
    sources: [
      { label: "Shopify pricing in Nigeria", href: "https://www.shopify.com/ng/pricing" },
      {
        label: "Bumpa subscription plans",
        href: "https://support.getbumpa.com/support/solutions/articles/150000193102-bumpa-subscription-plans",
      },
    ],
  },
];

export function getArticle(slug: string): LearnArticle | undefined {
  return LEARN_ARTICLES.find((a) => a.slug === slug);
}

/** Static pages that belong in the sitemap and llms.txt. */
export const PUBLIC_PAGES: { path: string; label: string; blurb: string }[] = [
  { path: "/", label: "Sell on Oakmonte", blurb: "Open a storefront and start selling." },
  {
    path: "/creators",
    label: "Become a creator",
    blurb: "Earn by showing fashion you believe in.",
  },
  {
    path: "/learn",
    label: "Guides for sellers",
    blurb: "How to get an online store for your fashion brand.",
  },
];

// ---- JSON-LD -------------------------------------------------------------

export function jsonLdScript(data: unknown) {
  return {
    type: "application/ld+json",
    // `<` is escaped so a stray "</script>" in content cannot end the tag.
    children: JSON.stringify(data).replace(/</g, "\\u003c"),
  };
}

export const organizationJsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${ORIGIN}/#org`,
      name: "Oakmonte",
      url: ORIGIN,
      logo: `${ORIGIN}/favicon.png`,
      description: SITE_DESCRIPTION,
    },
    {
      "@type": "WebSite",
      "@id": `${ORIGIN}/#site`,
      url: ORIGIN,
      name: "Oakmonte",
      publisher: { "@id": `${ORIGIN}/#org` },
    },
  ],
};

export function articleJsonLd(a: LearnArticle) {
  const url = `${ORIGIN}/learn/${a.slug}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Article",
        headline: a.title,
        description: a.description,
        dateModified: a.updated,
        mainEntityOfPage: url,
        author: { "@id": `${ORIGIN}/#org` },
        publisher: { "@id": `${ORIGIN}/#org` },
      },
      {
        "@type": "FAQPage",
        mainEntity: a.faq.map((f) => ({
          "@type": "Question",
          name: f.q,
          acceptedAnswer: { "@type": "Answer", text: f.a },
        })),
      },
    ],
  };
}

export function canonicalLink(path: string) {
  return { rel: "canonical", href: `${ORIGIN}${path === "/" ? "" : path}` };
}
