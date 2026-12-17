import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { ArrowUpRight, ChevronRight, ClipboardList, Package, Store } from "lucide-react";
import { sendEmailCode, signInWithPassword, verifyEmailCode } from "@/lib/auth";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { formatNaira } from "@/lib/pricing-fees";
import { getSeller, getSellerOrders, getSellerProducts, type SellerStore } from "./data";
import { AppHeader, Notice, Photo } from "./ui";
import { ProductEdit } from "./product-edit";

type SellerSection = "home" | "products" | "orders";

export function Seller({
  storeId,
  section,
  productId,
}: {
  storeId?: string;
  section: SellerSection;
  productId?: string;
}) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const queryClient = useQueryClient();
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, current) => {
      setSession(current);
      if (event === "SIGNED_OUT") queryClient.removeQueries({ queryKey: ["seller"] });
    });
    return () => data.subscription.unsubscribe();
  }, [queryClient]);

  if (session === undefined)
    return (
      <>
        <AppHeader title="My store" />
        <Notice title="Checking your session…" />
      </>
    );
  if (!session?.user || session.user.is_anonymous) return <SignIn />;
  return (
    <SellerWorkspace
      key={session.user.id}
      userId={session.user.id}
      email={session.user.email}
      storeId={storeId}
      section={section}
      productId={productId}
    />
  );
}

function SignIn() {
  const [mode, setMode] = useState<"password" | "email" | "code">("password");
  const [email, setEmail] = useState("");
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    const fields = new FormData(event.currentTarget);
    const address = email.trim();
    setWorking(true);
    setMessage("");
    try {
      const result =
        mode === "password"
          ? await signInWithPassword(address, String(fields.get("password") ?? ""))
          : mode === "email"
            ? await sendEmailCode(address, { createUser: false })
            : await verifyEmailCode(address, String(fields.get("code") ?? "").trim());
      if (result.error) setMessage(result.error.message);
      else if (mode === "email") setMode("code");
    } catch {
      setMessage("Couldn’t reach Oakmonte. Check your connection and try again.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <AppHeader title="My store" />
      <section className="cover">
        <Store size={28} aria-hidden="true" />
        <h2>Your store, in your pocket.</h2>
        <p>Sign in to see your Oakmonte products and orders.</p>
      </section>
      <form className="panel form" onSubmit={(event) => void submit(event)}>
        <label htmlFor="email">Email address</label>
        <input
          id="email"
          type="email"
          autoComplete="username"
          required
          readOnly={mode === "code"}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        {mode === "password" && (
          <>
            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </>
        )}
        {mode === "code" && (
          <>
            <label htmlFor="code">Code sent to your email</label>
            <input
              id="code"
              name="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
          </>
        )}
        {message && (
          <p className="error" role="alert">
            {message}
          </p>
        )}
        <button className="button" disabled={working}>
          {working
            ? "Please wait…"
            : mode === "password"
              ? "Sign in"
              : mode === "email"
                ? "Send code"
                : "Verify code"}
        </button>
        <button
          type="button"
          className="text-button"
          disabled={working}
          onClick={() => {
            setMessage("");
            setMode(mode === "password" ? "email" : mode === "code" ? "email" : "password");
          }}
        >
          {mode === "password"
            ? "Sign in with an email code"
            : mode === "code"
              ? "Change email or resend code"
              : "Use my password"}
        </button>
      </form>
    </>
  );
}

function SellerWorkspace({
  userId,
  email,
  storeId,
  section,
  productId,
}: {
  userId: string;
  email?: string;
  storeId?: string;
  section: SellerSection;
  productId?: string;
}) {
  const [signOutError, setSignOutError] = useState(false);
  const result = useQuery({
    queryKey: ["seller", userId, "stores"],
    queryFn: ({ signal }) => getSeller(userId, signal),
  });
  const stores = result.data ?? [];
  const store = storeId ? stores.find(({ id }) => storeId === id) : stores[0];
  if (!result.data) {
    return (
      <>
        <AppHeader title="My store" />
        {result.isError ? (
          <Notice title="Couldn’t load your stores" retry={() => void result.refetch()} />
        ) : (
          <Notice title="Loading your store…" />
        )}
      </>
    );
  }
  if (store && section === "products" && productId)
    return <ProductEdit storeId={store.id} productId={productId} userId={userId} />;
  if (store && section !== "home")
    return (
      <SellerList key={`${store.id}/${section}`} store={store} section={section} userId={userId} />
    );

  async function signOut() {
    setSignOutError(false);
    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) setSignOutError(true);
    } catch {
      setSignOutError(true);
    }
  }

  return (
    <>
      <AppHeader title="My store" />
      {!stores.length && (
        <Notice title="No store on this account">
          Sign in with the account you use to sell on Oakmonte.
        </Notice>
      )}
      {stores.map((entry) => (
        <section key={entry.id} className="panel seller-card">
          {entry.logo_url && <Photo className="store-logo" url={entry.logo_url} />}
          <h2>{entry.brand_name}</h2>
          <p>@{entry.store_username}</p>
          <div className="menu">
            <a href={`#/seller/${entry.id}/products`}>
              <Package size={19} /> Products <ChevronRight size={18} />
            </a>
            <a href={`#/seller/${entry.id}/orders`}>
              <ClipboardList size={19} /> Orders <ChevronRight size={18} />
            </a>
            <a href={`#/shop/${entry.store_username}`}>
              <Store size={19} /> View storefront <ArrowUpRight size={18} />
            </a>
          </div>
        </section>
      ))}
      <div className="account">
        {email && <p>{email}</p>}
        {signOutError && (
          <p role="alert" className="error">
            Couldn’t sign out. Please try again.
          </p>
        )}
        <button className="button secondary" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </>
  );
}

