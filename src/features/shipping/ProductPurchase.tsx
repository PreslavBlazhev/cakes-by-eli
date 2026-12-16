"use client";

import { useState } from "react";
import type { ReactNode } from "react";

import { AddToCartButton } from "@/features/cart/AddToCartButton";
import type { CartProductSummary } from "@/features/cart/AddToCartButton";
import { ShippingEstimate } from "./ShippingEstimate";
import { useShippingChoice } from "./store";
import type { EcontMethod } from "./types";
import { useShippingQuote } from "./useShippingQuote";

/** Quantity and „Добави в количката“, with delivery priced for that quantity. */
export function ProductPurchase({
  product,
  methods,
  children,
}: {
  product: CartProductSummary;
  /** Empty when the product does not travel with Econt. */
  methods: EcontMethod[];
  children?: ReactNode;
}) {
  const [quantity, setQuantity] = useState(1);
  const { cityId } = useShippingChoice();
  const quote = useShippingQuote({
    items: [{ productId: product.id, quantity }],
    promoCode: "",
    methods,
    cityId,
  });

  return (
    <>
      <div className="mt-11 flex flex-wrap gap-3">
        <AddToCartButton product={product} quantity={quantity} onQuantityChange={setQuantity} />
        {children}
      </div>
      {methods.length > 0 ? (
        <section aria-labelledby="product-delivery" className="mt-10 border-t border-line pt-7">
          <h2 id="product-delivery" className="mb-4 text-[1rem] font-bold">
            Доставка с Еконт
          </h2>
          <ShippingEstimate
            methods={methods}
            results={quote.results}
            loading={quote.loading}
            error={quote.error}
            onRetry={quote.retry}
          />
        </section>
      ) : null}
    </>
  );
}
