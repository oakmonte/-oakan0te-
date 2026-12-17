import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Search, ShoppingBag, Store } from "lucide-react";
import { addToCart, capFor, lineCap, removeFromCart, setCartQuantity, useCart } from "@/lib/cart";
import { formatNaira } from "@/lib/pricing-fees";
import { groupByStore } from "@/lib/cart";
import { getShop, storefrontHandle, type Shop } from "./data";
import { AppHeader, Notice, Photo } from "./ui";

export function ShopSearch() {
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const handle = storefrontHandle(String(new FormData(event.currentTarget).get("shop") ?? ""));
    if (!handle) {
      setError("Enter an Oakmonte shop handle or link.");
      return;
    }
    window.location.hash = `/shop/${handle}`;
  }

  return (
    <>
      <AppHeader title="Shop" />
      <section className="cover">
        <Store size={28} aria-hidden="true" />
        <h2>Find a storefront.</h2>
        <p>Enter a seller’s Oakmonte handle or paste their shop link.</p>
      </section>
      <form className="panel form" onSubmit={submit}>
        <label htmlFor="shop">Shop handle or link</label>
        <input
          id="shop"
          name="shop"
          placeholder="@handle"
          autoCapitalize="none"
          autoComplete="off"
          required
        />
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button className="button" type="submit">
          <Search size={19} /> Open shop
        </button>
      </form>
    </>
  );
}

export function Storefront({ handle, productId }: { handle: string; productId?: string }) {
  const result = useQuery({
    queryKey: ["shop", handle],
    queryFn: ({ signal }) => getShop(handle, signal),
  });
  const shop = result.data;
  if (!shop) {
    return (
      <>
        <AppHeader title="Shop" back="#/shop" />
        {result.isPending ? (
          <Notice title="Loading storefront…" />
        ) : result.isError ? (
          <Notice title="Couldn’t load the storefront" retry={() => void result.refetch()}>
            Check your connection and try again.
          </Notice>
        ) : (
          <Notice title="Storefront not found">Check the shop handle and try again.</Notice>
        )}
      </>
    );
  }
  const path = `#/shop/${handle}`;
  if (productId) {
    const product = shop.products.find((entry) => entry.id === productId);
    return product ? (
      <ProductPage key={productId} shop={shop} product={product} back={path} />
    ) : (
      <>
        <AppHeader title="Product" back={path} />
        <Notice title="Product unavailable" />
      </>
    );
  }
  return (
    <>
      <AppHeader title="Storefront" back="#/shop" />
      <section className="cover storefront">
        {shop.store.logo_url && <Photo url={shop.store.logo_url} className="store-logo" />}
        <h2>{shop.store.brand_name}</h2>
        <p>@{shop.store.store_username}</p>
        {shop.store.bio && <p className="bio">{shop.store.bio}</p>}
      </section>
      <h2 className="section-title">Products</h2>
      {shop.products.length ? (
        <div className="product-grid">
          {shop.products.map((product) => {
            const firstPhoto = product.variants.find(({ photos }) => photos.length)?.photos[0];
            const price = product.variants[0]?.price;
            return (
              <a className="tile" key={product.id} href={`${path}/${product.id}`}>
                <Photo key={firstPhoto} url={firstPhoto} />
                <strong>{product.title}</strong>
                {price != null && <span>{formatNaira(price)}</span>}
              </a>
            );
          })}
        </div>
      ) : (
        <Notice title="No products are listed yet." />
      )}
    </>
  );
}

