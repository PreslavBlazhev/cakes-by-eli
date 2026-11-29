import { describe, expect, it } from "vitest";

import {
  cartFulfillment,
  computeTotals,
  fulfillmentBlockerMessage,
  mergeCartLines,
  normalizePromoCode,
  percentOfCents,
  quoteCart,
  sanitizeQuantity,
} from "@/features/cart/pricing";
import type { PricingProduct, PromoDefinition } from "@/features/cart/pricing";

/*
 * ELI10 exactly as migration 0007 stores it: 01.12.2026 00:00 to (excluding)
 * 25.12.2026 00:00 in Europe/Sofia, which is UTC+2 in December.
 */
const XMAS_COOKIES = "11111111-1111-4111-8111-111111111111";
const XMAS_BOXES = "22222222-2222-4222-8222-222222222222";
const CAKES = "33333333-3333-4333-8333-333333333333";
// Not Christmas, despite the similar name: „Декорирани бисквити“.
const PLAIN_COOKIES = "44444444-4444-4444-8444-444444444444";

const ELI10: PromoDefinition = {
  code: "ELI10",
  percent: 10,
  label: "10% за коледни продукти",
  startsAt: new Date("2026-11-30T22:00:00Z"),
  endsAt: new Date("2026-12-24T22:00:00Z"),
  categoryIds: [XMAS_COOKIES, XMAS_BOXES],
  categoryNames: ["Коледни декорирани бисквитки", "Коледни сладки и празнични кутии"],
  isActive: true,
};

const DURING = new Date("2026-12-10T10:00:00Z");

function product(
  id: string,
  categoryId: string,
  basePriceCents: number | null,
  extra: Partial<PricingProduct> = {},
): PricingProduct {
  return {
    id,
    name: `Продукт ${id.slice(0, 4)}`,
    slug: id.slice(0, 4),
    categoryId,
    categoryName: "",
    categorySlug: "",
    imagePath: null,
    portions: null,
    basePriceCents,
    orderable: true,
    pickupAllowed: true,
    shippingAllowed: true,
    ...extra,
  };
}

const P = {
  // A Christmas cookie box named like any other product: eligibility is by
  // category id, never by the word „Коледа“ in a name.
  cookie: product("aaaaaaaa-0000-4000-8000-000000000001", XMAS_COOKIES, 2500, {
    name: "Зимна приказка",
  }),
  box: product("aaaaaaaa-0000-4000-8000-000000000002", XMAS_BOXES, 5000),
  cake: product("aaaaaaaa-0000-4000-8000-000000000003", CAKES, 4000, {
    name: "Коледна торта (не е в коледна категория)",
  }),
  plainCookie: product("aaaaaaaa-0000-4000-8000-000000000004", PLAIN_COOKIES, 1000),
  small: product("aaaaaaaa-0000-4000-8000-000000000005", XMAS_COOKIES, 1050),
  quoted: product("aaaaaaaa-0000-4000-8000-000000000006", XMAS_BOXES, null),
};

const catalog = new Map(Object.values(P).map((p) => [p.id, p]));

function quote(
  lines: { productId: string; quantity: number }[],
  code: string | null = "ELI10",
  now: Date = DURING,
  promo: PromoDefinition | null = ELI10,
) {
  return quoteCart({ lines, products: catalog, promoCode: code, promo, now });
}

describe("ELI10 — the examples from the brief", () => {
  it("Christmas products for 100 € → 10 € off → 90 €", () => {
    const result = quote([
      { productId: P.cookie.id, quantity: 2 }, // 50.00
      { productId: P.box.id, quantity: 1 }, // 50.00
    ]);
    expect(result.promo?.status).toBe("applied");
    expect(result.totals).toMatchObject({
      subtotalCents: 10000,
      eligibleCents: 10000,
      discountCents: 1000,
      totalCents: 9000,
    });
  });

  it("100 € Christmas + 40 € other → 10 € off → 130 €", () => {
    const result = quote([
      { productId: P.box.id, quantity: 2 }, // 100.00 eligible
      { productId: P.cake.id, quantity: 1 }, // 40.00 not eligible
    ]);
    expect(result.totals).toMatchObject({
      subtotalCents: 14000,
      eligibleCents: 10000,
      discountCents: 1000,
      totalCents: 13000,
    });
    const cake = result.lines.find((line) => line.productId === P.cake.id);
    expect(cake?.promoEligible).toBe(false);
  });

  it("one eligible product for 10,50 € → 1,05 € off → 9,45 €", () => {
    const result = quote([{ productId: P.small.id, quantity: 1 }]);
    expect(result.totals.discountCents).toBe(105);
    expect(result.totals.totalCents).toBe(945);
  });

  it("needs no minimum quantity — one item is enough", () => {
    const result = quote([{ productId: P.cookie.id, quantity: 1 }]);
    expect(result.promo?.status).toBe("applied");
    expect(result.totals.discountCents).toBe(250);
  });
});

