"use client";

import { Loader2, RotateCcw } from "lucide-react";

import { CityPicker } from "@/features/order/DeliveryPicker";
import { cn } from "@/lib/cn";
import { formatPrice } from "@/lib/format";
import { setShippingChoice, useShippingChoice } from "./store";
import type { ClientShippingResult, EcontMethod } from "./types";
import type { ShippingResults } from "./useShippingQuote";

const METHOD_TITLES: Record<EcontMethod, string> = {
  ECONT_OFFICE: "До офис на Еконт",
  ECONT_ADDRESS: "До адрес",
  ECONT_APS: "До Еконтомат",
};

/** A price, or a dash when there is none — never a zero in its place. */
function priceText(result: ClientShippingResult): string {
  if (!result.ok) return "—";
  return result.paidBy === "sender" ? "За наша сметка" : (formatPrice(result.priceCents) ?? "—");
}

/**
 * Town and delivery method with Econt's price for each. Without `onSelect`
 * (product page) the methods are only listed.
 */
export function ShippingEstimate({
  methods,
  note,
  results,
  loading,
  error,
  onRetry,
  selected,
  onSelect,
}: {
  methods: EcontMethod[];
  note?: string;
  results: ShippingResults | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  selected?: EcontMethod | null;
  onSelect?: (method: EcontMethod) => void;
}) {
  const choice = useShippingChoice();
  const answers = methods.map((method) => results?.[method]);
  const parcels = Math.max(0, ...answers.map((a) => (a?.ok ? a.parcelCount : 0)));
  // The same explanation for every method is said once.
  const messages = [...new Set(answers.flatMap((a) => (a && !a.ok ? [a.message] : [])))];
  const unavailable = answers.some((a) => a && !a.ok && a.code === "API_UNAVAILABLE");

  return (
    <div className="space-y-4">
      <CityPicker
        id="estimate-city"
        value={choice}
        required={false}
        onSelect={(city) =>
          setShippingChoice({
            cityId: city.id || null,
            cityName: city.name,
            postCode: city.postCode,
          })
        }
      />

      {!choice.cityId ? (
        <p className="text-[0.86rem] leading-relaxed text-ink-soft">
          Изберете населено място, за да изчислите цената за доставка.
        </p>
      ) : null}

      <ul
        className="divide-y divide-line border-y border-line"
        aria-live="polite"
        aria-busy={loading || undefined}
      >
        {methods.map((method) => {
          const result = results?.[method];
          const price = (
            <span className="numeral flex min-w-20 justify-end text-right font-semibold">
              {loading ? (
                <Loader2 size={15} aria-label="Изчисляване" className="animate-spin text-ink-faint" />
              ) : result ? (
                priceText(result)
              ) : (
                "—"
              )}
            </span>
          );
          return (
            <li key={method}>
              {onSelect ? (
                <label
                  className={cn(
                    "flex min-h-12 cursor-pointer items-center gap-3 py-2 text-[0.92rem]",
                    selected === method && "font-semibold",
                  )}
                >
                  <input
                    type="radio"
                    name="cart-delivery"
                    checked={selected === method}
                    onChange={() => onSelect(method)}
                    className="size-4 flex-none accent-rose-dark"
                  />
                  <span className="flex-1">{METHOD_TITLES[method]}</span>
                  {price}
                </label>
              ) : (
                <div className="flex min-h-12 items-center justify-between gap-4 py-2 text-[0.92rem]">
                  <span>{METHOD_TITLES[method]}</span>
                  {price}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {error ? <p className="text-[0.84rem] font-semibold text-danger">{error}</p> : null}
      {messages.map((message) => (
        <p key={message} className="text-[0.84rem] leading-relaxed text-ink-soft">
          {message}
        </p>
      ))}
      {error || unavailable ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-10 items-center gap-2 text-[0.84rem] font-semibold underline underline-offset-4"
        >
          <RotateCcw size={14} aria-hidden="true" />
          Опитайте отново
        </button>
      ) : null}

      {parcels > 1 ? (
        <p className="text-[0.82rem] text-ink-soft">
          Продуктите пътуват в {parcels} отделни пратки. Цената е за всички.
        </p>
      ) : null}
      {answers.some((a) => a?.ok) ? (
        <p className="text-[0.8rem] leading-relaxed text-ink-soft">
          Цената е изчислена от Еконт за тези продукти
          {answers.some((a) => a?.ok && a.includesCod)
            ? " и включва таксата за наложен платеж"
            : ""}
          .
        </p>
      ) : null}
      {note ? <p className="text-[0.8rem] text-ink-soft">{note}</p> : null}
    </div>
  );
}
