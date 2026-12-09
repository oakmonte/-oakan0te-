// The rider page's look (oakmonte.store/rider).

/** Head for a rider page: never indexed, white status bar like the landing
 *  page (surface.ts), and the landing's fonts. */
export function riderHead(title: string) {
  return {
    meta: [
      { title },
      { name: "robots", content: "noindex, nofollow" },
      { name: "theme-color", content: "#ffffff" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" as const },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Manrope:wght@400;500;600;700;800&display=swap",
      },
    ],
  };
}

/* Dressed like the landing page (routes/index.tsx's .oak-sellers): white with
 * the same soft blue gradient, grid, Manrope, DM Mono labels,
 * a Georgia italic word in the headline, and the blue pill button. Scoped
 * here rather than shared, as the landing keeps its CSS to itself. */
export const RIDER_CSS = `
.oak-rider{--blue:#2151F5;--primary:#1455d9;--ink:#111827;--muted:#475467;--faint:#98a2b3;--line:#d8dee8;
  position:relative;min-height:100dvh;overflow:hidden;color:var(--ink);font-family:'Manrope',sans-serif;
  background:linear-gradient(120deg,#fff 0%,#f4f7fb 52%,#eaf1ff 100%);
  padding:calc(env(safe-area-inset-top) + 22px) 22px calc(env(safe-area-inset-bottom) + 40px)}
.oak-rider-grid{position:absolute;inset:0;opacity:.5;pointer-events:none;
  background-image:linear-gradient(rgba(20,85,217,.08) 1px,transparent 1px),linear-gradient(90deg,rgba(20,85,217,.08) 1px,transparent 1px);
  background-size:88px 88px;mask-image:linear-gradient(160deg,black,transparent 70%)}
.oak-rider-inner{position:relative;z-index:1;margin:0 auto;max-width:440px;display:flex;flex-direction:column}
.oak-rider-mark{display:flex;align-items:baseline}
.oak-rider-mark img{height:34px;width:auto;transform:translateY(3px)}
.oak-rider-word{font-family:'Inter',ui-sans-serif,system-ui,sans-serif;font-size:21px;letter-spacing:-.01em;line-height:1}
.oak-rider-steps{margin:28px 0 0;padding:4px;list-style:none;display:grid;grid-template-columns:1fr 1fr;gap:4px;border:1px solid var(--line);border-radius:999px;background:rgba(255,255,255,.82);backdrop-filter:blur(12px)}
.oak-rider-step{border:0;background:transparent;cursor:pointer;transition:background .25s cubic-bezier(.22,1,.36,1),color .25s cubic-bezier(.22,1,.36,1);display:flex;align-items:center;justify-content:center;gap:8px;height:40px;border-radius:999px;font-size:14px;font-weight:700;color:var(--faint)}
.oak-rider-step-dot{display:grid;place-items:center;width:20px;height:20px;border-radius:50%;border:1.5px solid currentColor;font:500 11px 'DM Mono',monospace}
.oak-rider-step.is-on{background:var(--blue);color:#fff}
.oak-rider-step.is-done{color:var(--blue)}
.oak-rider-step.is-done .oak-rider-step-dot{background:var(--blue);border-color:var(--blue);color:#fff}
.oak-rider-steps + .oak-rider-title{margin-top:26px}
.oak-rider-title{margin:48px 0 26px;font-size:clamp(46px,14vw,72px);line-height:.9;letter-spacing:-.07em;word-spacing:.1em;font-weight:600}
.oak-rider-title em{font-family:Georgia,serif;font-weight:400;color:var(--blue)}
.oak-rider-card{border:1px solid var(--line);border-radius:22px;background:rgba(255,255,255,.82);backdrop-filter:blur(12px);padding:16px 18px}
.oak-rider-skeleton{height:180px;animation:oakRiderPulse 1.4s ease-in-out infinite}
@keyframes oakRiderPulse{50%{opacity:.55}}
.oak-rider-label{font:11px 'DM Mono',monospace;letter-spacing:.04em;color:var(--muted)}
.oak-rider-parcel{margin-top:6px;font-size:17px;font-weight:700;letter-spacing:-.01em}
.oak-rider-note{margin-top:12px;border-radius:16px;background:#eaf1ff;color:#1e3a8a;padding:12px 16px;font-size:14px;line-height:1.5}
.oak-rider-form{margin-top:22px;display:flex;flex-direction:column;gap:12px}
.oak-rider-prompt{font-size:15px;line-height:1.55;color:var(--muted)}
.oak-rider-code{height:68px;width:100%;border:1px solid var(--line);border-radius:20px;background:#fff;text-align:center;
  font:600 30px 'Manrope',sans-serif;letter-spacing:.3em;font-variant-numeric:tabular-nums;color:var(--ink);outline:none;
  transition:border-color .25s cubic-bezier(.22,1,.36,1),box-shadow .25s cubic-bezier(.22,1,.36,1)}
.oak-rider-code-long{font-size:26px;letter-spacing:.08em}
.oak-rider-code::placeholder{color:#c5ccd8}
.oak-rider-code:focus{border-color:var(--blue);box-shadow:0 0 0 4px rgba(33,81,245,.12)}
.oak-rider-error{font-size:14px;color:#b42318}
.oak-rider-pill{height:54px;border-radius:999px;background:var(--blue);color:#fff;font-size:15px;font-weight:800;border:0;
  transition:transform .15s cubic-bezier(.22,1,.36,1),opacity .25s}
.oak-rider-pill:active{transform:scale(.97)}
.oak-rider-pill:disabled{opacity:.35}
.oak-rider-pill-ghost{height:44px;padding:0 22px;border-radius:999px;border:1px solid var(--line);background:#fff;font-size:14px;font-weight:700}
.oak-rider-foot{font-size:13px;line-height:1.55;color:var(--faint)}
.oak-rider-muted{font-size:15px;line-height:1.55;color:var(--muted)}
.oak-rider-result{margin-top:26px;display:flex;flex-direction:column;align-items:flex-start;gap:8px}
.oak-rider-tick{display:grid;place-items:center;width:56px;height:56px;border-radius:50%;background:var(--blue);color:#fff;box-shadow:0 0 0 8px rgba(33,81,245,.1)}
.oak-rider-result-title{margin-top:6px;font-size:24px;font-weight:700;letter-spacing:-.02em}
@media (prefers-reduced-motion:reduce){.oak-rider-skeleton{animation:none}}
`;