describe("ELI10 — period in Europe/Sofia", () => {
  const line = [{ productId: P.cookie.id, quantity: 1 }];

  it("is not valid before 01.12.2026 00:00 Sofia time", () => {
    const result = quote(line, "ELI10", new Date("2026-11-30T21:59:59.999Z"));
    expect(result.promo?.status).toBe("not_started");
    expect(result.promo?.message).toContain("01.12.2026");
    expect(result.promo?.message).toContain("24.12.2026");
    expect(result.totals.discountCents).toBe(0);
  });

  it("starts exactly at 01.12.2026 00:00 Sofia time (22:00 UTC the day before)", () => {
    const result = quote(line, "ELI10", new Date("2026-11-30T22:00:00.000Z"));
    expect(result.promo?.status).toBe("applied");
  });

  it("is still valid at 24.12.2026 23:59:59 Sofia time", () => {
    const result = quote(line, "ELI10", new Date("2026-12-24T21:59:59.999Z"));
    expect(result.promo?.status).toBe("applied");
  });

  it("has expired at 25.12.2026 00:00 Sofia time", () => {
    const result = quote(line, "ELI10", new Date("2026-12-24T22:00:00.000Z"));
    expect(result.promo?.status).toBe("expired");
    expect(result.promo?.message).toContain("24.12.2026");
    expect(result.totals.discountCents).toBe(0);
  });

  it("is not valid today (29.11.2026), before the campaign", () => {
    const result = quote(line, "ELI10", new Date("2026-11-29T12:00:00Z"));
    expect(result.promo?.status).toBe("not_started");
  });
});

describe("ELI10 — eligible products", () => {
  it("rejects a cart with only other categories, with a specific message", () => {
    const result = quote([
      { productId: P.cake.id, quantity: 1 },
      { productId: P.plainCookie.id, quantity: 3 },
    ]);
    expect(result.promo?.status).toBe("no_eligible");
    expect(result.promo?.message).toContain("Коледни декорирани бисквитки");
    expect(result.totals.discountCents).toBe(0);
    expect(result.totals.totalCents).toBe(7000);
  });

  it("decides by category id, not by a Christmas word in the name", () => {
    const result = quote([{ productId: P.cake.id, quantity: 1 }]);
    expect(result.promo?.status).toBe("no_eligible");
  });

  it("counts quantities in the eligible sum", () => {
    const result = quote([{ productId: P.cookie.id, quantity: 3 }]);
    expect(result.totals.eligibleCents).toBe(7500);
    expect(result.totals.discountCents).toBe(750);
  });

  it("recalculates when quantities change and stops when eligible lines are removed", () => {
    const one = quote([
      { productId: P.cookie.id, quantity: 1 },
      { productId: P.cake.id, quantity: 1 },
    ]);
    expect(one.totals.discountCents).toBe(250);

    const more = quote([
      { productId: P.cookie.id, quantity: 4 },
      { productId: P.cake.id, quantity: 1 },
    ]);
    expect(more.totals.discountCents).toBe(1000);

    const removed = quote([{ productId: P.cake.id, quantity: 1 }]);
    expect(removed.promo?.status).toBe("no_eligible");
    expect(removed.totals.discountCents).toBe(0);
    expect(removed.totals.totalCents).toBe(4000);
  });

  it("never turns a product without a price into a 0 € line", () => {
    const result = quote([
      { productId: P.quoted.id, quantity: 2 },
      { productId: P.cookie.id, quantity: 1 },
    ]);
    const quoted = result.lines.find((line) => line.productId === P.quoted.id);
    expect(quoted?.unitPriceCents).toBeNull();
    expect(quoted?.lineTotalCents).toBeNull();
    expect(quoted?.promoEligible).toBe(false);
    expect(result.totals.hasUnpricedItems).toBe(true);
    expect(result.totals.subtotalCents).toBe(2500);
    expect(result.totals.discountCents).toBe(250);
  });

  it("a cart of only unpriced Christmas items has nothing to discount", () => {
    const result = quote([{ productId: P.quoted.id, quantity: 1 }]);
    expect(result.promo?.status).toBe("no_eligible");
  });

  it("does not discount delivery or fees", () => {
    const totals = computeTotals(
      quote([{ productId: P.box.id, quantity: 1 }]).lines,
      quote([{ productId: P.box.id, quantity: 1 }]).promo,
    );
    expect(totals.feesCents).toBe(0);
    expect(totals.discountCents).toBe(500);
  });
});

describe("promo code input", () => {
  it("accepts surrounding spaces and any letter case", () => {
    expect(normalizePromoCode("  eli10 ")).toBe("ELI10");
    expect(normalizePromoCode("Eli10")).toBe("ELI10");
    const result = quote([{ productId: P.cookie.id, quantity: 1 }], " eLi10  ");
    expect(result.promo?.status).toBe("applied");
    expect(result.promo?.code).toBe("ELI10");
  });

  it("names a wrong code", () => {
    const result = quote([{ productId: P.cookie.id, quantity: 1 }], "ELI20", DURING, null);
    expect(result.promo?.status).toBe("unknown");
    expect(result.promo?.message).toBe("Промокодът „ELI20“ не е валиден.");
    expect(result.totals.discountCents).toBe(0);
  });

  it("treats a deactivated code as unknown", () => {
    const result = quote([{ productId: P.cookie.id, quantity: 1 }], "ELI10", DURING, {
      ...ELI10,
      isActive: false,
    });
    expect(result.promo?.status).toBe("unknown");
  });

  it("no code — no verdict, full price", () => {
    const result = quote([{ productId: P.cookie.id, quantity: 1 }], "");
    expect(result.promo).toBeNull();
    expect(result.totals.totalCents).toBe(2500);
  });
});

