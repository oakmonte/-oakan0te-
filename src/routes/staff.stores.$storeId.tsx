import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { BackButton } from "@/components/BackButton";
import { StaffThemePicker } from "@/components/staff/StaffThemePicker";
import {
  EMPTY_VARIANTS,
  StaffVariantBuilder,
  variantsBody,
  type VariantState,
} from "@/components/staff/StaffVariantBuilder";
import { buttonClass, Card, ErrorNote, inputClass } from "@/components/staff/staff-ui";
import { authedFetch } from "@/lib/authed-fetch";
import { staffApi } from "@/lib/staff-api";

// Set up a client's store in one sitting: pick the theme, then add products
// one after another (photos, name, price, stock, weight). Variants and sizes
// still go through the client's own dashboard ("Open as client").
export const Route = createFileRoute("/staff/stores/$storeId")({
  component: StaffStoreSetup,
});

type Theme = { id: string; name: string; slug: string };
type Store = { id: string; brand_name: string; store_username: string; theme_id: string | null };
type Product = {
  id: string;
  title: string | null;
  status: string;
  is_complete: boolean;
  price: number | null;
  stock: number | null;
  image: string | null;
  variants?: number;
};

const EMPTY = { title: "", description: "", price: "", stock: "1", weight_grams: "500" };

