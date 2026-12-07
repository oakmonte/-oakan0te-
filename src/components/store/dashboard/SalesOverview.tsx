import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Link } from "@tanstack/react-router";
import { TrendingUp } from "lucide-react";
import { authedFetch } from "@/lib/authed-fetch";
import type { SalesDay, SalesSummary } from "@/lib/sales-summary";
import { Eyebrow, QuietNote, SectionTitle, TotalSales } from "./sections";

const PERIODS = [
  { days: 7, label: "7D", phrase: "last 7 days" },
  { days: 30, label: "30D", phrase: "last 30 days" },
  { days: 90, label: "90D", phrase: "last 90 days" },
] as const;

const naira = (kobo: number) =>
  `₦${Math.round(kobo / 100).toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;

const dayLabel = (date: string, withWeekday = false) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", {
    ...(withWeekday ? { weekday: "short" } : {}),
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** Total sales and the sales chart, from /api/store/sales. A store with no
 *  sales keeps the first-run card and the quiet note: no ₦0, no empty axes. */
export function SalesOverview({ storeId, onShare }: { storeId: string; onShare: () => void }) {
  const [summary, setSummary] = useState<SalesSummary | null | "error">(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await authedFetch(`/api/store/sales?storeId=${encodeURIComponent(storeId)}`);
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as SalesSummary;
        if (!cancelled) setSummary(body);
      } catch {
        if (!cancelled) setSummary("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeId]);

  if (summary === null) return <SalesSkeleton />;
  if (summary === "error") {
    return (
      <section aria-labelledby="sd-analytics">
        <SectionTitle id="sd-analytics">Sales analytics</SectionTitle>
        <QuietNote icon={TrendingUp}>
          Couldn&apos;t load your sales. Reopen this page to try again.
        </QuietNote>
      </section>
    );
  }
  if (summary.totalOrders === 0) {
    return (
      <>
        <TotalSales onShare={onShare} />
        <section aria-labelledby="sd-analytics">
          <SectionTitle id="sd-analytics">Sales analytics</SectionTitle>
          <QuietNote icon={TrendingUp}>Your sales chart starts with your first order.</QuietNote>
        </section>
      </>
    );
  }
  return (
    <>
      <section
        aria-labelledby="sd-sales"
        className="sd-hero relative overflow-hidden rounded-3xl border-2 border-sd-line-strong bg-sd-hero-bg p-5"
      >
        <Eyebrow>Total sales</Eyebrow>
        <h2
          id="sd-sales"
          className="sd-editorial mt-3 text-[34px] leading-none tracking-[-0.02em] tabular-nums text-sd-ink"
        >
          {naira(summary.totalKobo)}
        </h2>
        <p className="mt-2 text-[14px] leading-relaxed text-sd-ink-muted">
          {summary.totalOrders.toLocaleString()} {summary.totalOrders === 1 ? "order" : "orders"} ·
          what you receive, after fees
        </p>
        <Link
          to="/store/orders"
          className="mt-4 inline-block text-[14px] font-bold text-sd-accent-ink"
        >
          See orders →
        </Link>
      </section>
      <SalesChart days={summary.days} />
    </>
  );
}

function SalesChart({ days }: { days: SalesDay[] }) {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>(PERIODS[0]);
  const [picked, setPicked] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);

  const shown = useMemo(() => days.slice(-period.days), [days, period]);
  const periodKobo = shown.reduce((sum, d) => sum + d.kobo, 0);
  const periodOrders = shown.reduce((sum, d) => sum + d.orders, 0);
  const max = Math.max(...shown.map((d) => d.kobo), 1);

  const W = 320;
  const H = 132;
  const slot = W / shown.length;
  const gap = shown.length > 60 ? 1 : shown.length > 20 ? 2 : 6;
  const bar = Math.max(slot - gap, 1.5);

  function pick(e: PointerEvent<SVGSVGElement>) {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return;
    const i = Math.floor(((e.clientX - box.left) / box.width) * shown.length);
    setPicked(Math.min(Math.max(i, 0), shown.length - 1));
  }

  const day = picked !== null ? shown[picked] : null;

  return (
    <section aria-labelledby="sd-analytics">
      <div className="flex items-center justify-between gap-3">
        <SectionTitle id="sd-analytics">Sales analytics</SectionTitle>
        <div role="tablist" className="flex rounded-full bg-sd-soft p-0.5">
          {PERIODS.map((p) => (
            <button
              key={p.days}
              type="button"
              role="tab"
              aria-selected={p.days === period.days}
              onClick={() => {
                setPeriod(p);
                setPicked(null);
              }}
              className={`h-8 rounded-full px-3 text-[13px] font-semibold oak-motion-control ${
                p.days === period.days ? "bg-sd-accent text-sd-on-accent" : "text-sd-ink-muted"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 rounded-2xl border border-sd-line bg-sd-elevated p-4">
        {/* What the chart says, in words: the period, or the day under the
            finger. Fixed height so the chart doesn't jump between the two. */}
        <div className="h-[52px]" aria-live="polite">
          <p className="text-[24px] font-bold leading-tight tracking-[-0.02em] tabular-nums text-sd-ink">
            {naira(day ? day.kobo : periodKobo)}
          </p>
          <p className="mt-0.5 text-[13px] text-sd-ink-muted">
            {day
              ? `${dayLabel(day.date, true)} · ${day.orders} ${day.orders === 1 ? "order" : "orders"}`
              : `${periodOrders} ${periodOrders === 1 ? "order" : "orders"} in the ${period.phrase}`}
          </p>
        </div>

        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="mt-3 block h-[132px] w-full"
          style={{ touchAction: "pan-y" }}
          role="img"
          aria-label={`Sales per day, ${period.phrase}`}
          onPointerDown={pick}
          onPointerMove={(e) => {
            if (e.buttons || e.pointerType === "mouse") pick(e);
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") setPicked(null);
          }}
        >
          {[0.5, 1].map((f) => (
            <line
              key={f}
              x1={0}
              x2={W}
              y1={H - (H - 4) * f}
              y2={H - (H - 4) * f}
              stroke="var(--sd-chart-grid)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {shown.map((d, i) => {
            const h = d.kobo > 0 ? Math.max(((H - 4) * d.kobo) / max, 3) : 2;
            const dim = picked !== null && picked !== i;
            return (
              <rect
                key={d.date}
                x={i * slot + (slot - bar) / 2}
                y={H - h}
                width={bar}
                height={h}
                rx={Math.min(bar / 2, 3)}
                fill={d.kobo > 0 ? "var(--sd-chart-line)" : "var(--sd-chart-grid)"}
                opacity={dim ? 0.35 : 1}
              />
            );
          })}
        </svg>
        <div className="mt-2 flex justify-between text-[12px] text-sd-ink-muted">
          <span>{dayLabel(shown[0].date)}</span>
          <span>Today</span>
        </div>
      </div>
    </section>
  );
}

function SalesSkeleton() {
  return (
    <>
      <div className="h-[150px] animate-pulse rounded-3xl bg-sd-soft" />
      <div className="h-[260px] animate-pulse rounded-2xl bg-sd-soft" />
    </>
  );
}
