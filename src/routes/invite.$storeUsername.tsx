import { useEffect } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ogImageMeta } from "@/lib/og-image";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { rememberInviter } from "@/lib/referrals";

// Where a seller's invite link lands: who invited you, what Oakmonte is, and
// one way on. Remembers the inviter until this visitor opens a store
// (name-your-store.tsx claims it). An unknown or renamed store still shows the
// page, without a name, so an old link isn't a dead end.
export const Route = createFileRoute("/invite/$storeUsername")({
  loader: async ({ params }): Promise<{ name: string | null }> => {
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(params.storeUsername)) return { name: null };
    const { data } = await supabase
      .from("stores")
      .select("brand_name")
      .eq("store_username", params.storeUsername)
      .maybeSingle();
    return { name: data?.brand_name ?? null };
  },
  head: ({ loaderData }) => {
    const title = loaderData?.name
      ? `${loaderData.name} invited you to sell on Oakmonte`
      : "Open your store on Oakmonte";
    const description =
      "Your own online store with a video feed, payments and delivery built in. Free to open.";
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { name: "theme-color", content: "#ffffff" },
        { name: "robots", content: "noindex" },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "website" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        ...ogImageMeta("sellers", "Oakmonte: online stores for fashion sellers"),
      ],
    };
  },
  component: InvitePage,
});

const POINTS = [
  "Your own website, with your name on it",
  "A video feed shoppers scroll and buy from",
  "Payments and delivery already set up",
];

function InvitePage() {
  const { storeUsername } = Route.useParams();
  const { name } = Route.useLoaderData();
  useEffect(() => {
    if (name) rememberInviter(storeUsername);
  }, [name, storeUsername]);

  return (
    <main className="flex min-h-dvh flex-col bg-brand-bg px-6 text-brand-text">
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-16">
        <p className="text-[15px] font-medium text-brand-text/60">
          {name ? `${name} invited you to Oakmonte` : "You're invited to Oakmonte"}
        </p>
        <h1 className="mt-2 text-[34px] font-semibold leading-[1.1] tracking-tight">
          Open your own online store
        </h1>
        <ul className="mt-7 flex flex-col gap-3.5">
          {POINTS.map((point) => (
            <li key={point} className="border-t border-brand-text/15 pt-3.5 text-[16px]">
              {point}
            </li>
          ))}
        </ul>
        <Link
          to="/set-up-store"
          className="mt-9 grid h-14 place-items-center rounded-full bg-brand-accent text-[16px] font-semibold text-brand-bg active:scale-[0.98] oak-motion-control"
        >
          Open my store
        </Link>
        <p className="mt-3 text-center text-[13px] text-brand-text/60">
          Free to open. You only pay when you sell.
        </p>
      </div>
    </main>
  );
}
