// The caller's IP, for per-network rate limits. On Vercel all three headers
// carry the client address and Vercel overwrites them, so a client can't spoof
// one. x-vercel-forwarded-for comes first because it survives a proxy put in
// front of Vercel later (which could rewrite x-forwarded-for).
export function clientIp(request: Request): string {
  const h = request.headers;
  const first = (v: string | null) => v?.split(",")[0]?.trim() || null;
  return (
    first(h.get("x-vercel-forwarded-for")) ??
    first(h.get("x-real-ip")) ??
    first(h.get("x-forwarded-for")) ??
    "unknown"
  );
}