describe("money", () => {
  it("rounds 10 % half up to whole cents", () => {
    expect(percentOfCents(1050, 10)).toBe(105);
    expect(percentOfCents(1055, 10)).toBe(106); // 105.5 → 106
    expect(percentOfCents(1054, 10)).toBe(105); // 105.4 → 105
    expect(percentOfCents(5, 10)).toBe(1); // 0.5 → 1
    expect(percentOfCents(4, 10)).toBe(0);
    expect(percentOfCents(0, 10)).toBe(0);
  });

  it("rounds once on the eligible sum, not per line", () => {
    // 3 × 10.55 = 31.65 → 3.165 → 3.17 (per line it would be 3 × 1.06 = 3.18).
    const odd = product("aaaaaaaa-0000-4000-8000-000000000007", XMAS_COOKIES, 1055);
    const result = quoteCart({
      lines: [{ productId: odd.id, quantity: 3 }],
      products: new Map([[odd.id, odd]]),
      promoCode: "ELI10",
      promo: ELI10,
      now: DURING,
    });
    expect(result.totals.discountCents).toBe(317);
    expect(result.totals.totalCents).toBe(3165 - 317);
  });
});

describe("cart lines", () => {
  it("merges the same product into one line and drops invalid quantities", () => {
    expect(
      mergeCartLines([
        { productId: "a", quantity: 1 },
        { productId: "b", quantity: 2 },
        { productId: "a", quantity: 3 },
        { productId: "c", quantity: 0 },
        { productId: "d", quantity: -4 },
        { productId: "e", quantity: Number.NaN },
      ]),
    ).toEqual([
      { productId: "a", quantity: 4 },
      { productId: "b", quantity: 2 },
    ]);
  });

  it("clamps quantities to whole numbers between 1 and 99", () => {
    expect(sanitizeQuantity(2.7)).toBe(2);
    expect(sanitizeQuantity("3")).toBe(3);
    expect(sanitizeQuantity(0)).toBeNull();
    expect(sanitizeQuantity(1000)).toBe(99);
    expect(sanitizeQuantity("abc")).toBeNull();
  });

  it("reports products that can no longer be ordered", () => {
    const hidden = product("aaaaaaaa-0000-4000-8000-000000000008", CAKES, 900, {
      orderable: false,
    });
    const result = quoteCart({
      lines: [
        { productId: hidden.id, quantity: 1 },
        { productId: "aaaaaaaa-0000-4000-8000-00000000dead", quantity: 1 },
        { productId: P.cake.id, quantity: 1 },
      ],
      products: new Map([...catalog, [hidden.id, hidden]]),
      promoCode: null,
      promo: null,
      now: DURING,
    });
    expect(result.missing).toEqual([
      hidden.id,
      "aaaaaaaa-0000-4000-8000-00000000dead",
    ]);
    expect(result.totals.totalCents).toBe(4000);
  });
});

describe("delivery for a mixed cart", () => {
  it("offers only what every product allows, and says which product blocks the rest", () => {
    const pickupOnly = product("aaaaaaaa-0000-4000-8000-000000000009", CAKES, 3000, {
      name: "Торта",
      shippingAllowed: false,
    });
    const result = quoteCart({
      lines: [
        { productId: pickupOnly.id, quantity: 1 },
        { productId: P.box.id, quantity: 1 },
      ],
      products: new Map([...catalog, [pickupOnly.id, pickupOnly]]),
      promoCode: null,
      promo: null,
      now: DURING,
    });
    const { methods, blockers } = cartFulfillment(result.lines);
    expect(methods).toEqual(["PICKUP"]);
    expect(blockers.ECONT_OFFICE).toEqual(["Торта"]);
    expect(fulfillmentBlockerMessage("ECONT_OFFICE", ["Торта"])).toBe(
      "„Торта“ не може да се изпраща с куриер.",
    );
  });

  it("has no common method when one product is pickup-only and another shipping-only", () => {
    const a = product("aaaaaaaa-0000-4000-8000-00000000000a", CAKES, 100, {
      shippingAllowed: false,
    });
    const b = product("aaaaaaaa-0000-4000-8000-00000000000b", CAKES, 100, {
      pickupAllowed: false,
    });
    const result = quoteCart({
      lines: [
        { productId: a.id, quantity: 1 },
        { productId: b.id, quantity: 1 },
      ],
      products: new Map([
        [a.id, a],
        [b.id, b],
      ]),
      promoCode: null,
      promo: null,
      now: DURING,
    });
    expect(cartFulfillment(result.lines).methods).toEqual([]);
  });
});
