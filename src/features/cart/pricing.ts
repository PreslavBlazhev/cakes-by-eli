/**
 * Cart pricing and the promo code rules — pure functions, no database.
 *
 * The browser uses them only for display; the server action that writes an
 * order calls the same functions on products and promo rows it has just
 * loaded itself, so nothing the browser sends about prices, categories or
 * percentages is ever used.
 *
 * Money is integer euro cents throughout. A product without a fixed price
 * stays `null` — it is quoted by the owner and never becomes a 0 € line.
 */

export const MAX_LINE_QUANTITY = 99;
export const MAX_CART_LINES = 40;

/** The current state of a product as the server knows it. */
export type PricingProduct = {
  id: string;
  name: string;
  slug: string;
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  imagePath: string | null;
  portions: string | null;
  basePriceCents: number | null;
  /** Visible in the menu and accepting orders. */
  orderable: boolean;
  pickupAllowed: boolean;
  shippingAllowed: boolean;
  /** Econt methods this product allows; missing = office and address. */
  shipMethods?: readonly string[];
};

export type PromoDefinition = {
  code: string;
  percent: number;
  label: string;
  startsAt: Date;
  /** Exclusive. */
  endsAt: Date;
  categoryIds: string[];
  /** Current names of those categories, for messages only. */
  categoryNames?: string[];
  isActive: boolean;
};

export type CartLineInput = { productId: string; quantity: number };

export type PricedLine = {
  productId: string;
  product: PricingProduct;
  quantity: number;
  unitPriceCents: number | null;
  lineTotalCents: number | null;
  promoEligible: boolean;
};

export type PromoStatus =
  | "applied"
  | "unknown"
  | "not_started"
  | "expired"
  | "no_eligible";

export type PromoResult = {
  /** The code as typed, normalised (trimmed, upper case). */
  code: string;
  status: PromoStatus;
  message: string;
  percent: number | null;
  label: string;
};

export type CartTotals = {
  /** Sum of the priced lines before any discount. */
  subtotalCents: number;
  /** Sum of the priced lines the promo applies to. */
  eligibleCents: number;
  discountCents: number;
  /** Delivery and other fees. The courier is paid by the receiver, so 0. */
  feesCents: number;
  totalCents: number;
  /** Some line is quoted after agreement and is not in the sums. */
  hasUnpricedItems: boolean;
  itemCount: number;
};

/** "  eli10 " → "ELI10". */
export function normalizePromoCode(input: string | null | undefined): string {
  return (input ?? "").trim().toUpperCase();
}

/** Clamps whatever arrived to a whole number of items in 1..MAX. */
export function sanitizeQuantity(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return null;
  const whole = Math.floor(number);
  if (whole < 1) return null;
  return Math.min(whole, MAX_LINE_QUANTITY);
}

/**
 * Merges lines for the same product (same product + same settings is one
 * line) and drops anything that is not a positive whole quantity.
 */
export function mergeCartLines(lines: readonly CartLineInput[]): CartLineInput[] {
  const merged = new Map<string, number>();
  for (const line of lines) {
    const quantity = sanitizeQuantity(line.quantity);
    if (!quantity || !line.productId) continue;
    merged.set(
      line.productId,
      Math.min(MAX_LINE_QUANTITY, (merged.get(line.productId) ?? 0) + quantity),
    );
  }
  return [...merged].map(([productId, quantity]) => ({ productId, quantity }));
}

/** Percent of an amount in cents, rounded half up to a whole cent. */
export function percentOfCents(amountCents: number, percent: number): number {
  if (amountCents <= 0 || percent <= 0) return 0;
  // Integer arithmetic: amount × percent is exact, then round half up.
  return Math.floor((amountCents * percent + 50) / 100);
}

/** Whether `now` is inside [startsAt, endsAt). */
export function promoPeriodState(
  promo: Pick<PromoDefinition, "startsAt" | "endsAt">,
  now: Date,
): "before" | "active" | "after" {
  const t = now.getTime();
  if (t < promo.startsAt.getTime()) return "before";
  if (t >= promo.endsAt.getTime()) return "after";
  return "active";
}

