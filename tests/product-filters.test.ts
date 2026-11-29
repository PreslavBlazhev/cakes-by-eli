import { describe, expect, it } from "vitest";

import {
  filterProducts,
  normalizeSearch,
  productFiltersQuery,
  readProductFilters,
} from "@/lib/product-filters";

const XMAS = "11111111-1111-4111-8111-111111111111";
const CAKES = "22222222-2222-4222-8222-222222222222";

const products = [
  { name: "Зимна приказка", categoryId: XMAS },
  { name: "Снежно еленче", categoryId: XMAS },
  { name: "Коледна прегръдка", categoryId: XMAS },
  { name: "Шоколадова торта", categoryId: CAKES },
  { name: "Торта „Червено кадифе“", categoryId: CAKES },
];

describe("Admin → Продукти filters", () => {
  it("searches by name regardless of letter case, in Cyrillic", () => {
    expect(filterProducts(products, { q: "ТОРТА", category: "" }).map((p) => p.name)).toEqual([
      "Шоколадова торта",
      "Торта „Червено кадифе“",
    ]);
    expect(filterProducts(products, { q: "  снежно  ", category: "" })).toHaveLength(1);
  });

  it("filters by category, with „Всички категории“ as empty", () => {
    expect(filterProducts(products, { q: "", category: XMAS })).toHaveLength(3);
    expect(filterProducts(products, { q: "", category: "" })).toHaveLength(5);
  });

  it("applies search and category together", () => {
    expect(filterProducts(products, { q: "коледна", category: XMAS }).map((p) => p.name)).toEqual([
      "Коледна прегръдка",
    ]);
    expect(filterProducts(products, { q: "коледна", category: CAKES })).toEqual([]);
  });

  it("filters the whole list, keeping its order", () => {
    const many = Array.from({ length: 120 }, (_, i) => ({
      name: i % 40 === 0 ? `Торта ${i}` : `Бисквита ${i}`,
      categoryId: CAKES,
    }));
    expect(filterProducts(many, { q: "торта", category: "" }).map((p) => p.name)).toEqual([
      "Торта 0",
      "Торта 40",
      "Торта 80",
    ]);
  });

  it("reads the URL defensively and writes back only what is set", () => {
    expect(readProductFilters({ q: "торта", category: XMAS })).toEqual({ q: "торта", category: XMAS });
    expect(readProductFilters({ category: "not-a-uuid" })).toEqual({ q: "", category: "" });
    expect(readProductFilters({ q: ["a", "b"] })).toEqual({ q: "a", category: "" });
    expect(productFiltersQuery({ q: "  ", category: "" })).toBe("");
    expect(productFiltersQuery({ q: "торта", category: CAKES })).toBe(
      `q=${encodeURIComponent("торта")}&category=${CAKES}`,
    );
  });

  it("normalises whitespace and case", () => {
    expect(normalizeSearch("  Шоколадова   ТОРТА ")).toBe("шоколадова торта");
  });
});
