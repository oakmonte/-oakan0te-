import { createFileRoute, Link } from "@tanstack/react-router";
import { B, LegalPage, List, Mail, type LegalSection } from "@/components/legal/LegalPage";
import { COMPANY_NAME, TERMS_UPDATED } from "@/components/legal/legal-facts";

const DESCRIPTION =
  "The Terms of Service for Oakmonte, where fashion sellers build a store website with a video feed and sell with checkout, delivery and payouts built in.";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service — Oakmonte" },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: "Terms of Service — Oakmonte" },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "article" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TermsPage,
});

// Every number here is a rule in the code. Change them together:
//   3% / 1.5%            src/lib/pricing-fees.ts (COMMISSION_RATE, PAYSTACK_RATE),
//                        applied in sellerPayoutKobo (src/lib/self-delivery.ts)
//   48 hours             REPORT_WINDOW_HOURS, src/lib/delivery-code.ts
//   7 days auto-release  AUTO_RELEASE_DAYS, src/lib/self-delivery.ts (also the
//                        7 days before staff settle an unconfirmed order)
//   48 hours bank change BANK_CHANGE_HOLD_HOURS, src/lib/payout-hold.ts
//   7 days unsent        BUYER_REQUEST_DAYS, src/lib/unsent-orders.ts
const SECTIONS: LegalSection[] = [
  {
    id: "about",
    title: "About These Terms",
    body: (
      <>
        <p>
          These Terms of Service ("Terms") are an agreement between you and {COMPANY_NAME}, a
          company in the Federal Republic of Nigeria ("Oakmonte", "we", "us" or "our"). They cover
          the Oakmonte website and web app, store websites built on Oakmonte (including those on an
          oakmonte.store address or a seller's own domain), the Oakmonte apps for Android and iOS,
          and related services (together, the "Platform").
        </p>
        <p>
          By creating an account, opening a store, placing an order or otherwise using the Platform,
          you agree to these Terms and to our{" "}
          <Link to="/privacy" className="underline underline-offset-2">
            Privacy Policy
          </Link>
          . If you do not agree, do not use the Platform. If you use Oakmonte on behalf of a
          business, you confirm you are authorised to bind that business to these Terms.
        </p>
      </>
    ),
  },
  {
    id: "what-oakmonte-is",
    title: "What Oakmonte Is",
    body: (
      <>
        <p>
          Oakmonte is a store builder for fashion, beauty and lifestyle sellers. Each seller gets a
          store website with a video feed that shoppers scroll, with the products shown on every
          video, plus checkout, delivery booking and payouts.
        </p>
        <List>
          <li>
            <B>Sellers</B> open a store, list their own products, post videos and photos, and fulfil
            the orders they receive.
          </li>
          <li>
            <B>Buyers</B> browse a seller's store and buy from it, with or without an Oakmonte
            account.
          </li>
        </List>
        <p>
          Oakmonte provides the software, collects payment on the seller's behalf and arranges
          delivery. We are not the maker, owner or seller of the products. When you buy, the
          contract of sale is between you and the seller, and the seller is responsible for the
          product and its listing.
        </p>
      </>
    ),
  },
  {
    id: "accounts",
    title: "Eligibility and Accounts",
    body: (
      <List>
        <li>You must be at least 13 years old to create an account.</li>
        <li>
          If you are under 18, you may only use Oakmonte with the permission of a parent or
          guardian, who agrees to these Terms on your behalf.
        </li>
        <li>You must be at least 16 years old to buy on Oakmonte.</li>
        <li>You must be at least 18 years old to open a store, sell or receive payouts.</li>
        <li>
          Give accurate information and keep it up to date. You are responsible for everything that
          happens on your account and for keeping your sign-in details, including any one-time codes
          we email you, to yourself. Tell us straight away at <Mail /> if you think someone else has
          used your account.
        </li>
        <li>
          When you check out on a store without signing in, we create a guest session on your device
          so you can follow your order and message the seller. These Terms apply to it in the same
          way.
        </li>
        <li>
          If Oakmonte staff set up a store for you, you take it over on your first sign-in and are
          responsible for it from then on. Change any password we gave you in Settings.
        </li>
      </List>
    ),
  },
  {
    id: "stores",
    title: "Your Store Website",
    body: (
      <List>
        <li>
          Your store gets an address on oakmonte.store. You may also connect a domain you own. You
          are responsible for keeping that domain registered and its DNS records pointing to us; if
          they lapse or change, your store stops loading there.
        </li>
        <li>
          Store names and addresses must not copy or impersonate another brand or person. We may
          reclaim an address that does, or one left unused for a long time.
        </li>
        <li>
          If you connect another platform (for example Shopify, Bumpa or Instagram) to bring in
          products or videos, you authorise us to read and copy that content for you, and you
          confirm you have the right to use it on Oakmonte. You can disconnect at any time.
        </li>
        <li>
          Themes, templates and design tools are provided for use on your Oakmonte store only.
        </li>
      </List>
    ),
  },
  {
    id: "content",
    title: "Your Content",
    body: (
      <>
        <p>
          You keep ownership of the videos, photos, text and other material you post ("your
          content").
        </p>
        <p>
          By posting, you give Oakmonte a worldwide, non-exclusive, royalty-free licence to host,
          store, copy, adapt (for example resizing, cropping, compressing or converting formats),
          display and distribute your content on the Platform, and to show it in promotion of the
          Platform or your store. This licence ends when you delete the content or your account,
          except for copies kept in backups for a limited time and copies we must keep by law.
        </p>
        <p>
          You confirm that you own your content or have every permission needed to post it,
          including the rights of anyone who appears in it and of any music, images or other
          material in it, and that it does not break the law or these Terms. We may remove content,
          or limit who can see it, if we believe it breaks these Terms or the law.
        </p>
      </>
    ),
  },
  {
    id: "buying",
    title: "Buying",
    body: (
      <List>
        <li>
          Prices are set by sellers and shown in Nigerian Naira (NGN). The item price, the delivery
          charge and the total are shown before you pay. Some sellers include payment fees in their
          prices.
        </li>
        <li>
          You pay through Paystack when you place the order. Oakmonte does not see or store your
          full card details. Your order is confirmed once Paystack tells us the payment succeeded.
          If you leave the payment page early, nothing is charged and your cart is kept.
        </li>
        <li>
          Give a correct delivery address and a phone number the courier can reach you on. A failed
          or repeated delivery caused by wrong details may cost extra.
        </li>
        <li>
          <B>Your delivery code.</B> Your order page shows a 6-digit delivery code. Only give it to
          whoever hands you the parcel, once it is in your hands. Giving the code, or tapping "I've
          received it", confirms the delivery and releases the seller's payment straight away.
        </li>
        <li>
          <B>Something wrong?</B> If an item arrives damaged, is the wrong item, or is materially
          different from its listing, report it from your order page. If the courier marked it
          delivered without your code, report within 48 hours to keep the seller's payment on hold
          while it is sorted out. In those cases the seller must accept a return within 7 days of
          delivery, pay for the return delivery, and refund you once the item is back. Returns for a
          change of mind are only available where the seller offers them.
        </li>
        <li>
          <B>If the seller doesn't send it.</B> If a paid order hasn't been sent after 7 days, you
          can ask for your money back from your order page. A seller may also decline an order; you
          are then refunded in full, including delivery.
        </li>
        <li>
          Refunds go back to your original payment method through Paystack and can take a few
          working days to reach you, depending on your bank.
        </li>
        <li>
          Nothing in these Terms limits the rights you have as a consumer under the Federal
          Competition and Consumer Protection Act 2018 or any other law that cannot be excluded by
          agreement.
        </li>
      </List>
    ),
  },
  {
    id: "delivery",
    title: "Delivery",
    body: (
      <List>
        <li>
          Orders are delivered either by a courier booked through Oakmonte or by the seller
          themselves. Couriers are independent companies, reached through our delivery partner
          Shipbubble. Their delivery estimates are guides, not promises.
        </li>
        <li>
          Courier prices are live quotes, shown at checkout. If a quote has expired by the time the
          seller books, we rebook within the amount you paid; we never charge you more after you
          have paid.
        </li>
        <li>
          While your order is on its way, your order page may show a tracking link and a phone
          number for the courier or rider, so you can arrange the delivery with them.
        </li>
        <li>
          Sellers must hand parcels only to the courier's rider, with the pickup PIN shown on the
          order, and must not ask the buyer for their delivery code before the parcel is in the
          buyer's hands.
        </li>
        <li>
          If a parcel is lost or damaged in transit, report it from the order page. We will work
          with the seller and the courier to have it replaced or refunded.
        </li>
      </List>
    ),
  },
  {
    id: "selling",
    title: "Selling",
    body: (
      <List>
        <li>
          Listings must be accurate and honest, including photos, videos, descriptions, sizes,
          condition, price and stock.
        </li>
        <li>
          Only sell genuine products you have the right to sell. Counterfeit, replica or stolen
          goods are forbidden.
        </li>
        <li>
          Accept or decline each paid order promptly, send it on time, and respond to buyers and to
          Oakmonte about your orders. If you cannot fulfil an order, decline it so the buyer is
          refunded. We may refund a buyer ourselves if an order is left unsent.
        </li>
        <li>
          <B>Fees.</B> Opening a store is free. On each sale, Oakmonte's commission is 3% of the
          item price and Paystack's processing fee of 1.5% is also deducted, 4.5% in total. Where
          you deliver an order yourself, the delivery charge is paid to you less the 1.5% processing
          fee. Courier charges go to the courier. The amount you receive is shown when you set your
          price, and you can choose to include the fees in the price buyers see. We will give you at
          least 14 days' notice before changing our fees.
        </li>
        <li>
          <B>Invite credit.</B> If someone opens a store through your invite link and their first
          order is delivered, we add commission credit to your account. The amount is shown on the
          Invite sellers page. Credit pays Oakmonte's commission on your own sales until it is used
          up; Paystack's fee still applies. It is not money: it cannot be withdrawn, transferred or
          sold. We may remove credit earned by inviting yourself, using fake accounts or placing
          fake orders.
        </li>
        <li>
          Payouts are sent to a Nigerian bank account in your name or your business's name. You are
          responsible for giving correct bank details; we are not responsible for a payout sent to
          an account number you entered wrongly.
        </li>
        <li>
          You are responsible for your own taxes and for complying with the laws that apply to your
          products and your business.
        </li>
        <li>
          Do not ask buyers to pay you outside Oakmonte for a sale that began on the Platform.
        </li>
        <li>
          Accounts with repeated late, declined or disputed orders may be shown less prominently,
          suspended or closed.
        </li>
      </List>
    ),
  },
  {
    id: "payments",
    title: "Payments, Held Funds and Payouts",
    body: (
      <>
        <p>
          Payments are processed by Paystack, a licensed payment service provider, and Paystack's
          own terms also apply. Oakmonte is not a bank. We collect the buyer's payment on the
          seller's behalf and hold it until the order is delivered. The seller's share (see Fees
          above) is then sent to their bank account:
        </p>
        <List>
          <li>
            <B>at once</B>, when the rider enters the buyer's delivery code or the buyer confirms
            they received it;
          </li>
          <li>
            <B>48 hours</B> after the courier reports it delivered without the code, unless the
            buyer reports a problem in that time;
          </li>
          <li>
            <B>7 days</B> after the courier collected it, if nobody has confirmed or reported
            anything by then.
          </li>
        </List>
        <p>
          When the seller delivers an order themselves, or no courier reports collecting it, the
          payment is only sent once the buyer's delivery code is entered or the buyer confirms they
          received it. If neither has happened 7 days after it was sent, we check with the buyer and
          the seller, then pay the seller or refund the buyer.
        </p>
        <p>
          If a seller changes the bank account their payouts go to, payouts to the new account start
          48 hours later. This protects sellers whose account someone else gets into.
        </p>
        <p>
          If the buyer reports a problem, or we reasonably suspect fraud or a breach of these Terms,
          the payment stays held until it is resolved. Bank transfers can occasionally be delayed or
          reversed by the banks; if a payout fails, we keep it owed to you and try again.
        </p>
        <p>
          If a payment is reversed by the buyer's bank or card issuer, or found to be fraudulent, or
          a buyer is refunded after the seller was paid, we may recover the amount from the seller's
          future payouts or ask the seller to repay it.
        </p>
      </>
    ),
  },
  {
    id: "disputes-between-users",
    title: "Problems with an Order",
    body: (
      <>
        <p>
          If something goes wrong with an order, the buyer and seller should first try to sort it
          out between them in Messages. If they cannot, either can ask Oakmonte to step in. We may
          look at the order details, delivery tracking, photos and the messages between buyer and
          seller about the order.
        </p>
        <p>
          We will decide in good faith whether held funds go to the seller or are refunded to the
          buyer. This decides only what happens to funds we hold; it does not stop either person
          from using any legal rights they have against the other.
        </p>
      </>
    ),
  },
  {
    id: "prohibited",
    title: "Prohibited Conduct and Items",
    body: (
      <>
        <p>You must not use Oakmonte to:</p>
        <List>
          <li>break any law, or help anyone else to;</li>
          <li>
            sell or promote counterfeit goods, stolen goods, weapons, drugs, alcohol or tobacco
            products, sexually explicit material, or anything else that is illegal to sell in
            Nigeria;
          </li>
          <li>
            post content that is sexual involving anyone under 18, hateful, harassing, threatening,
            violent, or that invades someone's privacy;
          </li>
          <li>impersonate any person, brand or store, or misrepresent your connection to them;</li>
          <li>post fake reviews, fake sales or invented scarcity;</li>
          <li>take payments outside the Platform for sales that began on it;</li>
          <li>misuse a delivery code or pickup PIN, or obtain one by tricking someone;</li>
          <li>post content you do not have the rights to;</li>
          <li>
            send spam, collect other users' personal information without permission, or use bots,
            scrapers or automated tools on the Platform;
          </li>
          <li>interfere with, probe or try to get around the Platform's security or features.</li>
        </List>
      </>
    ),
  },
  {
    id: "communications",
    title: "Messages and Notifications",
    body: (
      <List>
        <li>
          We send you messages about your account and orders by email, in the app and, if you turn
          them on, by push notification. These are part of the service. Marketing messages are only
          sent if you agree to them, and you can stop them at any time.
        </li>
        <li>
          Sign-in codes are sent by email and usually arrive within seconds. Some email apps file
          them under a separate tab (such as Gmail's Updates) or in spam.
        </li>
        <li>
          Messages between buyers, sellers and Oakmonte are only shown to the people in the
          conversation, but they are not end-to-end encrypted. Authorised Oakmonte staff can read
          them where needed to give support, resolve a problem with an order, keep people safe,
          investigate fraud or abuse, or comply with the law. Do not send card details, passwords or
          one-time codes in messages.
        </li>
      </List>
    ),
  },
  {
    id: "ip",
    title: "Intellectual Property and Takedowns",
    body: (
      <>
        <p>
          The Oakmonte name, logo, Platform design, themes and software belong to {COMPANY_NAME} and
          may not be used without our written permission, other than to run your store on Oakmonte.
        </p>
        <p>
          If you believe something on Oakmonte infringes your copyright, trade mark or other rights,
          email <Mail /> with: your contact details, the work or mark you own, a link to the content
          you are reporting, and a statement that you believe in good faith the use is not
          authorised. We will review it promptly and may remove the content. We close the accounts
          of people who repeatedly infringe others' rights.
        </p>
      </>
    ),
  },
  {
    id: "apps",
    title: "The Oakmonte Apps",
    body: (
      <List>
        <li>
          The Oakmonte apps for Android and iOS give you the same service as the website, and these
          Terms apply to them. App store terms (Google Play's or Apple's) also apply to downloading
          and updating the apps.
        </li>
        <li>
          These Terms are between you and Oakmonte, not Apple or Google. Apple and Google are not
          responsible for the apps or their content, have no duty to provide support or maintenance
          for them, and are not responsible for any claim about them. Apple and its subsidiaries may
          enforce these Terms against you as a third party for the iOS app.
        </li>
      </List>
    ),
  },
  {
    id: "termination",
    title: "Suspension and Closing Accounts",
    body: (
      <List>
        <li>
          You can delete your account at any time in Settings. Orders already placed still need to
          be completed, refunded or resolved under these Terms, and any money owed to you is still
          paid out.
        </li>
        <li>
          We may suspend or close an account or store, remove content, or withhold access to
          features if we reasonably believe the account has broken these Terms or the law, or puts
          other users or Oakmonte at risk. Where it is safe and lawful to do so, we will tell you
          why and give you a chance to respond.
        </li>
      </List>
    ),
  },
  {
    id: "disclaimers",
    title: "Disclaimers",
    body: (
      <p>
        We work hard to keep Oakmonte running well, but the Platform is provided "as is" and "as
        available". To the extent the law allows, we do not promise that it will always be available
        or free of errors, and we are not responsible for the products sellers list, what users
        post, or what users do. Estimates the Platform gives you, such as size suggestions from the
        smart size chart (a beta feature), suggested product weights, delivery times and delivery
        prices, are guides only.
      </p>
    ),
  },
  {
    id: "liability",
    title: "Limitation of Liability",
    body: (
      <>
        <p>To the extent the law allows:</p>
        <List>
          <li>
            Oakmonte is not liable for any indirect or consequential loss, or for loss of profit,
            revenue, business, goodwill or data.
          </li>
          <li>
            Our total liability to you for all claims connected with the Platform in any 12-month
            period is limited to the greater of the fees you paid to Oakmonte in that period or
            ₦50,000. This does not reduce what we owe you from funds we hold for you, such as a
            refund or a payout.
          </li>
        </List>
        <p>
          Nothing in these Terms limits liability for fraud, for death or personal injury caused by
          negligence, or for anything else that cannot be limited by law.
        </p>
      </>
    ),
  },
  {
    id: "indemnity",
    title: "Your Responsibility to Us",
    body: (
      <p>
        If someone makes a claim against Oakmonte because of your content, your products, your
        breach of these Terms or your breach of the law, you agree to cover the reasonable losses
        and costs we incur as a result.
      </p>
    ),
  },
  {
    id: "governing-law",
    title: "Governing Law and Disputes",
    body: (
      <>
        <p>These Terms are governed by the laws of the Federal Republic of Nigeria.</p>
        <p>
          If you have a dispute with Oakmonte, please contact us first at <Mail />. We will try to
          resolve it with you within 30 days. If we cannot, the dispute will be decided by the
          courts of Lagos State, Nigeria, unless the law gives you the right to bring it elsewhere.
        </p>
      </>
    ),
  },
  {
    id: "changes",
    title: "Changes to These Terms",
    body: (
      <p>
        We may update these Terms as Oakmonte changes. For important changes we will tell you in the
        app or by email at least 14 days before they take effect. Changes needed for legal or
        security reasons may take effect sooner. If you keep using Oakmonte after a change takes
        effect, you accept the updated Terms. If you do not agree, you can delete your account.
        Orders placed before a change follow the Terms in force when they were placed.
      </p>
    ),
  },
  {
    id: "general",
    title: "General",
    body: (
      <List>
        <li>
          These Terms and the Privacy Policy are the whole agreement between you and Oakmonte about
          the Platform.
        </li>
        <li>If any part of these Terms is found to be unenforceable, the rest still applies.</li>
        <li>If we do not enforce a right straight away, we can still enforce it later.</li>
        <li>
          You may not transfer your rights under these Terms. We may transfer ours to a company that
          takes over the Platform, and will tell you if we do.
        </li>
      </List>
    ),
  },
  {
    id: "contact",
    title: "Contact",
    body: (
      <p>
        {COMPANY_NAME}, Nigeria. Email: <Mail />. You can also message Oakmonte Support from
        Messages in the app.
      </p>
    ),
  },
];

function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      updated={TERMS_UPDATED}
      summary={
        <>
          <p>
            Oakmonte gives fashion sellers a store website with a video feed, checkout, delivery and
            payouts. Buyers buy from the seller, not from Oakmonte. Opening a store is free; sellers
            pay 4.5% of each sale (3% Oakmonte, 1.5% Paystack).
          </p>
          <p>
            Buyers' money is held until delivery and released when the buyer's delivery code is
            entered, 48 hours after a courier delivers without it, or 7 days after a courier
            collects it. Something wrong? Report it from your order page. Be honest, sell genuine
            products, and keep payments on Oakmonte.
          </p>
        </>
      }
      sections={SECTIONS}
    />
  );
}