const SOFIA_DATE = new Intl.DateTimeFormat("bg-BG", {
  timeZone: "Europe/Sofia",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** The last day of the period, as people read it: endsAt is exclusive. */
function lastDay(promo: PromoDefinition): string {
  return SOFIA_DATE.format(new Date(promo.endsAt.getTime() - 1));
}

export function priceLines(
  lines: readonly CartLineInput[],
  products: ReadonlyMap<string, PricingProduct>,
  eligibleCategoryIds: ReadonlySet<string>,
): { priced: PricedLine[]; missing: string[] } {
  const priced: PricedLine[] = [];
  const missing: string[] = [];

  for (const line of mergeCartLines(lines)) {
    const product = products.get(line.productId);
    if (!product || !product.orderable) {
      missing.push(line.productId);
      continue;
    }
    const unit = product.basePriceCents;
    priced.push({
      productId: product.id,
      product,
      quantity: line.quantity,
      unitPriceCents: unit,
      lineTotalCents: unit === null ? null : unit * line.quantity,
      promoEligible: unit !== null && eligibleCategoryIds.has(product.categoryId),
    });
  }

  return { priced, missing };
}

/**
 * Decides whether a typed code applies to these lines at `now`, and why not
 * when it does not. `promo` is the row found for the normalised code, or null.
 */
export function evaluatePromo(
  typed: string,
  promo: PromoDefinition | null,
  lines: readonly PricedLine[],
  now: Date,
): PromoResult | null {
  const code = normalizePromoCode(typed);
  if (!code) return null;

  const base = { code, percent: null, label: "" };

  if (!promo || !promo.isActive || normalizePromoCode(promo.code) !== code) {
    return {
      ...base,
      status: "unknown",
      message: `Промокодът „${code}“ не е валиден.`,
    };
  }

  const period = promoPeriodState(promo, now);
  if (period === "before") {
    return {
      ...base,
      status: "not_started",
      message: `Промокодът ${promo.code} важи от ${SOFIA_DATE.format(promo.startsAt)} до ${lastDay(promo)} включително.`,
    };
  }
  if (period === "after") {
    return {
      ...base,
      status: "expired",
      message: `Промокодът ${promo.code} беше валиден до ${lastDay(promo)} и вече е изтекъл.`,
    };
  }

  const eligible = new Set(promo.categoryIds);
  const hasEligible = lines.some(
    (line) =>
      line.unitPriceCents !== null && eligible.has(line.product.categoryId),
  );
  if (!hasEligible) {
    return {
      ...base,
      status: "no_eligible",
      message: `Промокодът ${promo.code} важи само за продукти от ${
        promo.categoryNames?.length
          ? `категориите ${promo.categoryNames.map((name) => `„${name}“`).join(" и ")}`
          : "определени категории"
      }. В количката няма такива продукти.`,
    };
  }

  return {
    code: promo.code,
    status: "applied",
    message: `Промокод ${promo.code} е приложен.`,
    percent: promo.percent,
    label: promo.label,
  };
}

/** Sums priced lines and applies an *applied* promo to the eligible ones. */
export function computeTotals(
  lines: readonly PricedLine[],
  promo: PromoResult | null,
): CartTotals {
  let subtotalCents = 0;
  let eligibleCents = 0;
  let hasUnpricedItems = false;
  let itemCount = 0;

  for (const line of lines) {
    itemCount += line.quantity;
    if (line.lineTotalCents === null) {
      hasUnpricedItems = true;
      continue;
    }
    subtotalCents += line.lineTotalCents;
    if (line.promoEligible) eligibleCents += line.lineTotalCents;
  }

  const applied = promo?.status === "applied" && promo.percent !== null;
  const discountCents = applied
    ? Math.min(eligibleCents, percentOfCents(eligibleCents, promo.percent!))
    : 0;
  const feesCents = 0;

  return {
    subtotalCents,
    eligibleCents: applied ? eligibleCents : 0,
    discountCents,
    feesCents,
    totalCents: subtotalCents - discountCents + feesCents,
    hasUnpricedItems,
    itemCount,
  };
}

/** One full quote: lines, promo verdict and totals. */
export function quoteCart(input: {
  lines: readonly CartLineInput[];
  products: ReadonlyMap<string, PricingProduct>;
  promoCode: string | null | undefined;
  promo: PromoDefinition | null;
  now: Date;
}) {
  // Eligibility of each line is decided only once the code is valid now.
  const typed = normalizePromoCode(input.promoCode);
  const plain = priceLines(input.lines, input.products, new Set());
  const verdict = typed
    ? evaluatePromo(typed, input.promo, plain.priced, input.now)
    : null;

  const eligibleIds =
    verdict?.status === "applied" && input.promo
      ? new Set(input.promo.categoryIds)
      : new Set<string>();
  const { priced, missing } = priceLines(input.lines, input.products, eligibleIds);

  return {
    lines: priced,
    missing,
    promo: verdict,
    totals: computeTotals(priced, verdict),
  };
}

export type FulfillmentKind =
  | "PICKUP"
  | "ECONT_OFFICE"
  | "ECONT_ADDRESS"
  | "ECONT_APS";

type EcontKind = Exclude<FulfillmentKind, "PICKUP">;

/**
 * What each line costs after the promo, in whole cents that add up to the
 * order total. Needed when an order travels in several parcels and each has
 * its own cash on delivery. Null for a line priced after agreement.
 */
export function netLineCents(
  lines: readonly PricedLine[],
  totals: Pick<CartTotals, "eligibleCents" | "discountCents">,
): (number | null)[] {
  let eligibleLeft = totals.eligibleCents;
  let discountLeft = totals.discountCents;
  return lines.map((line) => {
    if (line.lineTotalCents === null) return null;
    if (!line.promoEligible || eligibleLeft <= 0) return line.lineTotalCents;
    // Each line takes its share of what is left, so the last one takes the rest.
    const share = Math.round((discountLeft * line.lineTotalCents) / eligibleLeft);
    eligibleLeft -= line.lineTotalCents;
    discountLeft -= share;
    return line.lineTotalCents - share;
  });
}

/**
 * Which delivery methods every product in the cart allows, and for each method
 * that is not possible, which products stand in the way.
 */
export function cartFulfillment(
  lines: readonly PricedLine[],
  /** Econt methods the shop has switched on. */
  shopMethods: readonly EcontKind[] = ["ECONT_OFFICE", "ECONT_ADDRESS"],
): {
  methods: FulfillmentKind[];
  blockers: Partial<Record<FulfillmentKind, string[]>>;
} {
  const noPickup = lines
    .filter((line) => !line.product.pickupAllowed)
    .map((line) => line.product.name);
  const refuses = (line: PricedLine, method: EcontKind) =>
    !line.product.shippingAllowed ||
    !(line.product.shipMethods ?? ["ECONT_OFFICE", "ECONT_ADDRESS"]).includes(method);

  const methods: FulfillmentKind[] = [];
  const blockers: Partial<Record<FulfillmentKind, string[]>> = {};

  if (noPickup.length === 0) methods.push("PICKUP");
  else blockers.PICKUP = noPickup;

  for (const method of shopMethods) {
    const blocking = lines
      .filter((line) => refuses(line, method))
      .map((line) => line.product.name);
    if (blocking.length === 0) methods.push(method);
    else blockers[method] = blocking;
  }

  return { methods, blockers };
}

/** „„Торта“ и „Кутия“ не могат …“ — the customer-facing reason. */
export function fulfillmentBlockerMessage(
  method: FulfillmentKind,
  names: readonly string[],
): string {
  const list = names.map((name) => `„${name}“`).join(", ");
  const plural = names.length > 1;
  return method === "PICKUP"
    ? `${list} ${plural ? "не се предлагат" : "не се предлага"} за вземане на място.`
    : `${list} ${plural ? "не могат" : "не може"} да се изпраща${plural ? "т" : ""} ${
        method === "ECONT_APS" ? "до Еконтомат" : "с куриер"
      }.`;
}
