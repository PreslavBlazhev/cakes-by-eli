"use client";

import Link from "next/link";
import { ShoppingBag } from "lucide-react";

import { cn } from "@/lib/cn";
import { cartItemCount, useCart } from "./store";

/** The bag in the header, with the number of items in it. */
export function CartLink({
  className,
  onNavigate,
}: {
  className?: string;
  onNavigate?: () => void;
}) {
  const count = cartItemCount(useCart());
  const label =
    count === 0
      ? "Количка — празна"
      : `Количка — ${count} ${count === 1 ? "артикул" : "артикула"}`;

  return (
    <Link
      href="/cart"
      onClick={onNavigate}
      aria-label={label}
      title={label}
      className={cn(
        "relative flex size-11 items-center justify-center rounded-[3px] border border-line bg-paper text-ink transition-colors hover:border-line-strong hover:text-rose-dark",
        className,
      )}
    >
      <ShoppingBag size={18} aria-hidden="true" />
      {count > 0 ? (
        <span
          aria-hidden="true"
          className="numeral absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-dark px-1 text-[0.66rem] font-bold leading-none text-paper"
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