function SellerList({
  store,
  userId,
  section,
}: {
  store: SellerStore;
  userId: string;
  section: "products" | "orders";
}) {
  const products = useQuery({
    queryKey: ["seller", userId, store.id, "products"],
    queryFn: ({ signal }) => getSellerProducts(store.id, signal),
    enabled: section === "products",
  });
  const orders = useQuery({
    queryKey: ["seller", userId, store.id, "orders"],
    queryFn: ({ signal }) => getSellerOrders(store.id, signal),
    enabled: section === "orders",
  });
  const result = section === "products" ? products : orders;
  const title = section === "products" ? "Products" : "Orders";

  return (
    <>
      <AppHeader title={title} back="#/seller" />
      <p className="section-title">{store.brand_name}</p>
      {result.isError ? (
        <Notice title={`Couldn’t load your ${section}`} retry={() => void result.refetch()} />
      ) : result.isPending ? (
        <Notice title={`Loading ${section}…`} />
      ) : result.data?.length === 0 ? (
        <Notice title={`No ${section} yet.`} />
      ) : (
        <ul className="row-list">
          {section === "products" &&
            products.data?.map((product) => {
              const variant = product.product_variants[0];
              return (
                <li key={product.id}>
                  <Photo className="row-photo" url={variant?.main_image_url} />
                  <div>
                    <a className="text-link" href={`#/seller/${store.id}/products/${product.id}`}>
                      {product.title || "Untitled product"}
                    </a>
                    <span className="status">{product.status.replaceAll("_", " ")}</span>
                  </div>
                  {variant?.price != null && <strong>{formatNaira(variant.price)}</strong>}
                </li>
              );
            })}
          {section === "orders" &&
            orders.data?.map((order) => (
              <li key={order.id}>
                <div>
                  <strong>#{order.id.slice(0, 8).toUpperCase()}</strong>
                  <span>{new Date(order.created_at).toLocaleDateString()}</span>
                  <span className="status">{order.status.replaceAll("_", " ")}</span>
                </div>
                <strong>{formatNaira(order.items_total_kobo / 100)}</strong>
              </li>
            ))}
        </ul>
      )}
    </>
  );
}
