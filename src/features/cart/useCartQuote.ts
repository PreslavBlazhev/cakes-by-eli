"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { quoteCartAction } from "@/server/cart/actions";
import { acceptQuotedDetails, useCart } from "./store";
import type { CartQuote } from "./types";

export type PriceChange = {
  productId: string;
  name: string;
  from: number | null;
  to: number | null;
};

/**
 * Keeps a server quote in step with the cart: every change of a quantity,
 * line or promo code asks the server again, so the sums on screen are always
 * the server's — the browser never adds anything up on its own.
 */
export function useCartQuote() {
  const cart = useCart();
  const [quote, setQuote] = useState<CartQuote | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [priceChanges, setPriceChanges] = useState<PriceChange[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const requestId = useRef(0);

  // Only what affects the price triggers a new quote — names and pictures
  // written back from a quote must not start another round trip.
  const signature = useMemo(
    () =>
      JSON.stringify([
        cart.lines.map((line) => [line.productId, line.quantity]),
        cart.promoCode,
      ]),
    [cart.lines, cart.promoCode],
  );

  const cartRef = useRef(cart);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  const refresh = useCallback(async () => {
    const current = cartRef.current;
    const id = ++requestId.current;
    if (current.lines.length === 0) {
      setQuote(null);
      setLoading(false);
      setFailed(false);
      setHydrated(true);
      return null;
    }
    setLoading(true);
    try {
      const next = await quoteCartAction({
        lines: current.lines.map((line) => ({
          productId: line.productId,
          quantity: line.quantity,
        })),
        promoCode: current.promoCode,
      });
      if (id !== requestId.current) return null;
      if (!next) {
        setFailed(true);
        return null;
      }

      // A line whose price differs from what was on screen when it was added.
      const seen = new Map(
        current.lines.map((line) => [line.productId, line]),
      );
      const changes: PriceChange[] = [];
      for (const line of next.lines) {
        const before = seen.get(line.productId);
        if (before && before.name && before.seenUnitPriceCents !== line.unitPriceCents) {
          changes.push({
            productId: line.productId,
            name: line.name,
            from: before.seenUnitPriceCents,
            to: line.unitPriceCents,
          });
        }
      }
      if (changes.length > 0) {
        setPriceChanges((previous) => [
          ...previous.filter(
            (change) => !changes.some((c) => c.productId === change.productId),
          ),
          ...changes,
        ]);
      }
      acceptQuotedDetails(next.lines);

      setQuote(next);
      setFailed(false);
      return next;
    } catch {
      if (id === requestId.current) setFailed(true);
      return null;
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setHydrated(true);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [signature, refresh]);

  return {
    cart,
    quote,
    loading,
    failed,
    /** False until the first answer (or an empty cart) is known. */
    ready: hydrated,
    priceChanges,
    dismissPriceChanges: () => setPriceChanges([]),
    refresh,
    /** Replace the quote with one the submit action returned. */
    setQuote,
  };
}
