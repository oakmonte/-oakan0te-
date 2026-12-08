import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ChevronRight,
  Clapperboard,
  HandCoins,
  MessageCircle,
  PackageOpen,
  Phone,
  ShoppingBag,
  TrendingUp,
  Users,
} from "lucide-react";
import { DesktopPanel } from "@/components/store/DesktopPanel";
import { Eyebrow, QuietNote, SectionTitle } from "@/components/store/dashboard/sections";
import { useActiveStoreId } from "@/hooks/use-own-store";
import { authedFetch } from "@/lib/authed-fetch";
import {
  NOT_SELLING_DAYS,
  PERIOD_DAYS,
  percentChange,
  type CantBuyReason,
  type CheckoutLeaver,
  type GrowthData,
  type GrowthResponse,
  type LeftAtCheckout,
  type List,
  type PeriodDays,
  type PeriodStats,
  type ProductRef,
} from "@/lib/growth-insights";

export const Route = createFileRoute("/store/growth")({
  head: () => ({ meta: [{ title: "Growth — Oakmonte" }] }),
  component: GrowthPage,
});

const naira = (kobo: number) =>
  `₦${Math.round(kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** "40 min ago", "5 hours ago", "3 days ago". */
function ago(iso: string, now = Date.now()) {
  const mins = Math.max(1, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${plural(hours, "hour")} ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

/** Store -> Growth: what's selling, what's stuck, and what to do next, from
 *  the store's own orders, catalogue, videos and offers
 *  (lib/growth-insights.ts, /api/store/growth). Total sales and the day-by-day
 *  chart stay on the dashboard; this page is about acting on them. */
function GrowthPage() {
  const { storeId } = useActiveStoreId();
  const [data, setData] = useState<GrowthResponse | null | "error">(null);
  const [days, setDays] = useState<PeriodDays>(30);

  const load = useCallback(async () => {
    if (!storeId) return;
    setData(null);
    try {
      const res = await authedFetch(`/api/store/growth?storeId=${encodeURIComponent(storeId)}`);
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as GrowthResponse);
    } catch {
      setData("error");
    }
  }, [storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <DesktopPanel className="md:pb-8">
      <div className="flex flex-col gap-8 px-4 pt-6 pb-32 md:px-0 md:pt-0 md:pb-0">
        <header>
          <h1 className="sd-editorial text-[28px] leading-tight text-sd-ink">Growth</h1>
          <p className="mt-1 text-[14px] text-sd-ink-muted">
            What&apos;s selling, what&apos;s stuck, and what to do next.
          </p>
        </header>

        {data === null && <GrowthSkeleton />}
        {data === "error" && (
          <div role="alert" className="flex flex-col items-start gap-3">
            <QuietNote icon={AlertCircle}>
              Couldn&apos;t load your numbers. That&apos;s usually the connection.
            </QuietNote>
            <button
              type="button"
              onClick={() => void load()}
              className="h-11 rounded-full bg-sd-ink px-6 text-[14px] font-semibold text-sd-bg oak-motion-control active:scale-[0.97]"
            >
              Try again
            </button>
          </div>
        )}
        {data && data !== "error" && <GrowthBody data={data} days={days} onDays={setDays} />}
      </div>
    </DesktopPanel>
  );
}

function GrowthBody({
  data,
  days,
  onDays,
}: {
  data: GrowthResponse;
  days: PeriodDays;
  onDays: (d: PeriodDays) => void;
}) {
  const period = data.periods[days];
  const nothingListed = data.activeProducts === 0;

  return (
    <div className="flex flex-col gap-8 animate-in fade-in duration-300">
      {data.hasSales ? (
        <>
          <section aria-labelledby="g-numbers">
            <div className="flex items-center justify-between gap-3">
              <SectionTitle id="g-numbers">Your numbers</SectionTitle>
              <PeriodTabs value={days} onChange={onDays} />
            </div>
            <Numbers period={period} visitors={data.visitors?.[days] ?? null} />
          </section>
          <BestSellers period={period} />
          <FromVideos period={period} notInVideo={data.notInVideo} />
        </>
      ) : (
        <section aria-labelledby="g-first">
          <SectionTitle id="g-first">No sales yet</SectionTitle>
          <QuietNote icon={TrendingUp}>
            {nothingListed
              ? "Your numbers start with your first order, and that starts with your first product."
              : "Your numbers start with your first order. Until then, below is what's standing between your pieces and a buyer."}
          </QuietNote>
          {nothingListed && (
            <Link
              to="/store/products"
              className="mt-3 inline-block text-[14px] font-bold text-sd-accent-ink"
            >
              Add a product →
            </Link>
          )}
          {!!data.visitors?.[30].current && (
            <QuietNote icon={Users}>
              {plural(data.visitors[30].current, "person", "people")} visited your store in the last
              30 days.
            </QuietNote>
          )}
        </section>
      )}

      <LeftAtCheckoutSection
        left={period.leftAtCheckout}
        counts={data.checkout?.[days] ?? null}
        days={days}
      />

      {data.pendingOffers > 0 && (
        <Link
          to="/messages"
          className="flex items-center gap-3 rounded-2xl border border-sd-line-strong bg-sd-elevated p-4 oak-motion-control active:scale-[0.99]"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-sd-accent-tint">
            <HandCoins size={18} className="text-sd-accent-ink" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-sd-ink">
              {plural(data.pendingOffers, "offer")} waiting for you
            </span>
            <span className="block text-[13px] text-sd-ink-muted">
              A buyer who makes an offer is ready to buy. Answer in Messages.
            </span>
          </span>
          <ChevronRight size={18} className="shrink-0 text-sd-ink-faint" />
        </Link>
      )}

      <CantBuy list={data.cantBuy} />
      <LowStock list={data.lowStock} />
      <NotSelling list={data.notSelling} />
      {!data.hasSales && <NotInVideoSection list={data.notInVideo} />}

      {!nothingListed &&
        data.cantBuy.total === 0 &&
        data.lowStock.total === 0 &&
        data.notSelling.total === 0 && (
          <QuietNote icon={PackageOpen}>
            Every piece is priced, has a photo, is in stock and has sold recently. Nothing to fix.
          </QuietNote>
        )}

      {data.truncated && (
        <p className="text-[12px] text-sd-ink-faint">
          Your store has more history than this page reads at once, so some numbers are partial.
        </p>
      )}
    </div>
  );
}

// --- Numbers -------------------------------------------------------------------------

function PeriodTabs({ value, onChange }: { value: PeriodDays; onChange: (d: PeriodDays) => void }) {
  return (
    <div role="tablist" aria-label="Period" className="flex rounded-full bg-sd-soft p-0.5">
      {PERIOD_DAYS.map((d) => (
        <button
          key={d}
          type="button"
          role="tab"
          aria-selected={d === value}
          onClick={() => onChange(d)}
          className={`h-8 rounded-full px-3 text-[13px] font-semibold oak-motion-control ${
            d === value ? "bg-sd-accent text-sd-on-accent" : "text-sd-ink-muted"
          }`}
        >
          {d}D
        </button>
      ))}
    </div>
  );
}

function Numbers({
  period,
  visitors,
}: {
  period: PeriodStats;
  /** Null when PostHog isn't set up: the tile is left out. */
  visitors: { current: number; previous: number } | null;
}) {
  const { current: c, previous: p, days } = period;
  const avg = c.orders ? Math.round(c.salesKobo / c.orders) : 0;
  // Buyers can exceed visitors (an order from a link to checkout, a visit
  // before tracking began), so the share is capped rather than shown as 140%.
  const bought =
    visitors && visitors.current > 0
      ? Math.min(100, Math.round((c.buyers / visitors.current) * 100))
      : null;
  return (
    <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
      {visitors && (
        <div className="col-span-2 md:col-span-4">
          <Tile
            label="Visitors"
            value={visitors.current.toLocaleString()}
            note={
              bought !== null
                ? `people who opened your store · ${bought}% of them bought`
                : "people who opened your store"
            }
            change={percentChange(visitors.current, visitors.previous)}
            days={days}
            had={visitors.previous > 0}
          />
        </div>
      )}
      <Tile
        label="Sales"
        value={naira(c.salesKobo)}
        note="what you receive, after fees"
        change={percentChange(c.salesKobo, p.salesKobo)}
        days={days}
        had={p.salesKobo > 0}
      />
      <Tile
        label="Orders"
        value={c.orders.toLocaleString()}
        note={c.orders ? `${naira(avg)} each on average` : undefined}
        change={percentChange(c.orders, p.orders)}
        days={days}
        had={p.orders > 0}
      />
      <Tile
        label="Pieces sold"
        value={c.units.toLocaleString()}
        change={percentChange(c.units, p.units)}
        days={days}
        had={p.units > 0}
      />
      <Tile
        label="Returning buyers"
        value={c.returningBuyers.toLocaleString()}
        note={c.buyers ? `of ${plural(c.buyers, "buyer")}` : undefined}
        change={percentChange(c.returningBuyers, p.returningBuyers)}
        days={days}
        had={p.returningBuyers > 0}
      />
    </div>
  );
}

function Tile({
  label,
  value,
  note,
  change,
  days,
  had,
}: {
  label: string;
  value: string;
  note?: string;
  change: number | null;
  days: number;
  had: boolean;
}) {
  return (
    <div className="flex flex-col rounded-2xl border border-sd-line bg-sd-elevated p-4">
      <Eyebrow>{label}</Eyebrow>
      <p className="sd-editorial mt-2 text-[26px] leading-none tracking-[-0.02em] tabular-nums text-sd-ink">
        {value}
      </p>
      {note && <p className="mt-1.5 text-[12px] leading-snug text-sd-ink-muted">{note}</p>}
      <p
        className={`mt-auto pt-2 text-[12px] font-semibold ${
          change === null || change === 0
            ? "text-sd-ink-faint"
            : change > 0
              ? "text-sd-success-ink"
              : "text-sd-danger-ink"
        }`}
      >
        {change === null
          ? had
            ? `vs ${days} days before`
            : `nothing the ${days} days before`
          : change === 0
            ? `same as the ${days} days before`
            : `${change > 0 ? "▲" : "▼"} ${Math.abs(change)}% vs ${days} days before`}
      </p>
    </div>
  );
}

// --- Selling -----------------------------------------------------------------------------

function BestSellers({ period }: { period: PeriodStats }) {
  return (
    <section aria-labelledby="g-best">
      <SectionTitle id="g-best">Best sellers</SectionTitle>
      {period.bestSellers.length === 0 ? (
        <QuietNote icon={TrendingUp}>No sales in the last {period.days} days.</QuietNote>
      ) : (
        <Rows>
          {period.bestSellers.map((p, i) => (
            <ProductRow
              key={p.productId ?? `${p.title}-${i}`}
              product={p}
              rank={i + 1}
              detail={`${plural(p.units, "sold", "sold")} · ${naira(p.salesKobo)}`}
            />
          ))}
        </Rows>
      )}
    </section>
  );
}

function FromVideos({ period, notInVideo }: { period: PeriodStats; notInVideo: List<ProductRef> }) {
  const v = period.fromVideos;
  const share = v.allKobo ? Math.round((v.linkedKobo / v.allKobo) * 100) : 0;
  return (
    <section aria-labelledby="g-videos">
      <SectionTitle id="g-videos">Sales from your videos</SectionTitle>
      <div className="mt-3 rounded-2xl border border-sd-line bg-sd-elevated p-4">
        {v.allKobo === 0 ? (
          <p className="text-[14px] leading-relaxed text-sd-ink-muted">
            No sales in the last {period.days} days to compare yet.
          </p>
        ) : (
          <>
            <p className="sd-editorial text-[26px] leading-none tabular-nums text-sd-ink">
              {share}%
            </p>
            <p className="mt-2 text-[14px] leading-relaxed text-sd-ink-muted">
              {naira(v.linkedKobo)} of {naira(v.allKobo)} in sales was pieces you&apos;d put in a
              video ({plural(v.orders, "order")}).
            </p>
          </>
        )}
        <p className="mt-3 text-[12px] leading-relaxed text-sd-ink-faint">
          Buyers find your pieces in your video feed, with the products on every video.
        </p>
      </div>
      <NotInVideoList list={notInVideo} />
    </section>
  );
}

function NotInVideoSection({ list }: { list: List<ProductRef> }) {
  if (list.total === 0) return null;
  return (
    <section aria-labelledby="g-novideo">
      <SectionTitle id="g-novideo">Not in a video yet</SectionTitle>
      <p className="mt-1 text-[13px] text-sd-ink-muted">
        Buyers find pieces in your video feed. Link these in a video.
      </p>
      <NotInVideoList list={list} bare />
    </section>
  );
}

function NotInVideoList({ list, bare = false }: { list: List<ProductRef>; bare?: boolean }) {
  if (list.total === 0) return null;
  return (
    <div className="mt-4">
      {!bare && (
        <p className="text-[14px] font-semibold text-sd-ink">
          {plural(list.total, "piece")} not in any video yet
        </p>
      )}
      <Rows>
        {list.rows.map((p) => (
          <ProductRow key={p.productId} product={p} detail="Not linked in a video" />
        ))}
      </Rows>
      <More shown={list.rows.length} total={list.total} />
      <Link
        to="/create"
        className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-sd-accent text-[15px] font-semibold text-sd-on-accent oak-motion-control active:scale-[0.98]"
      >
        <Clapperboard size={17} />
        Make a video
      </Link>
    </div>
  );
}

// --- Left at checkout -----------------------------------------------------------------------

function LeftAtCheckoutSection({
  left,
  counts,
  days,
}: {
  left: LeftAtCheckout;
  /** Opened checkout / left before Pay (PostHog); null when not set up. */
  counts: { opened: number; leftBeforePay: number } | null;
  days: PeriodDays;
}) {
  const before = counts && counts.opened > 0 ? counts : null;
  if (left.people === 0 && left.cameBack === 0 && !before) return null;
  return (
    <section aria-labelledby="g-left">
      <SectionTitle id="g-left">Left at checkout</SectionTitle>
      <p className="mt-1 text-[13px] text-sd-ink-muted">
        Started buying and didn&apos;t finish. Last {days} days.
      </p>
      {before && (
        <div className="mt-3 rounded-2xl border border-sd-line bg-sd-elevated p-4">
          <p className="text-[14px] font-semibold text-sd-ink">Left before Pay</p>
          <p className="sd-editorial mt-2 text-[26px] leading-none tabular-nums text-sd-ink">
            {before.leftBeforePay.toLocaleString()}
            <span className="text-[17px] text-sd-ink-muted">
              {" "}
              of {before.opened.toLocaleString()}
            </span>
          </p>
          <p className="mt-2 text-[14px] leading-relaxed text-sd-ink-muted">
            {before.opened === 1 ? "person who opened" : "people who opened"} checkout left before
            tapping Pay. They didn&apos;t leave a name or number, so only the count shows.
          </p>
        </div>
      )}
      {left.people > 0 && (
        <div className="mt-3 rounded-2xl border border-sd-line bg-sd-elevated p-4">
          <p className="text-[14px] font-semibold text-sd-ink">Tapped Pay, didn&apos;t pay</p>
          <p className="sd-editorial mt-2 text-[26px] leading-none tabular-nums text-sd-ink">
            {naira(left.kobo)}
          </p>
          <p className="mt-2 text-[14px] leading-relaxed text-sd-ink-muted">
            left in the bags of {plural(left.people, "person", "people")}. They were one tap from
            buying: a friendly message often brings them back.
          </p>
          {left.cameBack > 0 && (
            <p className="mt-2 text-[13px] font-semibold text-sd-success-ink">
              {plural(left.cameBack, "more person", "more people")} came back later and paid.
            </p>
          )}
        </div>
      )}
      {left.people === 0 && left.cameBack > 0 && (
        <QuietNote icon={ShoppingBag}>
          {plural(left.cameBack, "person", "people")} who tapped Pay without paying came back later
          and paid. Nobody&apos;s waiting on you.
        </QuietNote>
      )}

      {left.leavers.total > 0 && (
        <>
          <p className="mt-5 text-[14px] font-semibold text-sd-ink">Who left</p>
          <ul className="mt-2 flex flex-col gap-3">
            {left.leavers.rows.map((l) => (
              <LeaverCard key={l.orderId} leaver={l} />
            ))}
          </ul>
          {left.leavers.total > left.leavers.rows.length && (
            <Link
              to="/store/orders"
              search={{ tab: "unpaid" }}
              className="mt-2 inline-block text-[13px] font-semibold text-sd-accent-ink"
            >
              And {left.leavers.total - left.leavers.rows.length} more under Not paid in Orders →
            </Link>
          )}
        </>
      )}

      {left.pieces.total > 0 && (
        <>
          <p className="mt-5 text-[14px] font-semibold text-sd-ink">What they left</p>
          <Rows>
            {left.pieces.rows.map((p, i) => (
              <ProductRow
                key={p.productId ?? `${p.title}-${i}`}
                product={p}
                detail={`Left by ${plural(p.people, "person", "people")} · ${naira(p.kobo)}`}
              />
            ))}
          </Rows>
          <More shown={left.pieces.rows.length} total={left.pieces.total} />
        </>
      )}
    </section>
  );
}

/** The pieces in a bag, said in one line: "Ankara wrap dress", "Ankara wrap
 *  dress and 2 more", with quantities over one. */
function bagLine(items: CheckoutLeaver["items"]) {
  if (items.length === 0) return "Their bag";
  const first = items[0];
  const name = first.quantity > 1 ? `${first.quantity} × ${first.title}` : first.title;
  return items.length === 1 ? name : `${name} and ${items.length - 1} more`;
}

/** wa.me wants the number as digits with the country code, and takes a
 *  message to start the chat with. */
function whatsappLink(l: CheckoutLeaver) {
  const digits = (l.phone ?? "").replace(/\D/g, "").replace(/^0/, "234");
  const first = l.name.split(/\s+/)[0] || "there";
  const piece = l.items[0]?.title;
  const text = piece
    ? `Hi ${first}, you were about to get ${piece} from my store. Can I help you finish your order?`
    : `Hi ${first}, you were about to order from my store. Can I help you finish?`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function LeaverCard({ leaver: l }: { leaver: CheckoutLeaver }) {
  const cover = l.items.find((it) => it.imageUrl)?.imageUrl ?? null;
  return (
    <li className="overflow-hidden rounded-2xl border border-sd-line bg-sd-elevated">
      <Link
        to="/store/orders/$orderId"
        params={{ orderId: l.orderId }}
        className="flex items-center gap-3 px-4 pt-4 pb-3 oak-motion-control active:bg-sd-soft"
      >
        <Thumb url={cover} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[15px] font-semibold text-sd-ink">{l.name}</span>
            <span className="shrink-0 text-[12px] text-sd-ink-faint">{ago(l.at)}</span>
          </span>
          <span className="block truncate text-[13px] text-sd-ink-muted">{bagLine(l.items)}</span>
          <span className="block text-[13px] font-semibold tabular-nums text-sd-ink">
            {naira(l.itemsKobo)}
            {l.tries > 1 && (
              <span className="text-sd-attention-ink"> · tried to pay {l.tries} times</span>
            )}
          </span>
        </span>
        <ChevronRight size={17} className="shrink-0 text-sd-ink-faint" />
      </Link>
      {l.phone && (
        <div className="flex gap-2 px-4 pb-4">
          <a
            href={whatsappLink(l)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-sd-accent text-[14px] font-semibold text-sd-on-accent oak-motion-control active:scale-[0.98]"
          >
            <MessageCircle size={17} />
            WhatsApp
          </a>
          <a
            href={`tel:${l.phone.replace(/[^\d+]/g, "")}`}
            className="flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-sd-soft text-[14px] font-semibold text-sd-ink oak-motion-control active:scale-[0.98]"
          >
            <Phone size={16} />
            Call
          </a>
        </div>
      )}
    </li>
  );
}

// --- Stuck ----------------------------------------------------------------------------------

const REASON: Record<CantBuyReason, string> = {
  price: "No price",
  photo: "No photo",
  "sold-out": "Sold out",
};

function CantBuy({ list }: { list: GrowthData["cantBuy"] }) {
  if (list.total === 0) return null;
  return (
    <section aria-labelledby="g-cantbuy">
      <SectionTitle id="g-cantbuy">Can&apos;t be bought</SectionTitle>
      <p className="mt-1 text-[13px] text-sd-ink-muted">
        Live, but a buyer can&apos;t check out {list.total === 1 ? "this piece" : "these"}.
      </p>
      <Rows>
        {list.rows.map((p) => (
          <ProductRow
            key={p.productId}
            product={p}
            detail={p.reasons.map((r) => REASON[r]).join(" · ")}
            tone="danger"
          />
        ))}
      </Rows>
      <More shown={list.rows.length} total={list.total} />
    </section>
  );
}

function LowStock({ list }: { list: GrowthData["lowStock"] }) {
  if (list.total === 0) return null;
  return (
    <section aria-labelledby="g-low">
      <SectionTitle id="g-low">Running low</SectionTitle>
      <p className="mt-1 text-[13px] text-sd-ink-muted">Restock before buyers find them gone.</p>
      <Rows>
        {list.rows.map((p) => (
          <ProductRow
            key={p.variantId}
            product={p}
            title={p.variantLabel ? `${p.title} · ${p.variantLabel}` : p.title}
            detail={p.left === 0 ? "Sold out" : `${p.left} left`}
            tone={p.left === 0 ? "danger" : "attention"}
          />
        ))}
      </Rows>
      <More shown={list.rows.length} total={list.total} />
    </section>
  );
}

function NotSelling({ list }: { list: GrowthData["notSelling"] }) {
  if (list.total === 0) return null;
  return (
    <section aria-labelledby="g-stuck">
      <SectionTitle id="g-stuck">Not selling</SectionTitle>
      <p className="mt-1 text-[13px] text-sd-ink-muted">
        No sale in {NOT_SELLING_DAYS} days. Put them in a video, or check the price and photos.
      </p>
      <Rows>
        {list.rows.map((p) => (
          <ProductRow
            key={p.productId}
            product={p}
            detail={`Listed ${plural(p.listedDaysAgo, "day")} ago`}
          />
        ))}
      </Rows>
      <More shown={list.rows.length} total={list.total} />
    </section>
  );
}

// --- Pieces ---------------------------------------------------------------------------------

function Rows({ children }: { children: ReactNode }) {
  return (
    <ul className="mt-3 divide-y divide-sd-line overflow-hidden rounded-2xl border border-sd-line bg-sd-elevated">
      {children}
    </ul>
  );
}

function ProductRow({
  product,
  title,
  detail,
  rank,
  tone,
}: {
  product: { productId: string | null; title: string; imageUrl: string | null };
  title?: string;
  detail: string;
  rank?: number;
  tone?: "danger" | "attention";
}) {
  const body = (
    <>
      {rank !== undefined && (
        <span className="w-4 shrink-0 text-center text-[13px] font-semibold tabular-nums text-sd-ink-faint">
          {rank}
        </span>
      )}
      <Thumb url={product.imageUrl} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium text-sd-ink">
          {title ?? product.title}
        </span>
        <span
          className={`block truncate text-[13px] ${
            tone === "danger"
              ? "font-semibold text-sd-danger-ink"
              : tone === "attention"
                ? "font-semibold text-sd-attention-ink"
                : "text-sd-ink-muted"
          }`}
        >
          {detail}
        </span>
      </span>
    </>
  );
  // A sold piece that has since been deleted has no page to open.
  if (!product.productId) {
    return <li className="flex items-center gap-3 px-4 py-3">{body}</li>;
  }
  return (
    <li>
      <Link
        to="/store/products/$id"
        params={{ id: product.productId }}
        className="flex items-center gap-3 px-4 py-3 oak-motion-control active:bg-sd-soft"
      >
        {body}
        <ChevronRight size={17} className="shrink-0 text-sd-ink-faint" />
      </Link>
    </li>
  );
}

function Thumb({ url }: { url: string | null }) {
  if (!url) {
    return (
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-sd-soft">
        <PackageOpen size={18} className="text-sd-ink-faint" />
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      className="h-11 w-11 shrink-0 rounded-xl bg-sd-soft object-cover"
    />
  );
}

function More({ shown, total }: { shown: number; total: number }) {
  if (total <= shown) return null;
  return (
    <Link
      to="/store/products"
      className="mt-2 inline-block text-[13px] font-semibold text-sd-accent-ink"
    >
      And {total - shown} more in Products →
    </Link>
  );
}

function GrowthSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <span className="sr-only" role="status">
        Loading your numbers
      </span>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="sd-skeleton h-[112px] rounded-2xl" />
        ))}
      </div>
      <div className="sd-skeleton h-6 w-40 rounded" />
      <div className="sd-skeleton h-[180px] rounded-2xl" />
    </div>
  );
}
