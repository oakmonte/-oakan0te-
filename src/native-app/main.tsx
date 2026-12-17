import { useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ShoppingBag, Store, PanelsTopLeft, WifiOff } from "lucide-react";
import mark from "@/assets/oakmonte-o-mark.png";
import { useCartCount } from "@/lib/cart";
import { ShopSearch, Storefront, Bag } from "./shop";
import { Seller } from "./seller";
import { Checkout } from "./checkout";
import "./styles.css";

const queries = new QueryClient({
  defaultOptions: {
    queries: { networkMode: "always", retry: false, staleTime: 30_000, refetchOnReconnect: true },
  },
});

function listenHash(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function listenNetwork(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

const locationPath = () => window.location.hash;
const isOnline = () => navigator.onLine;

function Oakmonte() {
  const hash = useSyncExternalStore(listenHash, locationPath);
  const online = useSyncExternalStore(listenNetwork, isOnline);
  const bagCount = useCartCount();
  const [tab, key, detail, productId] = hash.replace(/^#\/?/, "").split("/");
  const selected = tab === "shop" || tab === "bag" ? tab : "seller";
  const shopHandle = key && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(key) ? key : null;
  const section = detail === "products" || detail === "orders" ? detail : "home";

  return (
    <div className="app">
      <header className="brand">
        <img src={mark} alt="" /> <span>Oakmonte</span>
      </header>
      {!online && (
        <div className="network" role="status">
          <WifiOff size={16} /> You’re offline
        </div>
      )}
      <main key={hash}>
        {selected === "seller" && <Seller storeId={key} section={section} productId={productId} />}
        {selected === "shop" &&
          (shopHandle ? <Storefront handle={shopHandle} productId={detail} /> : <ShopSearch />)}
        {selected === "bag" && (key === "checkout" ? <Checkout storeId={detail} /> : <Bag />)}
      </main>
      <nav className="bottom-nav" aria-label="Main navigation">
        <a href="#/seller" aria-current={selected === "seller" ? "page" : undefined}>
          <PanelsTopLeft size={22} /> My store
        </a>
        <a href="#/shop" aria-current={selected === "shop" ? "page" : undefined}>
          <Store size={22} /> Shop
        </a>
        <a href="#/bag" aria-current={selected === "bag" ? "page" : undefined}>
          <span className="bag-icon">
            <ShoppingBag size={22} />
            {bagCount > 0 && <small aria-label={`${bagCount} in bag`}>{bagCount}</small>}
          </span>{" "}
          Bag
        </a>
      </nav>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queries}>
    <Oakmonte />
  </QueryClientProvider>,
);
