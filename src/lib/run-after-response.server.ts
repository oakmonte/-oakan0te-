type RequestContext = { get?: () => { waitUntil?: (work: Promise<unknown>) => void } | undefined };

/** Carries on with `work` after the answer has gone out. Vercel stops a function
 *  at its answer unless told to wait; this is what its own waitUntil() does. */
export function runAfterResponse(work: Promise<unknown>) {
  const safe = work.catch((err) => console.error("background work failed", err));
  const key = Symbol.for("@vercel/request-context");
  const context = (globalThis as Record<symbol, unknown>)[key] as RequestContext | undefined;
  context?.get?.()?.waitUntil?.(safe);
}
