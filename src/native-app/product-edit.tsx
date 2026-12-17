import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/integrations/my-supabase/client";
import { variantLabelOf } from "@/lib/order-lines";
import { AppHeader, Notice } from "./ui";

export function ProductEdit({
  storeId,
  productId,
  userId,
}: {
  storeId: string;
  productId: string;
  userId: string;
}) {
  const key = ["seller", userId, storeId, "product", productId];
  const cache = useQueryClient();
  const product = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase
        .from("products")
        .select(
          "id,title,description_short,product_variants(id,price,option1_value,option2_value,option3_value)",
        )
        .eq("store_id", storeId)
        .eq("id", productId)
        .order("created_at", { referencedTable: "product_variants" })
        .abortSignal(signal)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  async function refresh() {
    await Promise.all([
      cache.invalidateQueries({ queryKey: key }),
      cache.invalidateQueries({ queryKey: ["seller", userId, storeId, "products"] }),
      cache.invalidateQueries({ queryKey: ["shop"] }),
    ]);
  }

  const data = product.data;
  return (
    <>
      <AppHeader title="Edit product" back={`#/seller/${storeId}/products`} />
      {product.isPending ? (
        <Notice title="Loading product…" />
      ) : product.isError ? (
        <Notice title="Couldn’t load product" retry={() => void product.refetch()} />
      ) : !data ? (
        <Notice title="Product unavailable" />
      ) : (
        <>
          <SaveForm
            save={async (fields) => {
              const title = String(fields.get("title") ?? "").trim();
              const description = String(fields.get("description") ?? "").trim() || null;
              if (!title) throw new Error("Enter a product name.");
              let update = supabase
                .from("products")
                .update({ title, description_short: description })
                .eq("store_id", storeId)
                .eq("id", productId);
              update =
                data.title === null ? update.is("title", null) : update.eq("title", data.title);
              update =
                data.description_short === null
                  ? update.is("description_short", null)
                  : update.eq("description_short", data.description_short);
              const result = await update.select("id").maybeSingle();
              if (result.error) throw result.error;
              if (!result.data)
                throw new Error("The product changed. Reopen it to get the latest details.");
              await refresh();
            }}
            label="Save product details"
          >
            <label htmlFor="product-title">Product name</label>
            <input id="product-title" name="title" required defaultValue={data.title ?? ""} />
            <label htmlFor="product-description">Short description</label>
            <textarea
              id="product-description"
              name="description"
              rows={4}
              defaultValue={data.description_short ?? ""}
            />
          </SaveForm>
          <h2 className="section-title">Prices</h2>
          {data.product_variants.length === 0 && (
            <Notice title="This product has no variants yet." />
          )}
          {data.product_variants.map((variant, index) => (
            <SaveForm
              key={variant.id}
              label="Save price"
              save={async (fields) => {
                const value = String(fields.get("price") ?? "").trim();
                const price = Number(value);
                if (
                  !/^\d+(\.\d{1,2})?$/.test(value) ||
                  !Number.isSafeInteger(Math.round(price * 100)) ||
                  price <= 0
                )
                  throw new Error("Enter a price above zero with up to two decimal places.");
                let update = supabase
                  .from("product_variants")
                  .update({ price })
                  .eq("id", variant.id)
                  .eq("product_id", productId);
                update =
                  variant.price === null
                    ? update.is("price", null)
                    : update.eq("price", variant.price);
                const result = await update.select("id").maybeSingle();
                if (result.error) throw result.error;
                if (!result.data)
                  throw new Error("The price changed. Reopen the product to get the latest price.");
                await refresh();
              }}
            >
              <label htmlFor={variant.id}>
                {variantLabelOf(variant, data.product_variants.length) ||
                  (data.product_variants.length === 1 ? "Price" : `Option ${index + 1}`)}{" "}
                (₦)
              </label>
              <input
                id={variant.id}
                name="price"
                inputMode="decimal"
                required
                defaultValue={variant.price ?? ""}
              />
            </SaveForm>
          ))}
        </>
      )}
    </>
  );
}

function SaveForm({
  save,
  label,
  children,
}: {
  save: (data: FormData) => Promise<void>;
  label: string;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await save(fields);
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="panel form"
      onSubmit={(event) => void submit(event)}
      onChange={() => {
        setSaved(false);
        setError("");
      }}
    >
      {children}
      <button className="button" disabled={busy}>
        {busy ? "Saving…" : label}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="feedback" role="status">
          Saved.
        </p>
      )}
    </form>
  );
}
