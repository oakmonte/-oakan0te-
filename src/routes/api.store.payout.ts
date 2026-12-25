import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin as supabase } from "@/lib/integrations/my-supabase/client.server";
import { requireOwnStore, requireStoreOwner } from "@/lib/server-auth";
import { bankCodeFor, paystackConfigured, resolveAccountName } from "@/lib/paystack.server";
import { BANK_CHANGE_HOLD_HOURS, bankHoldUntil, maskedAccount } from "@/lib/payout-hold";
import { tellBankChanged } from "@/lib/notices.server";
import { withTimeout } from "@/lib/push.server";

// Responses carry a bank account number. Keep them out of the browser's disk
// cache and out of any shared cache that might key on URL alone.
const PRIVATE = {
  "Cache-Control": "no-store, private",
  Vary: "Authorization",
} as const;

function privateJson(body: unknown, init?: ResponseInit) {
  return Response.json(body, { ...init, headers: { ...PRIVATE, ...init?.headers } });
}

// store_payout_accounts has RLS enabled with zero policies, so the browser
// client can't touch it at all — every read/write goes through here with the
// service-role key. On save, Paystack looks the account up: a match writes the
// holder's name and "verified" (payouts only go to a verified account); no
// such account is refused; and when Paystack can't answer (no key, an
// unknown bank, an outage) it's saved as "pending" rather than blocking the
// seller.
//
// SECURITY: this handler is the only authorization boundary, because the
// service-role key bypasses RLS. It used to take `storeId` straight off the
// query string with no session check at all, which meant anyone who could
// guess or enumerate a store id could read that seller's bank account number
// over GET, and overwrite it over POST — i.e. redirect their payouts. The
// store is now derived from the caller's own session.
//
// Changing an account that was already there holds payouts to the new one for
// BANK_CHANGE_HOLD_HOURS and tells the owner (payout-hold.ts), in case it isn't
// them changing it. updated_at marks that change, so nothing else may write it.
//
// A seller with two stores names which one (`?storeId=`), and that id is
// checked against the caller's own stores (requireStoreOwner: someone else's
// id is a 404) -- without it every store's checklist and finance page read the
// OLDEST store's account. No id means the store the app is on (requireOwnStore).
const COLUMNS = "bank_name, account_number, account_name, status, created_at, updated_at";

type AccountRow = {
  bank_name: string;
  account_number: string;
  account_name: string | null;
  status: string;
  created_at: string;
  updated_at: string;
};

function shown({ created_at, updated_at, ...account }: AccountRow) {
  return { ...account, holdUntil: bankHoldUntil({ created_at, updated_at }) };
}

function storeFor(request: Request) {
  const storeId = new URL(request.url).searchParams.get("storeId");
  return storeId ? requireStoreOwner(request, storeId) : requireOwnStore(request);
}