function ProductPage({
  shop,
  product,
  back,
}: {
  shop: Shop;
  product: Shop["products"][number];
  back: string;
}) {
  const [selected, setSelected] = useState(
    product.variants.length === 1 ? product.variants[0].id : "",
  );
  const [photoIndex, setPhotoIndex] = useState(0);
  const [message, setMessage] = useState("");
  const bag = useCart();
  const variant = product.variants.find(({ id }) => id === selected);
  const photos = variant?.photos.length
    ? variant.photos
    : [...new Set(product.variants.flatMap((v) => v.photos))];
  const image = photos[photoIndex] ?? photos[0];
  const count = bag.find(({ variantId }) => variantId === selected)?.quantity ?? 0;
  const full = !!variant && count >= capFor(variant.stock);

  function add() {
    if (!variant?.available || full) return;
    addToCart({
      productId: product.id,
      variantId: variant.id,
      title: product.title,
      variantLabel: variant.label,
      imageUrl: variant.photos[0] ?? image ?? null,
      unitPrice: variant.price,
      storeId: shop.store.id,
      storeName: shop.store.brand_name,
      maxQuantity: variant.stock,
    });
    setMessage("Added to your bag.");
  }

  return (
    <>
      <AppHeader title="Product" back={back} />
      <Photo className="detail-photo" key={image} url={image} />
      {photos.length > 1 && (
        <div className="thumbs" aria-label="Product photos">
          {photos.map((url, index) => (
            <button
              key={`${url}-${index}`}
              aria-label={`Photo ${index + 1}`}
              aria-pressed={photoIndex === index}
              onClick={() => setPhotoIndex(index)}
            >
              <Photo url={url} />
            </button>
          ))}
        </div>
      )}
      <section className="panel form">
        <a className="text-link" href={back}>
          {shop.store.brand_name}
        </a>
        <h2>{product.title}</h2>
        {variant?.price != null && <strong className="price">{formatNaira(variant.price)}</strong>}
        {product.description_short && <p>{product.description_short}</p>}
        {product.variants.length > 1 && (
          <>
            <label htmlFor="variant">Option</label>
            <select
              id="variant"
              value={selected}
              onChange={(event) => {
                setSelected(event.target.value);
                setPhotoIndex(0);
                setMessage("");
              }}
            >
              <option value="">Choose an option</option>
              {product.variants.map((item, index) => (
                <option key={item.id} value={item.id}>
                  {item.label || `Option ${index + 1}`}
                  {item.available ? "" : " · Unavailable"}
                </option>
              ))}
            </select>
          </>
        )}
        <button className="button" disabled={!variant?.available || full} onClick={add}>
          <ShoppingBag size={18} />
          {!product.variants.length || (variant && !variant.available)
            ? "Unavailable"
            : full
              ? "Quantity limit reached"
              : "Add to bag"}
        </button>
        {message && (
          <p className="feedback" role="status">
            {message}{" "}
            <a href="#/bag">
              View bag <ChevronRight size={15} />
            </a>
          </p>
        )}
      </section>
    </>
  );
}

export function Bag() {
  const bag = useCart();
  return (
    <>
      <AppHeader title="Bag" />
      {bag.length ? (
        <div className="stack">
          {bag.map((item) => (
            <article className="panel bag-row" key={item.variantId}>
              <Photo className="row-photo" url={item.imageUrl} />
              <div>
                <strong>{item.title}</strong>
                <p>{[item.storeName, item.variantLabel].filter(Boolean).join(" · ")}</p>
                {item.unitPrice != null && (
                  <strong>{formatNaira(item.unitPrice * item.quantity)}</strong>
                )}
                <div className="quantity">
                  <button
                    aria-label={`Decrease quantity of ${item.title}`}
                    disabled={item.quantity <= 1}
                    onClick={() => setCartQuantity(item.variantId, item.quantity - 1)}
                  >
                    −
                  </button>
                  <span aria-label="Quantity">{item.quantity}</span>
                  <button
                    aria-label={`Increase quantity of ${item.title}`}
                    disabled={item.quantity >= lineCap(item)}
                    onClick={() => setCartQuantity(item.variantId, item.quantity + 1)}
                  >
                    +
                  </button>
                  <button className="text-button" onClick={() => removeFromCart([item.variantId])}>
                    Remove
                  </button>
                </div>
              </div>
            </article>
          ))}
          {groupByStore(bag).map((group) => (
            <a className="button" key={group.storeId} href={`#/bag/checkout/${group.storeId}`}>
              Test checkout · {group.storeName}
            </a>
          ))}
        </div>
      ) : (
        <Notice title="Your bag is empty.">
          <a href="#/shop">Find a storefront</a>
        </Notice>
      )}
    </>
  );
}