function StaffStoreSetup() {
  const { storeId } = Route.useParams();
  const [store, setStore] = useState<Store | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [themes, setThemes] = useState<Theme[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [images, setImages] = useState<string[]>([]);
  const [variants, setVariants] = useState<VariantState>(EMPTY_VARIANTS);
  const [uploading, setUploading] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  const load = () =>
    staffApi<{ store: Store; products: Product[] }>(`/api/staff/products?store_id=${storeId}`)
      .then((d) => {
        setStore(d.store);
        setProducts(d.products);
      })
      .catch((err: Error) => setError(err.message));

  useEffect(() => {
    void load();
    staffApi<{ themes: Theme[] }>("/api/staff/stores")
      .then((d) => setThemes(d.themes))
      .catch(() => setThemes([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId]);

  const pickTheme = async (themeId: string | null) => {
    setError(null);
    try {
      await staffApi("/api/staff/products", {
        method: "PUT",
        body: { store_id: storeId, theme_id: themeId },
      });
      setStore((s) => (s ? { ...s, theme_id: themeId } : s));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not set the theme");
    }
  };

  const upload = async (files: FileList | null) => {
    if (!files) return;
    const room = 5 - images.length;
    for (const file of Array.from(files).slice(0, room)) {
      setUploading((n) => n + 1);
      try {
        const body = new FormData();
        body.set("store_id", storeId);
        body.set("file", file);
        const res = await authedFetch("/api/staff/upload-image", { method: "POST", body });
        const json = (await res.json().catch(() => null)) as {
          url?: string;
          error?: string;
        } | null;
        if (!res.ok || !json?.url) throw new Error(json?.error ?? "Upload failed");
        const url = json.url;
        setImages((prev) => [...prev, url]);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed");
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || uploading > 0) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    const v = variantsBody(variants);
    if (variants.enabled && !v) {
      setError("Add an option and its values (e.g. Size: 40, 41, 42), or switch to One item.");
      setSaving(false);
      return;
    }
    try {
      const res = await staffApi<{ id: string; is_complete: boolean }>("/api/staff/products", {
        method: "POST",
        body: {
          store_id: storeId,
          title: form.title,
          description: form.description,
          price: Number(form.price),
          stock: v ? v.totalStock : Number(form.stock),
          weight_grams: Number(form.weight_grams),
          images,
          ...(v ? { options: v.options, variants: v.variants } : {}),
        },
      });
      setNotice(
        res.is_complete
          ? `"${form.title}" is live.`
          : `"${form.title}" is live, but it has no photo, so it's marked incomplete.`,
      );
      // Keep stock and weight: clients usually sell similar things.
      setForm((f) => ({ ...EMPTY, stock: f.stock, weight_grams: f.weight_grams }));
      setImages([]);
      // Keep the option names (the next product likely has sizes too), clear the rest.
      setVariants((cur) => ({
        ...cur,
        options: cur.options.map((o) => ({ ...o, valuesText: "" })),
        rows: {},
      }));
      void load();
      titleRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add the product");
    } finally {
      setSaving(false);
    }
  };

  const set = (key: keyof typeof EMPTY) => (value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <BackButton to={{ to: "/staff/new-store" }} alwaysShow className="text-stone-900" />
        <h1 className="text-2xl font-semibold tracking-tight">
          {store?.brand_name ?? "Set up store"}
        </h1>
        {store ? (
          <a
            href={`/shop/${store.store_username}`}
            target="_blank"
            rel="noreferrer"
            className="ml-auto text-sm underline"
          >
            View storefront
          </a>
        ) : null}
      </div>
      <ErrorNote>{error}</ErrorNote>

      <Card title="Theme">
        <StaffThemePicker
          themes={themes}
          value={store?.theme_id ?? null}
          onChange={(id) => {
            if (id) void pickTheme(id);
          }}
        />
      </Card>

      <Card title="Add a product">
        <form onSubmit={save} className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {images.map((url) => (
              <div key={url} className="relative">
                <img src={url} alt="" className="h-20 w-20 rounded-lg object-cover" />
                <button
                  type="button"
                  aria-label="Remove photo"
                  onClick={() => setImages((prev) => prev.filter((u) => u !== url))}
                  className="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-stone-900 text-xs text-white"
                >
                  ×
                </button>
              </div>
            ))}
            {images.length < 5 ? (
              <label className="flex h-20 w-20 cursor-pointer items-center justify-center rounded-lg border border-dashed border-stone-300 text-center text-xs text-stone-500">
                {uploading > 0 ? "Uploading…" : "+ Photos"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  className="sr-only"
                  onChange={(e) => {
                    void upload(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            ) : null}
          </div>
          <input
            ref={titleRef}
            required
            maxLength={150}
            placeholder="Product name"
            value={form.title}
            onChange={(e) => set("title")(e.target.value)}
            className={inputClass}
            aria-label="Product name"
          />
          <textarea
            rows={2}
            maxLength={4000}
            placeholder="Description (optional)"
            value={form.description}
            onChange={(e) => set("description")(e.target.value)}
            className={inputClass}
            aria-label="Description"
          />
          <div className={`grid gap-3 ${variants.enabled ? "grid-cols-2" : "grid-cols-3"}`}>
            <label className="space-y-1 text-xs text-stone-500">
              Price (₦)
              <input
                required
                inputMode="decimal"
                value={form.price}
                onChange={(e) => set("price")(e.target.value.replace(/[^0-9.]/g, ""))}
                className={inputClass}
              />
            </label>
            {!variants.enabled ? (
              <label className="space-y-1 text-xs text-stone-500">
                In stock
                <input
                  required
                  inputMode="numeric"
                  value={form.stock}
                  onChange={(e) => set("stock")(e.target.value.replace(/\D/g, ""))}
                  className={inputClass}
                />
              </label>
            ) : null}
            <label className="space-y-1 text-xs text-stone-500">
              Weight (g)
              <input
                required
                inputMode="numeric"
                value={form.weight_grams}
                onChange={(e) => set("weight_grams")(e.target.value.replace(/\D/g, ""))}
                className={inputClass}
              />
            </label>
          </div>
          <StaffVariantBuilder state={variants} onChange={setVariants} defaultPrice={form.price} />
          {notice ? <p className="text-sm text-green-700">{notice}</p> : null}
          <button
            type="submit"
            disabled={saving || uploading > 0 || !form.title.trim() || !form.price}
            className={buttonClass}
          >
            {saving ? "Adding…" : "Add product & next"}
          </button>
        </form>
      </Card>

      <Card title={`Products (${products.length})`}>
        {products.length === 0 ? (
          <p className="text-sm text-stone-500">None yet.</p>
        ) : (
          <ul className="divide-y divide-stone-200">
            {products.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2">
                {p.image ? (
                  <img src={p.image} alt="" className="h-10 w-10 rounded object-cover" />
                ) : (
                  <div className="h-10 w-10 rounded bg-stone-100" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{p.title}</div>
                  <div className="text-xs text-stone-500">
                    {p.price != null ? `₦${p.price.toLocaleString("en-NG")}` : "No price"} ·{" "}
                    {p.stock ?? 0} in stock
                    {p.variants && p.variants > 1 ? ` · ${p.variants} variants` : ""} · {p.status}
                    {p.is_complete ? "" : " · incomplete"}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
