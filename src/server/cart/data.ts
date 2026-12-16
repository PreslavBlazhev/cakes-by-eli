import { asc, inArray } from "drizzle-orm";
import { eq } from "drizzle-orm";

import { db } from "@/db/client";
import { categories, productImages, products, promoCodes } from "@/db/schema";
import {
  cartFulfillment,
  normalizePromoCode,
  quoteCart,
} from "@/features/cart/pricing";
import type {
  CartLineInput,
  PricingProduct,
  PromoDefinition,
} from "@/features/cart/pricing";
import { econtEnvironment } from "@/lib/econt/client";
import { shopMethods } from "@/lib/econt/settings";
import type { EcontSettings } from "@/lib/econt/settings";
import { ORDERABLE_AVAILABILITY } from "@/lib/labels";
import { getEcontSettings } from "@/server/queries/econt-settings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ServerPricingProduct = PricingProduct & {
  dessertTypeId: string | null;
  shipWeightKg: string | null;
  shipLengthCm: number | null;
  shipWidthCm: number | null;
  shipHeightCm: number | null;
  packageCount: number;
  packExtraWeightKg: string | null;
  shipSeparately: boolean;
  shipCombinable: boolean;
};

/**
 * The current, trusted state of the products in a cart, straight from the
 * database. Archived, hidden and unavailable products come back with
 * `orderable: false` so the cart can say what happened to them.
 */
export async function loadPricingProducts(
  ids: readonly string[],
): Promise<Map<string, ServerPricingProduct>> {
  const wanted = [...new Set(ids.filter((id) => UUID.test(id)))];
  const result = new Map<string, ServerPricingProduct>();
  if (wanted.length === 0) return result;

  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      slug: products.slug,
      categoryId: products.categoryId,
      categoryName: categories.name,
      categorySlug: categories.slug,
      portions: products.portions,
      basePriceCents: products.basePriceCents,
      availability: products.availability,
      archivedAt: products.archivedAt,
      pickupAllowed: products.pickupAllowed,
      shippingAllowed: products.shippingAllowed,
      dessertTypeId: products.dessertTypeId,
      shipWeightKg: products.shipWeightKg,
      shipLengthCm: products.shipLengthCm,
      shipWidthCm: products.shipWidthCm,
      shipHeightCm: products.shipHeightCm,
      packageCount: products.packageCount,
      packExtraWeightKg: products.packExtraWeightKg,
      shipSeparately: products.shipSeparately,
      shipCombinable: products.shipCombinable,
      shipMethods: products.shipMethods,
    })
    .from(products)
    .innerJoin(categories, eq(products.categoryId, categories.id))
    .where(inArray(products.id, wanted));

  const images = await db
    .select({ productId: productImages.productId, path: productImages.path })
    .from(productImages)
    .where(inArray(productImages.productId, wanted))
    .orderBy(asc(productImages.sortOrder));

  const firstImage = new Map<string, string>();
  for (const image of images) {
    if (!firstImage.has(image.productId)) firstImage.set(image.productId, image.path);
  }

  for (const row of rows) {
    result.set(row.id, {
      id: row.id,
      name: row.name,
      slug: row.slug,
      categoryId: row.categoryId,
      categoryName: row.categoryName,
      categorySlug: row.categorySlug,
      imagePath: firstImage.get(row.id) ?? null,
      portions: row.portions,
      basePriceCents: row.basePriceCents,
      orderable:
        !row.archivedAt && ORDERABLE_AVAILABILITY.includes(row.availability),
      pickupAllowed: row.pickupAllowed,
      shippingAllowed: row.shippingAllowed,
      dessertTypeId: row.dessertTypeId,
      shipWeightKg: row.shipWeightKg,
      shipLengthCm: row.shipLengthCm,
      shipWidthCm: row.shipWidthCm,
      shipHeightCm: row.shipHeightCm,
      packageCount: row.packageCount,
      packExtraWeightKg: row.packExtraWeightKg,
      shipSeparately: row.shipSeparately,
      shipCombinable: row.shipCombinable,
      shipMethods: row.shipMethods,
    });
  }

  return result;
}

/** The promo row for a typed code, with its categories' current names. */
export async function loadPromo(
  typed: string | null | undefined,
): Promise<PromoDefinition | null> {
  const code = normalizePromoCode(typed);
  if (!code || code.length > 40) return null;

  const rows = await db
    .select()
    .from(promoCodes)
    .where(eq(promoCodes.code, code))
    .limit(1);
  const row = rows[0];
  if (!row) return null;

  const names =
    row.categoryIds.length > 0
      ? await db
          .select({ id: categories.id, name: categories.name })
          .from(categories)
          .where(inArray(categories.id, row.categoryIds))
          .orderBy(asc(categories.sortOrder), asc(categories.name))
      : [];

  return {
    code: row.code,
    percent: row.percent,
    label: row.label,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    categoryIds: row.categoryIds,
    categoryNames: names.map((c) => c.name),
    isActive: row.isActive,
  };
}

/** Loads everything fresh and prices the cart on the server. */
export async function serverQuote(
  lines: readonly CartLineInput[],
  promoCode: string | null | undefined,
  now: Date = new Date(),
) {
  const [productMap, promo, shippingSettings] = await Promise.all([
    loadPricingProducts(lines.map((line) => line.productId)),
    loadPromo(promoCode),
    getEcontSettings(),
  ]);
  const quote = quoteCart({
    lines,
    products: productMap,
    promoCode,
    promo,
    now,
  });
  return { ...quote, productMap, promoDefinition: promo, shippingSettings };
}

/** Delivery methods for these lines, under the shop's own Econt settings. */
export function quoteFulfillment(
  lines: Parameters<typeof cartFulfillment>[0],
  settings: EcontSettings,
) {
  const shop = shopMethods(settings, econtEnvironment());
  return { ...cartFulfillment(lines, shop.methods), notes: shop.notes };
}

/** The part of a server quote the browser may see. */
export function toClientQuote(
  quote: Awaited<ReturnType<typeof serverQuote>>,
): import("@/features/cart/types").CartQuote {
  const fulfillment = quoteFulfillment(quote.lines, quote.shippingSettings);
  return {
    lines: quote.lines.map((line) => ({
      productId: line.product.id,
      name: line.product.name,
      slug: line.product.slug,
      categoryName: line.product.categoryName,
      categorySlug: line.product.categorySlug,
      imagePath: line.product.imagePath,
      portions: line.product.portions,
      options: [],
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      lineTotalCents: line.lineTotalCents,
      promoEligible: line.promoEligible,
      pickupAllowed: line.product.pickupAllowed,
      shippingAllowed: line.product.shippingAllowed,
    })),
    unavailable: quote.missing.map((productId) => ({
      productId,
      name: quote.productMap.get(productId)?.name ?? null,
    })),
    promo: quote.promo,
    totals: quote.totals,
    fulfillment,
  };
}
