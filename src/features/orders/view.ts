import type { OrderDelivery, OrderSnapshot } from "./snapshot";
import { readSnapshot, snapshotTitle } from "./snapshot";

/**
 * One way to read "what was ordered and for how much" from any order — a cart
 * order with `order_items` rows, or an older single-product / custom-dessert
 * order that only has its snapshot. Admin pages, the print sheet, the QR
 * summary and the e-mails all go through here, so they cannot disagree.
 */

export type OrderItemView = {
  name: string;
  categoryName: string;
  portions: string | null;
  /** Settings for this line, e.g. the configurator answers of a custom cake. */
  options: { label: string; value: string }[];
  quantity: number;
  unitPriceCents: number | null;
  lineTotalCents: number | null;
  promoEligible: boolean;
};

export type OrderPricingView = {
  /** Before the discount; null when nothing has a price yet. */
  subtotalCents: number | null;
  discountCents: number;
  feesCents: number;
  /** After the discount; null when nothing has a price yet. */
  totalCents: number | null;
  hasUnpricedItems: boolean;
  /** True for the orders before the cart, whose price was an estimate. */
  isEstimate: boolean;
  promo: {
    code: string;
    percent: number;
    label: string;
    eligibleCents: number;
  } | null;
  /**
   * Econt delivery, apart from the goods: it is paid to the courier, so it is
   * never part of totalCents. Null for pickup and for older orders.
   */
  delivery: OrderDelivery | null;
};

type OrderLike = {
  snapshot: unknown;
  quantity: number;
  estimatedPriceCents: number | null;
  priceIsEstimate: boolean;
  subtotalCents?: number | null;
  discountCents?: number | null;
  totalCents?: number | null;
  promoCode?: string | null;
  promoPercent?: number | null;
  promoEligibleCents?: number | null;
  hasUnpricedItems?: boolean | null;
};

type ItemRow = {
  position: number;
  productName: string;
  categoryName: string;
  portions: string | null;
  options: { label: string; value: string }[] | unknown;
  quantity: number;
  unitPriceCents: number | null;
  lineTotalCents: number | null;
  promoEligible: boolean;
};

function asOptions(value: unknown): { label: string; value: string }[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (option): option is { label: string; value: string } =>
      typeof option?.label === "string" && typeof option?.value === "string",
  );
}

export function orderItemsView(
  order: OrderLike,
  rows: readonly ItemRow[] = [],
): OrderItemView[] {
  if (rows.length > 0) {
    return [...rows]
      .sort((a, b) => a.position - b.position)
      .map((row) => ({
        name: row.productName,
        categoryName: row.categoryName,
        portions: row.portions,
        options: asOptions(row.options),
        quantity: row.quantity,
        unitPriceCents: row.unitPriceCents,
        lineTotalCents: row.lineTotalCents,
        promoEligible: row.promoEligible,
      }));
  }

  const snapshot = readSnapshot(order.snapshot);
  return snapshotItemsView(snapshot, order);
}

/** Items straight from a snapshot — used for e-mails and legacy orders. */
export function snapshotItemsView(
  snapshot: OrderSnapshot | null,
  order?: Pick<OrderLike, "quantity" | "estimatedPriceCents">,
): OrderItemView[] {
  if (!snapshot) return [];

  if (snapshot.items?.length) {
    return snapshot.items.map((item) => ({
      name: item.name,
      categoryName: item.categoryName,
      portions: item.portions,
      options: asOptions(item.options),
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      lineTotalCents: item.lineTotalCents,
      promoEligible: item.promoEligible,
    }));
  }

  const quantity = order?.quantity ?? snapshot.quantity ?? 1;
  const estimate = order?.estimatedPriceCents ?? snapshot.estimatedPriceCents;

  if (snapshot.kind === "CATALOG") {
    const unit = snapshot.product?.basePriceCents ?? null;
    return [
      {
        name: snapshot.product?.name ?? snapshotTitle(snapshot),
        categoryName: snapshot.product?.categoryName ?? "",
        portions: snapshot.product?.portions ?? null,
        options: [],
        quantity,
        unitPriceCents: unit,
        lineTotalCents: estimate ?? (unit === null ? null : unit * quantity),
        promoEligible: false,
      },
    ];
  }

  return [
    {
      name: snapshot.dessert?.name ?? snapshotTitle(snapshot),
      categoryName: "Персонален десерт",
      portions: null,
      options: snapshot.lines.map((line) => ({
        label: line.group,
        value: line.value,
      })),
      quantity,
      unitPriceCents: null,
      lineTotalCents: estimate ?? null,
      promoEligible: false,
    },
  ];
}

