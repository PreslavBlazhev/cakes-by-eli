"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { AlertTriangle, ArrowRight, Loader2, ShoppingBag, Trash2 } from "lucide-react";

import { ButtonLink } from "@/components/ui/Button";
import { Container, ErrorNotice, Label } from "@/components/ui/primitives";
import { ShippingEstimate } from "@/features/shipping/ShippingEstimate";
import { setShippingChoice, useShippingChoice } from "@/features/shipping/store";
import { isEcontMethod } from "@/features/shipping/types";
import { useShippingQuote } from "@/features/shipping/useShippingQuote";
import { formatPrice } from "@/lib/format";
import { QuantityStepper } from "./AddToCartButton";
import { CartTotals, PromoCodeField } from "./CartSummary";
import { fulfillmentBlockerMessage } from "./pricing";
import {
  addToCart,
  removeLine,
  removeLines,
  setLineQuantity,
} from "./store";
import type { StoredCartLine } from "./store";
import type { QuoteLine } from "./types";
import { useCartQuote } from "./useCartQuote";
import type { PriceChange } from "./useCartQuote";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function CartView({
  disclaimer,
  econtEnabled,
}: {
  disclaimer: string;
  econtEnabled: boolean;
}) {
  const { cart, quote, loading, failed, ready, priceChanges, dismissPriceChanges } =
    useCartQuote();
  useAddFromQuery();

  const choice = useShippingChoice();
  const econtMethods = econtEnabled
    ? (quote?.fulfillment.methods.filter(isEcontMethod) ?? [])
    : [];
  const shipping = useShippingQuote({
    items: cart.lines.map(({ productId, quantity }) => ({ productId, quantity })),
    promoCode: cart.promoCode,
    methods: econtMethods,
    cityId: choice.cityId,
  });
  const selectedMethod =
    choice.method && econtMethods.includes(choice.method)
      ? choice.method
      : (econtMethods[0] ?? null);

  if (!ready && cart.lines.length === 0) {
    return (
      <Container>
        <p className="flex items-center gap-2 py-16 text-ink-soft">
          <Loader2 size={16} aria-hidden="true" className="animate-spin" />
          Зареждане на количката…
        </p>
      </Container>
    );
  }

  if (cart.lines.length === 0) return <EmptyCart />;

  const quoted = new Map(quote?.lines.map((line) => [line.productId, line]) ?? []);
  const unavailable = new Set(quote?.unavailable.map((item) => item.productId) ?? []);
  const blocked = unavailable.size > 0;
  const promoBlocks =
    Boolean(cart.promoCode) && quote?.promo && quote.promo.status !== "applied";

  return (
    <Container>
      <div className="grid gap-10 lg:grid-cols-[1.35fr_1fr] lg:gap-14">
        {/* ------------------------------------------------------ Lines */}
        <section aria-labelledby="cart-lines">
          <h2 id="cart-lines" className="sr-only">
            Продукти в количката
          </h2>

          {priceChanges.length > 0 ? (
            <PriceChangeNotice changes={priceChanges} onDismiss={dismissPriceChanges} />
          ) : null}

          {blocked ? (
            <ErrorNotice className="mb-6" title="Някои продукти вече не се предлагат">
              <p>
                Премахнете ги, за да продължите с поръчката.{" "}
                <button
                  type="button"
                  className="font-bold underline underline-offset-4"
                  onClick={() => removeLines([...unavailable])}
                >
                  Премахни неналичните
                </button>
              </p>
            </ErrorNotice>
          ) : null}

          {failed ? (
            <ErrorNotice className="mb-6">
              <p>
                Не успяхме да проверим актуалните цени. Проверете връзката и
                презаредете страницата.
              </p>
            </ErrorNotice>
          ) : null}

          <ul className="divide-y divide-line border-y border-line">
            {cart.lines.map((line) => (
              <CartLineRow
                key={line.productId}
                line={line}
                quoted={quoted.get(line.productId) ?? null}
                unavailable={unavailable.has(line.productId)}
                pending={!quote}
              />
            ))}
          </ul>

          <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[0.78rem] font-semibold uppercase tracking-[0.14em]">
            <Link href="/menu" className="link-underline text-ink-soft hover:text-ink">
              ← Продължи с пазаруването
            </Link>
          </div>
        </section>

        {/* ---------------------------------------------------- Summary */}
        <aside className="lg:sticky lg:top-[112px] lg:self-start">
          <div className="panel overflow-hidden">
            <div className="border-b border-line bg-blush-soft px-5 py-5 sm:px-7">
              <Label>Обобщение</Label>
              <h2 className="display-3 mt-1.5">Вашата поръчка</h2>
            </div>
            <div className="space-y-6 px-5 py-6 sm:px-7">
              <PromoCodeField storedCode={cart.promoCode} quote={quote} loading={loading} />

              {econtMethods.length > 0 ? (
                <section aria-labelledby="cart-delivery">
                  <h3 id="cart-delivery" className="mb-3 text-[0.95rem] font-bold">
                    Доставка с Еконт
                  </h3>
                  <ShippingEstimate
                    methods={econtMethods}
                    results={shipping.results}
                    loading={shipping.loading}
                    error={shipping.error}
                    onRetry={shipping.retry}
                    selected={selectedMethod}
                    onSelect={(method) => setShippingChoice({ method })}
                    note={
                      quote?.fulfillment.methods.includes("PICKUP")
                        ? "Вземането на място е без такса и се избира на следващата стъпка."
                        : undefined
                    }
                  />
                </section>
              ) : econtEnabled && quote?.fulfillment.blockers.ECONT_OFFICE?.length ? (
                <p className="text-[0.84rem] leading-relaxed text-ink-soft">
                  {fulfillmentBlockerMessage(
                    "ECONT_OFFICE",
                    quote.fulfillment.blockers.ECONT_OFFICE,
                  )}
                </p>
              ) : null}

              {quote ? (
                <CartTotals
                  quote={quote}
                  loading={loading}
                  delivery={
                    selectedMethod && choice.cityId
                      ? (shipping.results?.[selectedMethod] ?? null)
                      : selectedMethod
                        ? null
                        : undefined
                  }
                  deliveryLoading={shipping.loading}
                  deliveryNote={selectedMethod ? "Няма изчислена цена" : null}
                  disclaimer={disclaimer}
                />
              ) : (
                <p className="flex items-center gap-2 text-[0.9rem] text-ink-soft">
                  <Loader2 size={15} aria-hidden="true" className="animate-spin" />
                  Изчисляваме сумата…
                </p>
              )}

              {promoBlocks ? (
                <p className="text-[0.82rem] text-ink-soft">
                  {quote?.promo?.status === "no_eligible"
                    ? "Премахнете промокода или добавете подходящи продукти, за да продължите."
                    : "Премахнете промокода, за да продължите."}
                </p>
              ) : null}

              <ButtonLink
                href="/checkout"
                variant="rose"
                size="lg"
                fullWidth
                aria-disabled={blocked || !quote || promoBlocks || undefined}
                className={
                  blocked || !quote || promoBlocks
                    ? "pointer-events-none opacity-50"
                    : undefined
                }
              >
                Към завършване на поръчката
                <ArrowRight size={17} aria-hidden="true" />
              </ButtonLink>
            </div>
          </div>
        </aside>
      </div>
    </Container>
  );
}

