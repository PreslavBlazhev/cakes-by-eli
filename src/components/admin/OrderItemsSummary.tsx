import { CheckCircle2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { formatPrice, formatPriceOrPending } from "@/lib/format";
import {
  deliveryLabel,
  discountLabel,
  totalLabel,
  totalWithDelivery,
} from "@/features/orders/view";
import type { OrderItemView, OrderPricingView } from "@/features/orders/view";

/**
 * Every ordered line with its settings, quantity and prices, then the sums
 * exactly as they were stored on the order. Used by the admin order page and
 * the printed sheet, so both always show the same figures.
 */
export function OrderItemsSummary({
  items,
  pricing,
  tone = "admin",
}: {
  items: OrderItemView[];
  pricing: OrderPricingView;
  tone?: "admin" | "print";
}) {
  const print = tone === "print";
  const withDelivery = totalWithDelivery(pricing);

  return (
    <div>
      <ul className={cn("divide-y", print ? "divide-[#ddd]" : "divide-line")}>
        {items.map((item, index) => {
          const details = [
            item.categoryName,
            item.portions,
            ...item.options.map((option) => `${option.label}: ${option.value}`),
          ].filter(Boolean);
          return (
            <li
              key={`${item.name}-${index}`}
              className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3 first:pt-0"
            >
              <div className="min-w-0 flex-1">
                <p className={cn("font-bold", print ? "text-[1.1rem]" : "text-[0.95rem]")}>
                  {item.name}
                  {item.promoEligible ? (
                    <span
                      className={cn(
                        "ml-2 align-middle text-[0.68rem] font-extrabold uppercase tracking-[0.08em]",
                        print ? "text-[#555]" : "text-positive",
                      )}
                    >
                      с отстъпка
                    </span>
                  ) : null}
                </p>
                {details.length > 0 ? (
                  <p
                    className={cn(
                      "mt-0.5 text-[0.82rem]",
                      print ? "text-[#444]" : "text-ink-soft",
                    )}
                  >
                    {details.join(" · ")}
                  </p>
                ) : null}
              </div>
              <div className="text-right text-[0.88rem]">
                <p className="font-semibold">
                  {item.quantity} ×{" "}
                  {item.unitPriceCents === null
                    ? "цена след уточнение"
                    : formatPrice(item.unitPriceCents)}
                </p>
                {item.lineTotalCents !== null ? (
                  <p className="numeral font-bold">{formatPrice(item.lineTotalCents)}</p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      <dl
        className={cn(
          "mt-3 space-y-1.5 border-t pt-3 text-[0.9rem]",
          print ? "border-[#111]" : "border-line-strong",
        )}
      >
        {pricing.subtotalCents !== null && !pricing.isEstimate ? (
          <div className="flex justify-between gap-4">
            <dt className={print ? "text-[#555]" : "text-ink-soft"}>Междинна сума</dt>
            <dd className="numeral font-semibold">{formatPrice(pricing.subtotalCents)}</dd>
          </div>
        ) : null}

        {pricing.promo ? (
          <>
            <div className="flex justify-between gap-4">
              <dt className={print ? "text-[#555]" : "text-ink-soft"}>
                {discountLabel(pricing.promo)}
              </dt>
              <dd className={cn("numeral font-semibold", !print && "text-positive")}>
                −{formatPrice(pricing.discountCents)}
              </dd>
            </div>
            <p
              className={cn(
                "flex items-center gap-1.5 text-[0.84rem] font-bold",
                print ? "" : "text-positive",
              )}
            >
              <CheckCircle2 size={14} aria-hidden="true" />
              Промокод: {pricing.promo.code} — успешно приложен
            </p>
          </>
        ) : null}

        {pricing.feesCents > 0 ? (
          <div className="flex justify-between gap-4">
            <dt className={print ? "text-[#555]" : "text-ink-soft"}>Доставка и такси</dt>
            <dd className="numeral font-semibold">{formatPrice(pricing.feesCents)}</dd>
          </div>
        ) : null}

        <div
          className={cn(
            "flex items-baseline justify-between gap-4 border-t pt-2",
            print ? "border-[#999]" : "border-line",
          )}
        >
          <dt className="font-bold">{totalLabel(pricing)}</dt>
          <dd className="numeral text-[1.15rem] font-bold">
            {formatPriceOrPending(pricing.totalCents)}
          </dd>
        </div>

        {pricing.delivery ? (
          <div className="flex justify-between gap-4">
            <dt className={print ? "text-[#555]" : "text-ink-soft"}>
              {deliveryLabel(pricing.delivery)}
            </dt>
            <dd className="numeral font-semibold">
              {formatPrice(pricing.delivery.priceCents) ?? "ще се потвърди"}
            </dd>
          </div>
        ) : null}
        {withDelivery !== null ? (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="font-bold">Общо с доставката</dt>
            <dd className="numeral font-bold">{formatPrice(withDelivery)}</dd>
          </div>
        ) : null}

        {pricing.hasUnpricedItems && pricing.totalCents !== null ? (
          <p className={cn("text-[0.8rem]", print ? "text-[#555]" : "text-ink-faint")}>
            Продуктите с „цена след уточнение“ не са включени в сумата.
          </p>
        ) : null}
      </dl>
    </div>
  );
}