export function orderPricingView(order: OrderLike): OrderPricingView {
  if (order.totalCents !== null && order.totalCents !== undefined) {
    const promo =
      order.promoCode && order.promoPercent
        ? {
            code: order.promoCode,
            percent: order.promoPercent,
            label: readSnapshot(order.snapshot)?.pricing?.promo?.label ?? "",
            eligibleCents: order.promoEligibleCents ?? 0,
          }
        : null;
    return {
      subtotalCents: order.subtotalCents ?? order.totalCents,
      discountCents: order.discountCents ?? 0,
      feesCents: readSnapshot(order.snapshot)?.pricing?.feesCents ?? 0,
      totalCents: order.totalCents,
      hasUnpricedItems: Boolean(order.hasUnpricedItems),
      isEstimate: false,
      promo,
      delivery: readSnapshot(order.snapshot)?.pricing?.delivery ?? null,
    };
  }

  // Orders from before the cart: one estimated figure, no discount.
  return {
    subtotalCents: order.estimatedPriceCents,
    discountCents: 0,
    feesCents: 0,
    totalCents: order.estimatedPriceCents,
    hasUnpricedItems: order.estimatedPriceCents === null,
    isEstimate: order.priceIsEstimate,
    promo: null,
    delivery: null,
  };
}

/** Same as orderPricingView, for an order that exists only as a snapshot. */
export function snapshotPricingView(snapshot: OrderSnapshot | null): OrderPricingView {
  const pricing = snapshot?.pricing;
  if (pricing) {
    return {
      subtotalCents: pricing.subtotalCents,
      discountCents: pricing.discountCents,
      feesCents: pricing.feesCents,
      totalCents: pricing.totalCents,
      hasUnpricedItems: pricing.hasUnpricedItems,
      isEstimate: false,
      promo: pricing.promo,
      delivery: pricing.delivery ?? null,
    };
  }
  const estimate = snapshot?.estimatedPriceCents ?? null;
  return {
    subtotalCents: estimate,
    discountCents: 0,
    feesCents: 0,
    totalCents: estimate,
    hasUnpricedItems: estimate === null,
    isEstimate: snapshot?.priceIsEstimate ?? true,
    promo: null,
    delivery: null,
  };
}

/** „Отстъпка с ELI10 (10% за коледни продукти)“ */
export function discountLabel(promo: NonNullable<OrderPricingView["promo"]>): string {
  return `Отстъпка с ${promo.code} (${promo.label || `${promo.percent}%`})`;
}

/** How delivery reads next to the sums: who pays it and how much. */
export function deliveryLabel(delivery: OrderDelivery): string {
  return delivery.paidBy === "receiver"
    ? "Доставка с Еконт (плаща се на куриера)"
    : "Доставка с Еконт (за наша сметка)";
}

/** Goods plus delivery, only when both are known and the customer pays both. */
export function totalWithDelivery(pricing: OrderPricingView): number | null {
  const { delivery, totalCents } = pricing;
  if (!delivery || delivery.paidBy !== "receiver") return null;
  if (delivery.priceCents === null || totalCents === null) return null;
  return totalCents + delivery.priceCents;
}

/** The heading for the final figure, worded for what it is. */
export function totalLabel(pricing: OrderPricingView): string {
  if (pricing.isEstimate) return "Ориентировъчна цена";
  // With delivery next to it, „крайна сума“ would be ambiguous.
  if (pricing.delivery) {
    return pricing.hasUnpricedItems
      ? "Сума за продуктите (без тези по уточнение)"
      : "Сума за продуктите";
  }
  return pricing.hasUnpricedItems ? "Крайна сума (без продуктите по уточнение)" : "Крайна сума";
}
