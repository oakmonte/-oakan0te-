// Sizes / colours for the staff add-product form. Staff type an option
// ("Size") and its values ("40, 41, 42"); every combination becomes a row
// with its own stock and, if it differs, its own price. The server
// (api.staff.products.ts parseVariants) re-checks all of it.
import { Plus, X } from "lucide-react";
import { inputClass } from "@/components/staff/staff-ui";

export type VariantOption = { name: string; valuesText: string };
export type VariantRow = { price: string; stock: string };
export type VariantState = {
  enabled: boolean;
  options: VariantOption[];
  rows: Record<string, VariantRow>;
};

export const EMPTY_VARIANTS: VariantState = {
  enabled: false,
  options: [{ name: "Size", valuesText: "" }],
  rows: {},
};

const SUGGESTED = ["Size", "Colour", "Material", "Length"];

export function optionValues(o: VariantOption): string[] {
  return Array.from(
    new Set(
      o.valuesText
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  );
}

/** Usable options and every combination of their values, in order. */
export function combinations(state: VariantState) {
  const options = state.options
    .map((o) => ({ name: o.name.trim(), values: optionValues(o) }))
    .filter((o) => o.name && o.values.length > 0);
  let combos: string[][] = options.length ? [[]] : [];
  for (const o of options) combos = combos.flatMap((c) => o.values.map((v) => [...c, v]));
  return { options, combos };
}

export const rowKey = (values: string[]) => values.join(" / ");

export function StaffVariantBuilder({
  state,
  onChange,
  defaultPrice,
}: {
  state: VariantState;
  onChange: (next: VariantState) => void;
  defaultPrice: string;
}) {
  const { combos } = combinations(state);
  const setOption = (i: number, patch: Partial<VariantOption>) =>
    onChange({
      ...state,
      options: state.options.map((o, j) => (j === i ? { ...o, ...patch } : o)),
    });
  const setRow = (key: string, patch: Partial<VariantRow>) =>
    onChange({
      ...state,
      rows: { ...state.rows, [key]: { ...rowOf(state, key), ...patch } },
    });

  return (
    <div className="space-y-3">
      <div className="inline-flex rounded-full bg-stone-200/60 p-1 text-sm" role="tablist">
        {[
          { on: false, label: "One item" },
          { on: true, label: "Sizes / colours" },
        ].map((t) => (
          <button
            key={t.label}
            type="button"
            role="tab"
            aria-selected={state.enabled === t.on}
            onClick={() => onChange({ ...state, enabled: t.on })}
            className={`min-h-9 rounded-full px-4 transition ${state.enabled === t.on ? "bg-white font-medium text-stone-900 shadow-sm" : "text-stone-600"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {state.enabled ? (
        <div className="space-y-3 rounded-2xl border border-stone-200 bg-stone-50/60 p-3">
          {state.options.map((o, i) => (
            <div key={i} className="space-y-1.5">
              <div className="flex gap-2">
                <input
                  value={o.name}
                  onChange={(e) => setOption(i, { name: e.target.value })}
                  placeholder="Option, e.g. Size"
                  maxLength={40}
                  className={`${inputClass} max-w-[40%]`}
                  aria-label={`Option ${i + 1} name`}
                  list="staff-option-names"
                />
                <input
                  value={o.valuesText}
                  onChange={(e) => setOption(i, { valuesText: e.target.value })}
                  placeholder={i === 0 ? "40, 41, 42, 43" : "Black, White"}
                  className={inputClass}
                  aria-label={`Option ${i + 1} values, separated by commas`}
                />
                {state.options.length > 1 ? (
                  <button
                    type="button"
                    aria-label="Remove option"
                    onClick={() =>
                      onChange({ ...state, options: state.options.filter((_, j) => j !== i) })
                    }
                    className="grid w-10 shrink-0 place-items-center rounded-xl text-stone-500 active:bg-stone-200"
                  >
                    <X size={16} />
                  </button>
                ) : null}
              </div>
              {optionValues(o).length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {optionValues(o).map((v) => (
                    <span
                      key={v}
                      className="rounded-full bg-white px-2 py-0.5 text-xs text-stone-700 ring-1 ring-inset ring-stone-200"
                    >
                      {v}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
          <datalist id="staff-option-names">
            {SUGGESTED.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          {state.options.length < 3 ? (
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...state,
                  options: [
                    ...state.options,
                    {
                      name:
                        SUGGESTED.find(
                          (n) =>
                            !state.options.some(
                              (o) => o.name.trim().toLowerCase() === n.toLowerCase(),
                            ),
                        ) ?? "",
                      valuesText: "",
                    },
                  ],
                })
              }
              className="inline-flex items-center gap-1 text-sm font-medium text-emerald-900"
            >
              <Plus size={14} /> Add another option
            </button>
          ) : null}

          {combos.length > 0 ? (
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-2 text-xs text-stone-500">
                <span className="flex-1">
                  {combos.length} variant{combos.length === 1 ? "" : "s"}
                </span>
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    const first = rowOf(state, rowKey(combos[0]));
                    const rows = { ...state.rows };
                    for (const c of combos)
                      rows[rowKey(c)] = { ...rowOf(state, rowKey(c)), stock: first.stock };
                    onChange({ ...state, rows });
                  }}
                >
                  Same stock for all
                </button>
              </div>
              <div className="overflow-hidden rounded-xl border border-stone-200 bg-white">
                <div className="grid grid-cols-[1fr_6.5rem_5rem] gap-2 border-b border-stone-200 px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-stone-500">
                  <span>Variant</span>
                  <span>Price (₦)</span>
                  <span>Stock</span>
                </div>
                <ul className="max-h-[22rem] divide-y divide-stone-100 overflow-y-auto">
                  {combos.map((c) => {
                    const key = rowKey(c);
                    const row = rowOf(state, key);
                    return (
                      <li
                        key={key}
                        className="grid grid-cols-[1fr_6.5rem_5rem] items-center gap-2 px-3 py-1.5"
                      >
                        <span className="truncate text-sm">{key}</span>
                        <input
                          inputMode="decimal"
                          value={row.price}
                          placeholder={defaultPrice || "Price"}
                          onChange={(e) =>
                            setRow(key, { price: e.target.value.replace(/[^0-9.]/g, "") })
                          }
                          className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-base sm:text-sm"
                          aria-label={`Price for ${key}`}
                        />
                        <input
                          inputMode="numeric"
                          value={row.stock}
                          onChange={(e) =>
                            setRow(key, { stock: e.target.value.replace(/\D/g, "") })
                          }
                          className="w-full rounded-lg border border-stone-200 px-2 py-1.5 text-base sm:text-sm"
                          aria-label={`Stock for ${key}`}
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
              <p className="text-xs text-stone-500">Leave a price empty to use the main price.</p>
            </div>
          ) : (
            <p className="text-xs text-stone-500">
              Type the values separated by commas, and a stock row appears for each.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function rowOf(state: VariantState, key: string): VariantRow {
  return state.rows[key] ?? { price: "", stock: "1" };
}

/** The request body's options/variants, or null for a one-item product. */
export function variantsBody(state: VariantState) {
  if (!state.enabled) return null;
  const { options, combos } = combinations(state);
  if (combos.length === 0) return null;
  const variants = combos.map((c) => {
    const row = rowOf(state, rowKey(c));
    return { values: c, price: row.price, stock: Number(row.stock || 0) };
  });
  return {
    options,
    variants,
    totalStock: variants.reduce((n, v) => n + v.stock, 0),
  };
}