function CartLineRow({
  line,
  quoted,
  unavailable,
  pending,
}: {
  line: StoredCartLine;
  quoted: QuoteLine | null;
  unavailable: boolean;
  pending: boolean;
}) {
  const name = quoted?.name || line.name || "Продукт";
  const image = quoted?.imagePath ?? line.imagePath;
  const slug = quoted?.slug || line.slug;
  const categorySlug = quoted?.categorySlug || line.categorySlug;
  const href = slug && categorySlug ? `/menu/${categorySlug}/${slug}` : null;
  const unit = quoted ? quoted.unitPriceCents : line.seenUnitPriceCents;
  const portions = quoted?.portions ?? line.portions;

  return (
    <li className="flex gap-4 py-5 sm:gap-5">
      <div className="relative size-20 flex-none overflow-hidden rounded-[3px] border border-line bg-blush-soft sm:size-24">
        {image ? (
          <Image src={image} alt="" fill sizes="96px" className="object-cover" />
        ) : (
          <span className="flex size-full items-center justify-center text-ink-faint">
            <ShoppingBag size={20} aria-hidden="true" />
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <h3 className="display-4 text-[1.15rem]">
              {href ? (
                <Link href={href} className="link-underline hover:text-rose-dark">
                  {name}
                </Link>
              ) : (
                name
              )}
            </h3>
            <p className="mt-1 text-[0.82rem] text-ink-soft">
              {[quoted?.categoryName, portions].filter(Boolean).join(" · ")}
            </p>
            {quoted?.options.map((option) => (
              <p key={option.label} className="text-[0.82rem] text-ink-soft">
                {option.label}: {option.value}
              </p>
            ))}
            {unavailable ? (
              <p className="mt-1.5 flex items-center gap-1.5 text-[0.82rem] font-semibold text-danger">
                <AlertTriangle size={13} aria-hidden="true" />
                Вече не се предлага за поръчка
              </p>
            ) : null}
            {quoted?.promoEligible ? (
              <p className="mt-1.5 text-[0.78rem] font-semibold text-positive">
                Отстъпката от промокода важи за този продукт
              </p>
            ) : null}
          </div>

          <p className="numeral text-right text-[1rem] font-bold">
            {unavailable
              ? "—"
              : quoted
                ? quoted.lineTotalCents === null
                  ? "Цена след уточнение"
                  : formatPrice(quoted.lineTotalCents)
                : pending
                  ? "…"
                  : null}
          </p>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <QuantityStepper
              size="sm"
              value={line.quantity}
              onChange={(value) => setLineQuantity(line.productId, value)}
              label={`Количество за ${name}`}
            />
            <span className="text-[0.8rem] text-ink-faint">
              {unit === null || unit === undefined
                ? "единична цена след уточнение"
                : `${formatPrice(unit)} / бр.`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => removeLine(line.productId)}
            className="inline-flex min-h-10 items-center gap-1.5 text-[0.78rem] font-semibold uppercase tracking-[0.12em] text-ink-soft transition-colors hover:text-danger"
          >
            <Trash2 size={14} aria-hidden="true" />
            Премахни
          </button>
        </div>
      </div>
    </li>
  );
}

function PriceChangeNotice({
  changes,
  onDismiss,
}: {
  changes: PriceChange[];
  onDismiss: () => void;
}) {
  return (
    <div className="mb-6 border-l-2 border-warning bg-warning-soft px-4 py-3 text-[0.86rem] text-warning">
      <p className="font-bold">Цената на част от продуктите е променена:</p>
      <ul className="mt-1 list-disc pl-5">
        {changes.map((change) => (
          <li key={change.productId}>
            „{change.name}“: {formatPrice(change.from) ?? "след уточнение"} →{" "}
            {formatPrice(change.to) ?? "след уточнение"}
          </li>
        ))}
      </ul>
      <p className="mt-1">Сумите по-долу са с актуалните цени.</p>
      <button
        type="button"
        onClick={onDismiss}
        className="mt-1 font-bold underline underline-offset-4"
      >
        Разбрах
      </button>
    </div>
  );
}

function EmptyCart() {
  return (
    <Container>
      <div className="mx-auto max-w-[560px] border-y border-line py-14 text-center">
        <span className="mx-auto flex size-14 items-center justify-center rounded-full border border-line bg-paper text-ink-faint">
          <ShoppingBag size={24} aria-hidden="true" />
        </span>
        <h2 className="display-3 mt-5">Количката е празна</h2>
        <p className="lede mx-auto mt-3">
          Разгледайте менюто и добавете продуктите, които искате да поръчате.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <ButtonLink href="/menu" variant="rose">
            Към менюто
          </ButtonLink>
          <ButtonLink href="/order?mode=custom" variant="outline">
            Персонална поръчка
          </ButtonLink>
        </div>
      </div>
    </Container>
  );
}

/** `/cart?add=<id>` — old „Поръчай“ links land here and add the product. */
function useAddFromQuery() {
  const params = useSearchParams();
  const router = useRouter();
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    const id = params.get("add");
    if (!id) return;
    handled.current = true;
    if (UUID.test(id)) {
      addToCart(
        {
          productId: id,
          name: "",
          slug: "",
          categorySlug: "",
          imagePath: null,
          portions: null,
          seenUnitPriceCents: null,
        },
        1,
      );
    }
    router.replace("/cart");
  }, [params, router]);
}
