import { useEffect, useRef } from "react";

/** The end of a long list of products: brings in the next ones as it comes into
 *  view. Also a button, for when it's already in view or the last try failed. */
export function MoreProducts({
  color,
  borderColor,
  loading,
  failed,
  onMore,
}: {
  color: string;
  borderColor: string;
  loading: boolean;
  failed: boolean;
  onMore: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const more = useRef(onMore);
  more.current = onMore;

  useEffect(() => {
    // After a failure it waits to be tapped, or it would retry for ever.
    if (loading || failed || !ref.current) return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) more.current();
    });
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, [loading, failed]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={onMore}
      disabled={loading}
      className="mt-4 h-12 w-full rounded-xl border text-[15px] font-semibold transition-transform duration-150 active:scale-[0.98]"
      style={{ color, borderColor }}
    >
      {loading ? "Loading…" : failed ? "Couldn't load more. Tap to try again" : "Show more"}
    </button>
  );
}
