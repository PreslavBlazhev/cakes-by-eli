"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Loader2, Search, X } from "lucide-react";

import { productFiltersQuery } from "@/lib/product-filters";
import type { ProductFilters as Filters } from "@/lib/product-filters";

/**
 * Search box and category filter above the products table. Both live in the
 * URL (?q=…&category=…), so a reload, a shared link or coming back from a
 * product keeps them.
 */
export function ProductFilters({
  initial,
  categories,
  total,
  shown,
}: {
  initial: Filters;
  categories: { id: string; name: string }[];
  total: number;
  shown: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState(initial.q);
  const [category, setCategory] = useState(initial.category);
  const [pending, startTransition] = useTransition();
  const first = useRef(true);

  function navigate(next: Filters) {
    const query = productFiltersQuery(next);
    startTransition(() => {
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    });
  }

  // Typing filters after a short pause; the category applies at once.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = window.setTimeout(() => navigate({ q, category }), 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const active = Boolean(q.trim() || category);

  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <label className="flex min-w-[220px] flex-1 flex-col gap-1.5">
        <span className="text-[0.79rem] font-extrabold text-ink-soft">
          Търсене по име
        </span>
        <span className="relative">
          <Search
            size={15}
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint"
          />
          <input
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="напр. бисквитки"
            maxLength={100}
            className="min-h-10 w-full rounded-[3px] border border-line-strong bg-paper pl-9 pr-3 text-[0.9rem] focus:border-ink focus:outline-none"
          />
        </span>
      </label>

      <label className="flex min-w-[200px] flex-col gap-1.5">
        <span className="text-[0.79rem] font-extrabold text-ink-soft">Категория</span>
        <select
          value={category}
          onChange={(event) => {
            setCategory(event.target.value);
            navigate({ q, category: event.target.value });
          }}
          className="min-h-10 rounded-[3px] border border-line-strong bg-paper px-3 text-[0.9rem] focus:border-ink focus:outline-none"
        >
          <option value="">Всички категории</option>
          {categories.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>

      <button
        type="button"
        disabled={!active}
        onClick={() => {
          setQ("");
          setCategory("");
          navigate({ q: "", category: "" });
        }}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-[3px] border border-line bg-paper px-3.5 text-[0.84rem] font-semibold transition-colors hover:border-ink disabled:opacity-40"
      >
        <X size={14} aria-hidden="true" />
        Изчисти филтрите
      </button>

      <p className="flex min-h-10 items-center gap-2 text-[0.82rem] text-ink-faint" aria-live="polite">
        {pending ? <Loader2 size={13} aria-hidden="true" className="animate-spin" /> : null}
        {active ? `Показани ${shown} от ${total}` : `${total} продукта`}
      </p>
    </div>
  );
}