export const Route = createFileRoute("/api/store/payout")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const auth = await storeFor(request);
        // A signed-in user with no store yet is a normal state for the
        // dashboard, not an error — return an empty account rather than a 403.
        if (!auth.ok) {
          if (auth.response.status === 403) return privateJson({ account: null });
          return auth.response;
        }

        const { data, error } = await supabase
          .from("store_payout_accounts")
          .select(COLUMNS)
          .eq("store_id", auth.value.storeId)
          .maybeSingle();

        if (error) {
          console.error("payout GET failed", error);
          return Response.json({ error: "Could not load payout account" }, { status: 500 });
        }

        // An account saved while Paystack couldn't answer (before the live key,
        // an outage) stays "pending" with nothing to re-check it. Try again
        // whenever its seller loads it: a match verifies it now; no answer
        // leaves it as it was, to try next time.
        if (data && data.status === "pending" && paystackConfigured()) {
          const bankCode = await bankCodeFor(data.bank_name);
          const accountName = bankCode
            ? await resolveAccountName(data.account_number, bankCode)
            : null;
          if (accountName) {
            const { data: verified, error: updateError } = await supabase
              .from("store_payout_accounts")
              .update({ account_name: accountName, status: "verified" })
              .eq("store_id", auth.value.storeId)
              // Only the account that was just looked up: it may have been
              // changed while Paystack answered.
              .eq("bank_name", data.bank_name)
              .eq("account_number", data.account_number)
              .select(COLUMNS)
              .single();
            if (!updateError) return privateJson({ account: shown(verified) });
            console.error("payout re-verify failed", updateError);
          }
        }

        return privateJson({ account: data ? shown(data) : null });
      },
      POST: async ({ request }: { request: Request }) => {
        const auth = await storeFor(request);
        if (!auth.ok) return auth.response;

        let body: {
          bankName?: string;
          accountNumber?: string;
          /** "Continue anyway": save it unverified ("pending"). Payouts only
           *  ever go to a verified account, so nothing is paid until it checks
           *  out; GET re-checks pending accounts with Paystack. */
          force?: boolean;
        };
        try {
          body = await request.json();
        } catch {
          return Response.json({ error: "Invalid request body" }, { status: 400 });
        }

        const bankName = body.bankName?.trim();
        const accountNumber = body.accountNumber?.trim();

        if (!bankName || !accountNumber) {
          return Response.json(
            { error: "bankName and accountNumber are required" },
            { status: 400 },
          );
        }

        if (!/^[0-9]{6,20}$/.test(accountNumber)) {
          return Response.json(
            { error: "That account number doesn't look valid" },
            { status: 400 },
          );
        }
        if (bankName.length > 120) {
          return Response.json({ error: "Bank name is too long" }, { status: 400 });
        }

        let accountName: string | null = null;
        if (paystackConfigured()) {
          const bankCode = await bankCodeFor(bankName);
          if (bankCode) {
            accountName = await resolveAccountName(accountNumber, bankCode);
            if (!accountName && body.force !== true) {
              return Response.json(
                {
                  error: `We couldn't find that account number at ${bankName}. Check both.`,
                  code: "account_not_found",
                },
                { status: 400 },
              );
            }
          }
        }

        // From the session, never from the request body.
        const storeId = auth.value.storeId;
        const { data: before, error: beforeError } = await supabase
          .from("store_payout_accounts")
          .select(COLUMNS)
          .eq("store_id", storeId)
          .maybeSingle();
        if (beforeError) {
          console.error("payout POST: read failed", beforeError);
          return Response.json({ error: "Could not save payout account" }, { status: 500 });
        }
        const changed =
          !!before && (before.bank_name !== bankName || before.account_number !== accountNumber);
        const values = {
          bank_name: bankName,
          account_number: accountNumber,
          account_name: accountName,
          status: accountName ? "verified" : "pending",
        };
        // Never an upsert: two saves at once would let the second replace the
        // first account without counting as a change. The insert fails instead.
        const { data, error } = before
          ? await supabase
              .from("store_payout_accounts")
              .update(changed ? { ...values, updated_at: new Date().toISOString() } : values)
              .eq("store_id", storeId)
              .select(COLUMNS)
              .single()
          : await supabase
              .from("store_payout_accounts")
              .insert({ store_id: storeId, ...values })
              .select(COLUMNS)
              .single();

        if (error) {
          // The raw Postgres error was returned to the caller before, leaking
          // column and constraint names.
          console.error("payout POST failed", error);
          return Response.json({ error: "Could not save payout account" }, { status: 500 });
        }

        if (changed) {
          console.warn("payout account changed", storeId, "by", auth.value.user.id);
          const { data: store } = await supabase
            .from("stores")
            .select("owner_id, brand_name")
            .eq("id", storeId)
            .maybeSingle();
          await withTimeout(
            tellBankChanged(store?.owner_id ?? auth.value.user.id, {
              storeName: store?.brand_name ?? null,
              bankName,
              masked: maskedAccount(accountNumber),
              holdHours: BANK_CHANGE_HOLD_HOURS,
            }),
            4000,
          );
        }
        return privateJson({ account: shown(data) });
      },
    },
  },
});
