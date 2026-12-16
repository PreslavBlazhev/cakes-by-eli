"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Tag, X } from "lucide-react";

import type { ClientShippingResult } from "@/features/shipping/types";
import { cn } from "@/lib/cn";
import { formatPrice } from "@/lib/format";
import { normalizePromoCode } from "./pricing";
import { setPromoCode } from "./store";
import type { CartQuote } from "./types";

/**
 * Sums as the server computed them: subtotal before the discount, the
 * discount, fees, and the final amount at the bottom.
 */
export function CartTotals({
  quote,
  loading,
  deliveryNote,
  delivery,
  deliveryLoading = false,
  disclaimer,
}: {
  quote: CartQuote;
  loading?: boolean;
  /** A line about delivery, e.g. who pays the courier. */
  deliveryNote?: string | null;
  /**
   * Econt's price for this cart; undefined when the order is not delivered.
   * Only a successful one enters the total.
   */
  delivery?: ClientShippingResult | null;
  deliveryLoading?: boolean;
  disclaimer?: string;
}) {
  const { totals, promo } = quote;
  const applied = promo?.status === "applied";
  const anyPriced = quote.lines.some((line) => line.unitPriceCents !== null);
  const known = !deliveryLoading && delivery?.ok ? delivery : null;
  const deliveryCents = known?.paidBy === "receiver" ? known.priceCents : 0;

  return (
    <div aria-live="polite" aria-busy={loading || undefined}>
      <dl className="space-y-2.5 text-[0.92rem]">
        <div className="flex items-baseline justify-between gap-4">
          <dt className="text-ink-soft">
            Междинна сума
            <span className="text-ink-faint">
              {" "}
              ({totals.itemCount} {totals.itemCount === 1 ? "артикул" : "артикула"})
            </span>
          </dt>
          <dd className="numeral font-semibold">
            {anyPriced ? formatPrice(totals.subtotalCents) : "—"}
          </dd>
        </div>

        {applied && totals.discountCents > 0 ? (
          <div className="flex items-baseline justify-between gap-4 text-positive">
            <dt>
              Отстъпка с {promo.code} ({promo.label || `${promo.percent}%`})
            </dt>
            <dd className="numeral font-semibold">
              −{formatPrice(totals.discountCents)}
            </dd>
          </div>
        ) : null}

        {known ? (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-ink-soft">Доставка с Еконт</dt>
            <dd className="numeral font-semibold">
              {known.paidBy === "sender" ? "За наша сметка" : formatPrice(known.priceCents)}
            </dd>
          </div>
        ) : deliveryLoading || deliveryNote ? (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-ink-soft">Доставка</dt>
            <dd className="text-right text-[0.84rem] text-ink-soft">
              {deliveryLoading ? "Изчисляване…" : deliveryNote}
            </dd>
          </div>
        ) : null}

        {totals.feesCents > 0 ? (
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-ink-soft">Такси</dt>
            <dd className="numeral font-semibold">{formatPrice(totals.feesCents)}</dd>
          </div>
        ) : null}
      </dl>

      <div className="mt-5 flex flex-wrap items-baseline justify-between gap-3 border-y border-line-strong bg-cream px-4 py-4">
        <span className="text-[0.86rem] font-bold">
          {delivery === undefined || known ? "Крайна сума" : "Сума без доставка"}
        </span>
        <span className="numeral flex items-center gap-2 font-[family-name:var(--font-display)] text-[1.6rem]">
          {loading || deliveryLoading ? (
            <Loader2 size={16} aria-hidden="true" className="animate-spin text-ink-faint" />
          ) : null}
          {anyPriced
            ? formatPrice(totals.totalCents + deliveryCents)
            : "Цена след уточнение"}
        </span>
      </div>

      {totals.hasUnpricedItems && anyPriced ? (
        <p className="mt-3 text-[0.8rem] leading-relaxed text-ink-soft">
          Продуктите с „цена след уточнение“ не са включени в сумата — ще Ви се
          обадим с цената им.
        </p>
      ) : null}

      {disclaimer ? (
        <p className="mt-4 text-[0.82rem] leading-relaxed text-ink-soft">
          {disclaimer}
        </p>
      ) : null}
    </div>
  );
}

/** Code field with „Приложи“, and the applied code with „Премахни“. */
export function PromoCodeField({
  storedCode,
  quote,
  loading,
}: {
  storedCode: string;
  quote: CartQuote | null;
  loading?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [touched, setTouched] = useState(false);
  const promo = quote?.promo ?? null;
  const code = normalizePromoCode(storedCode);

  if (code) {
    const applied = promo?.status === "applied" && promo.code === code;
    const pending = loading || !promo || promo.code !== code;
    return (
      <div>
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 border px-4 py-3",
            pending
              ? "border-line bg-paper"
              : applied
                ? "border-positive/30 bg-positive-soft"
                : "border-danger/30 bg-danger-soft",
          )}
        >
          <span
            className={cn(
              "flex items-center gap-2 text-[0.88rem] font-semibold",
              pending ? "text-ink-soft" : applied ? "text-positive" : "text-danger",
            )}
          >
            {pending ? (
              <Loader2 size={15} aria-hidden="true" className="animate-spin" />
            ) : applied ? (
              <CheckCircle2 size={15} aria-hidden="true" />
            ) : (
              <Tag size={15} aria-hidden="true" />
            )}
            {pending
              ? `Проверяваме ${code}…`
              : applied
                ? `Промокод ${code} е приложен`
                : `Промокод ${code}`}
          </span>
          <button
            type="button"
            onClick={() => {
              setPromoCode("");
              setDraft("");
              setTouched(false);
            }}
            className="inline-flex items-center gap-1.5 text-[0.78rem] font-bold uppercase tracking-[0.1em] text-ink-soft underline-offset-4 hover:text-ink hover:underline"
          >
            <X size={13} aria-hidden="true" />
            Премахни
          </button>
        </div>
        {!pending && !applied && promo ? (
          <p role="alert" className="mt-2 text-[0.82rem] font-semibold text-danger">
            {promo.message}
          </p>
        ) : null}
      </div>
    );
  }

  // Not a <form>: this field also sits inside the checkout form.
  const apply = () => {
    setTouched(true);
    if (!normalizePromoCode(draft)) return;
    setPromoCode(normalizePromoCode(draft));
  };

  return (
    <div className="flex flex-wrap items-start gap-2">
      <label htmlFor="promo-code" className="sr-only">
        Промокод
      </label>
      <input
        id="promo-code"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            apply();
          }
        }}
        placeholder="Промокод"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={40}
        className="min-h-12 min-w-0 flex-1 rounded-[3px] border border-line-strong bg-paper px-4 text-[0.92rem] uppercase tracking-[0.06em] placeholder:normal-case placeholder:tracking-normal focus:border-ink focus:outline-none"
      />
      <button
        type="button"
        onClick={apply}
        className="min-h-12 rounded-[3px] border border-ink px-5 text-[0.84rem] font-semibold transition-colors hover:bg-ink hover:text-paper"
      >
        Приложи
      </button>
      {touched && !normalizePromoCode(draft) ? (
        <p className="w-full text-[0.8rem] font-semibold text-danger">
          Въведете промокод.
        </p>
      ) : null}
    </div>
  );
}
