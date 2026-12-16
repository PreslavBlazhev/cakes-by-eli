"use client";

import { useCallback, useEffect, useState } from "react";

import { SHIPPING_UNAVAILABLE_MESSAGE } from "./types";
import type { ClientShippingResult, EcontMethod } from "./types";

export type ShippingResults = Partial<Record<EcontMethod, ClientShippingResult>>;

export type ShippingRequest = {
  items: { productId: string; quantity: number }[];
  promoCode: string;
  methods: EcontMethod[];
  cityId: number | null;
  officeCode?: string;
};

type Answer = { key: string; results: ShippingResults | null; error: string | null };

/**
 * Asks the server for a delivery price whenever the products, quantities or
 * destination change. An answer is only shown for the question it belongs to,
 * so an old price never stands next to a new quantity.
 */
export function useShippingQuote(request: ShippingRequest) {
  const ready =
    Boolean(request.cityId) && request.items.length > 0 && request.methods.length > 0;
  const key = ready ? JSON.stringify(request) : "";
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const { cityId, officeCode, ...rest } = JSON.parse(key) as ShippingRequest;
      try {
        const response = await fetch("/api/shipping/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...rest, destination: { cityId, officeCode } }),
          signal: controller.signal,
        });
        const data = (await response.json()) as { results?: ShippingResults };
        const results = response.ok ? (data.results ?? null) : null;
        setAnswer({ key, results, error: results ? null : SHIPPING_UNAVAILABLE_MESSAGE });
      } catch {
        if (controller.signal.aborted) return;
        setAnswer({ key, results: null, error: SHIPPING_UNAVAILABLE_MESSAGE });
      }
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [key, attempt]);

  const retry = useCallback(() => {
    setAnswer(null);
    setAttempt((value) => value + 1);
  }, []);

  const current = answer && answer.key === key ? answer : null;
  return {
    /** Identifies the question, for matching a price to it. */
    key,
    loading: ready && !current,
    results: current?.results ?? null,
    error: current?.error ?? null,
    retry,
  };
}
