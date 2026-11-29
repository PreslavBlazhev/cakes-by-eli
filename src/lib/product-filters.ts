/**
 * Admin → Продукти: search by name and filter by category, together. Pure so
 * it is tested without a database; the page applies it to the whole list
 * (there is no pagination), not to a page of it.
 */

export type ProductFilters = {
  /** Free text matched against the product name. */
  q: string;
  /** A category id, or "" for „Всички категории“. */
  category: string;
};

const MAX_QUERY = 100;

/** Case-insensitive in Bulgarian, whitespace-tolerant. */
export function normalizeSearch(value: string): string {
  return value
    .normalize("NFC")
    .toLocaleLowerCase("bg")
    .replace(/\s+/g, " ")
    .trim();
}

/** Reads the filters from the URL, dropping anything malformed. */
export function readProductFilters(params: {
  q?: string | string[];
  category?: string | string[];
}): ProductFilters {
  const first = (value: string | string[] | undefined) =>
    (Array.isArray(value) ? value[0] : value) ?? "";
  const category = first(params.category).trim();
  return {
    q: first(params.q).slice(0, MAX_QUERY),
    category: /^[0-9a-f-]{36}$/i.test(category) ? category : "",
  };
}

export function filterProducts<T extends { name: string; categoryId: string }>(
  products: readonly T[],
  filters: ProductFilters,
): T[] {
  const query = normalizeSearch(filters.q);
  return products.filter(
    (product) =>
      (!filters.category || product.categoryId === filters.category) &&
      (!query || normalizeSearch(product.name).includes(query)),
  );
}

/** `q=…&category=…` with empty values left out; "" when nothing is set. */
export function productFiltersQuery(filters: ProductFilters): string {
  const params = new URLSearchParams();
  if (filters.q.trim()) params.set("q", filters.q.trim());
  if (filters.category) params.set("category", filters.category);
  return params.toString();
}
