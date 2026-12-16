"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, Minus, Plus, ShoppingBag } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/cn";
import { MAX_LINE_QUANTITY } from "./pricing";
import { addToCart, useCart } from "./store";
import type { AddToCartItem } from "./store";

export type CartProductSummary = {
  id: string;
  name: string;
  slug: string;
  categorySlug: string;
  imagePath: string | null;
  portions: string | null;
  basePriceCents: number | null;
};

function toItem(product: CartProductSummary): AddToCartItem {
  return {
    productId: product.id,
    name: product.name,
    slug: product.slug,
    categorySlug: product.categorySlug,
    imagePath: product.imagePath,
    portions: product.portions,
    seenUnitPriceCents: product.basePriceCents,
  };
}

/**
 * „Добави в количката“. `variant="full"` is the product page: a quantity
 * stepper, the button and a link to the cart once something is in it.
 * `variant="link"` is the compact text action on catalogue tiles.
 */
export function AddToCartButton({
  product,
  variant = "full",
  className,
  quantity: controlled,
  onQuantityChange,
}: {
  product: CartProductSummary;
  variant?: "full" | "link" | "compact";
  className?: string;
  /** Lets the page follow the quantity, e.g. to price its delivery. */
  quantity?: number;
  onQuantityChange?: (quantity: number) => void;
}) {
  const toast = useToast();
  const cart = useCart();
  const [ownQuantity, setOwnQuantity] = useState(1);
  const quantity = controlled ?? ownQuantity;
  const setQuantity = onQuantityChange ?? setOwnQuantity;
  const [justAdded, setJustAdded] = useState(false);
  const inCart =
    cart.lines.find((line) => line.productId === product.id)?.quantity ?? 0;

  function add(amount: number) {
    addToCart(toItem(product), amount);
    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 1800);
    toast.success(
      amount > 1
        ? `${amount} × „${product.name}“ са добавени в количката.`
        : `„${product.name}“ е добавен в количката.`,
    );
  }

  if (variant === "link") {
    return (
      <button
        type="button"
        onClick={() => add(1)}
        className={cn(
          "link-underline inline-flex items-center gap-1.5 font-bold uppercase text-rose-dark",
          className,
        )}
      >
        {justAdded ? (
          <Check size={13} aria-hidden="true" />
        ) : (
          <ShoppingBag size={13} aria-hidden="true" />
        )}
        {justAdded ? "Добавено" : "Добави в количката"}
      </button>
    );
  }

  if (variant === "compact") {
    return (
      <Button
        type="button"
        variant="rose"
        size="sm"
        onClick={() => add(1)}
        className={className}
      >
        {justAdded ? (
          <Check size={15} aria-hidden="true" />
        ) : (
          <Plus size={15} aria-hidden="true" />
        )}
        {justAdded ? "Добавено" : "Добави в количката"}
      </Button>
    );
  }

  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)}>
      <QuantityStepper
        value={quantity}
        onChange={setQuantity}
        label={`Количество за ${product.name}`}
      />
      <Button type="button" variant="rose" size="lg" onClick={() => add(quantity)}>
        {justAdded ? (
          <Check size={17} aria-hidden="true" />
        ) : (
          <ShoppingBag size={17} aria-hidden="true" />
        )}
        {justAdded ? "Добавено в количката" : "Добави в количката"}
      </Button>
      {inCart > 0 ? (
        <Link
          href="/cart"
          className="link-underline text-[0.8rem] font-semibold uppercase tracking-[0.14em] text-ink-soft hover:text-rose-dark"
        >
          В количката: {inCart} · Преглед
        </Link>
      ) : null}
    </div>
  );
}

/** − 2 + with a typed field in between; never below 1 or above the cap. */
export function QuantityStepper({
  value,
  onChange,
  label,
  size = "lg",
}: {
  value: number;
  onChange: (value: number) => void;
  label: string;
  size?: "sm" | "lg";
}) {
  const height = size === "lg" ? "h-14" : "h-10";
  const clamp = (next: number) =>
    Math.min(MAX_LINE_QUANTITY, Math.max(1, Math.floor(next) || 1));

  return (
    <div
      className={cn(
        "inline-flex items-stretch rounded-[3px] border border-line-strong bg-paper",
        height,
      )}
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        onClick={() => onChange(clamp(value - 1))}
        disabled={value <= 1}
        aria-label="Намали количеството"
        className="flex w-10 items-center justify-center text-ink-soft transition-colors hover:text-ink disabled:opacity-35"
      >
        <Minus size={15} aria-hidden="true" />
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_LINE_QUANTITY}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(clamp(Number(event.target.value)))}
        className="numeral w-12 border-x border-line bg-transparent text-center text-[0.95rem] font-semibold [appearance:textfield] focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <button
        type="button"
        onClick={() => onChange(clamp(value + 1))}
        disabled={value >= MAX_LINE_QUANTITY}
        aria-label="Увеличи количеството"
        className="flex w-10 items-center justify-center text-ink-soft transition-colors hover:text-ink disabled:opacity-35"
      >
        <Plus size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
