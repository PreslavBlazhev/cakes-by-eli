"use client";

import Image from "next/image";
import Link from "next/link";
import { motion } from "motion/react";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Loader2, Phone, ShoppingBag } from "lucide-react";

import { OrderItemsSummary } from "@/components/admin/OrderItemsSummary";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/form";
import { Container, ErrorNotice, Label } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/Toast";
import { AttachmentPicker } from "@/features/order/AttachmentPicker";
import { DeliveryPicker, EMPTY_SHIPPING } from "@/features/order/DeliveryPicker";
import type { ShippingDetails } from "@/features/order/DeliveryPicker";
import { setShippingChoice, useShippingChoice } from "@/features/shipping/store";
import { isEcontMethod } from "@/features/shipping/types";
import type { ClientShippingResult } from "@/features/shipping/types";
import { useShippingQuote } from "@/features/shipping/useShippingQuote";
import { track } from "@/lib/analytics";
import { formatPrice } from "@/lib/format";
import type { FulfillmentMethod } from "@/lib/labels";
import { FULFILLMENT_LABELS, PREFERRED_CONTACT_LABELS } from "@/lib/labels";
import { submitCartOrder } from "@/server/cart/actions";
import type { SubmitCartState } from "@/server/cart/actions";
import { CartTotals, PromoCodeField } from "./CartSummary";
import { fulfillmentBlockerMessage } from "./pricing";
import { clearCart } from "./store";
import { useCartQuote } from "./useCartQuote";

export type CheckoutData = {
  blockedDates: { date: string; reason: string }[];
  minDate: string;
  disclaimer: string;
  phone: string;
  businessName: string;
  econtEnabled: boolean;
  /** What to tell the customer about the parcel, from „Настройки → Еконт“. */
  sms: boolean;
  review: boolean;
  /** Null until the owner has approved the wording. */
  returnNotice: string | null;
  maxFiles: number;
  maxFileMb: number;
};

const initialState: SubmitCartState = { status: "idle" };

function newKey(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function CheckoutFlow({ data }: { data: CheckoutData }) {
  const toast = useToast();
  const errorRef = useRef<HTMLDivElement>(null);
  const { cart, quote, loading, ready, failed, priceChanges, setQuote } =
    useCartQuote();

  const [fulfillmentDate, setFulfillmentDate] = useState("");
  const [occasion, setOccasion] = useState("");
  const [notes, setNotes] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [preferredContact, setPreferredContact] =
    useState<keyof typeof PREFERRED_CONTACT_LABELS>("PHONE");
  // Until something is chosen here, the choice from the cart applies.
  const choice = useShippingChoice();
  const [pickedMethod, setPickedMethod] = useState<FulfillmentMethod | null>(null);
  const requestedMethod: FulfillmentMethod = pickedMethod ?? choice.method ?? "PICKUP";
  const [editedShipping, setEditedShipping] = useState<ShippingDetails | null>(null);
  const shipping: ShippingDetails = editedShipping ?? {
    ...EMPTY_SHIPPING,
    cityId: choice.cityId,
    cityName: choice.cityName,
    postCode: choice.postCode,
  };
  const setMethod = (next: FulfillmentMethod) => {
    setPickedMethod(next);
    if (isEcontMethod(next)) setShippingChoice({ method: next });
  };
  const setShipping = (next: ShippingDetails) => {
    setEditedShipping(next);
    if (next.cityId !== shipping.cityId) {
      setShippingChoice({
        cityId: next.cityId || null,
        cityName: next.cityName,
        postCode: next.postCode,
      });
    }
  };
  const [files, setFiles] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [clientErrors, setClientErrors] = useState<Record<string, string>>({});
  // One key per checkout: a double click or a retry after a lost answer
  // reaches the server with the same key and gets the same order back.
  const [idempotencyKey] = useState(newKey);
  const submitting = useRef(false);

  const [state, formAction, pending] = useActionState(submitCartOrder, initialState);

  useEffect(() => {
    if (!pending) submitting.current = false;
  }, [pending]);

  // Clear the cart only once the server has confirmed the saved order.
  useEffect(() => {
    if (state.status !== "success") return;
    clearCart();
    window.scrollTo({ top: 0, behavior: "smooth" });
    track({ event: "generate_lead", lead_type: "order", order_mode: "cart" });
  }, [state]);

  useEffect(() => {
    if (state.status !== "error") return;
    toast.error(state.message);
    if (state.quote) setQuote(state.quote);
    errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [state, toast, setQuote]);

  const methods = useMemo<FulfillmentMethod[]>(
    () => quote?.fulfillment.methods ?? ["PICKUP", "ECONT_OFFICE", "ECONT_ADDRESS"],
    [quote],
  );
  const method: FulfillmentMethod = methods.includes(requestedMethod)
    ? requestedMethod
    : (methods[0] ?? "PICKUP");

  const econtMethod = data.econtEnabled && isEcontMethod(method) ? method : null;
  const shippingQuote = useShippingQuote({
    items: cart.lines.map(({ productId, quantity }) => ({ productId, quantity })),
    promoCode: cart.promoCode,
    methods: econtMethod ? [econtMethod] : [],
    cityId: quote ? shipping.cityId : null,
    officeCode:
      econtMethod === "ECONT_ADDRESS" ? undefined : shipping.officeCode || undefined,
  });
  // The submit may come back with a newer price. It holds for exactly the
  // delivery that was submitted and is dropped with the next change.
  const [submittedKey, setSubmittedKey] = useState("");
  const corrected =
    state.status === "error" && !pending && submittedKey === shippingQuote.key
      ? (state.shipping ?? null)
      : null;
  const delivery: ClientShippingResult | null = !econtMethod
    ? null
    : corrected
      ? corrected
      : shippingQuote.error
        ? { ok: false, code: "API_UNAVAILABLE", message: shippingQuote.error }
        : (shippingQuote.results?.[econtMethod] ?? null);
  // A price missing because of our own data does not stop the order.
  const deliveryPending =
    delivery?.ok === false &&
    (delivery.code === "INCOMPLETE_PRODUCT" || delivery.code === "NOT_CONFIGURED");
  const deliveryProblem =
    delivery?.ok === false && !deliveryPending ? delivery.message : null;

  const blockedReason = fulfillmentDate
    ? (data.blockedDates.find((b) => b.date === fulfillmentDate)?.reason ?? null)
    : null;

  const serverErrors = state.status === "error" ? state.fieldErrors : {};
  const errors: Record<string, string> = { ...serverErrors, ...clientErrors };

  /* ---------------------------------------------------------- Success */

  if (state.status === "success") {
    return (
      <SuccessScreen
        orderNumber={state.orderNumber}
        email={customerEmail}
        disclaimer={data.disclaimer}
        phone={data.phone}
        items={state.items}
        pricing={state.pricing}
      />
    );
  }

  /* ------------------------------------------------------- Empty cart */

  if (ready && cart.lines.length === 0) {
    return (
      <Container>
        <div className="mx-auto max-w-[560px] border-y border-line py-14 text-center">
          <ShoppingBag size={26} aria-hidden="true" className="mx-auto text-ink-faint" />
          <h2 className="display-3 mt-4">Количката е празна</h2>
          <p className="lede mx-auto mt-3">
            Добавете продукти от менюто, за да завършите поръчка.
          </p>
          <ButtonLink href="/menu" variant="rose" className="mt-7">
            Към менюто
          </ButtonLink>
        </div>
      </Container>
    );
  }

  if (!quote) {
    return (
      <Container>
        {failed ? (
          <ErrorNotice>
            <p>Не успяхме да заредим количката. Презаредете страницата.</p>
          </ErrorNotice>
        ) : (
          <p className="flex items-center gap-2 py-16 text-ink-soft">
            <Loader2 size={16} aria-hidden="true" className="animate-spin" />
            Зареждане на поръчката…
          </p>
        )}
      </Container>
    );
  }

  const noMethod = quote.fulfillment.methods.length === 0;
  const unavailable = quote.unavailable.length > 0;
  const promoProblem =
    Boolean(cart.promoCode) && quote.promo && quote.promo.status !== "applied"
      ? quote.promo.message
      : null;

  /* ------------------------------------------------------- Validation */

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (customerName.trim().length < 2) next.customerName = "Моля, въведете име.";
    if (customerPhone.trim().length < 6) next.customerPhone = "Моля, въведете телефон.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim()))
      next.customerEmail = "Моля, въведете валиден имейл.";
    if (!consent) next.consent = "Необходимо е съгласие за обработка на данните.";
    if (blockedReason) next.fulfillmentDate = blockedReason;
    if (fulfillmentDate && fulfillmentDate < data.minDate)
      next.fulfillmentDate = "Датата е в миналото. Моля, изберете друга.";
    if (noMethod)
      next.fulfillmentMethod =
        "Продуктите в количката нямат общ начин на получаване.";
    if (method !== "PICKUP") {
      if (!shipping.recipientName.trim())
        next["shipping.recipientName"] = "Моля, въведете име на получателя.";
      if (!shipping.cityId) next["shipping.cityName"] = "Моля, изберете населено място.";
      if (method === "ECONT_OFFICE" && !shipping.officeCode)
        next["shipping.officeCode"] = "Моля, изберете офис.";
      if (method === "ECONT_APS" && !shipping.officeCode)
        next["shipping.officeCode"] = "Моля, изберете Еконтомат.";
      if (shipping.cityId && deliveryProblem) next["shipping.price"] = deliveryProblem;
      if (
        method === "ECONT_ADDRESS" &&
        !(shipping.street && shipping.streetNum) &&
        !(shipping.other || shipping.block)
      )
        next["shipping.street"] =
          "Посочете улица и номер или попълнете допълнително описание.";
    }
    if (unavailable) next.items = "Премахнете неналичните продукти от количката.";
    if (promoProblem) next.promoCode = promoProblem;
    setClientErrors(next);
    return Object.keys(next).length === 0;
  }

  function buildFormData(): FormData | null {
    if (!quote || !validate()) {
      errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      return null;
    }
    const payload = {
      items: cart.lines.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
      })),
      promoCode: cart.promoCode,
      idempotencyKey,
      expectedTotalCents: quote.totals.totalCents,
      expectedShippingCents: delivery?.ok ? delivery.priceCents : null,
      fulfillmentDate: fulfillmentDate || undefined,
      occasion,
      notes,
      customerName,
      customerPhone,
      customerEmail,
      preferredContact,
      fulfillmentMethod: method,
      shipping:
        method === "PICKUP" ? undefined : { ...shipping, cityId: shipping.cityId ?? null },
      consent: true as const,
    };
    const formData = new FormData();
    formData.set("payload", JSON.stringify(payload));
    for (const file of files) formData.append("files", file);
    return formData;
  }

  const { blockers, notes: methodNotes } = quote.fulfillment;
  const allMethods = ["PICKUP", "ECONT_OFFICE", "ECONT_ADDRESS", "ECONT_APS"] as const;
  const blockerNotes = [
    ...new Set(
      allMethods
        .filter((m) => blockers[m]?.length)
        .map((m) => fulfillmentBlockerMessage(m, blockers[m]!)),
    ),
  ];
  // What the shop does not offer at all is left out, not shown as disabled.
  const options = allMethods.filter(
    (m) => m === "PICKUP" || methods.includes(m) || blockers[m]?.length || methodNotes[m],
  );

  return (
    <form
      noValidate
      action={(formData) => {
        if (submitting.current) return;
        const built = buildFormData();
        if (!built) return;
        submitting.current = true;
        setSubmittedKey(shippingQuote.key);
        for (const key of [...formData.keys()]) formData.delete(key);
        for (const [key, value] of built.entries()) formData.append(key, value);
        formAction(formData);
      }}
    >
      <Container>
        <div ref={errorRef}>
          {state.status === "error" ? (
            <ErrorNotice className="mb-6">
              <p>{state.message}</p>
            </ErrorNotice>
          ) : Object.keys(clientErrors).length > 0 ? (
            <ErrorNotice className="mb-6" title="Липсва информация">
              <p>Моля, проверете отбелязаните полета по-долу.</p>
              {clientErrors.items ? <p>{clientErrors.items}</p> : null}
              {clientErrors.promoCode ? <p>{clientErrors.promoCode}</p> : null}
              {clientErrors["shipping.price"] ? (
                <p>{clientErrors["shipping.price"]}</p>
              ) : null}
              {clientErrors.fulfillmentMethod ? (
                <p>{clientErrors.fulfillmentMethod}</p>
              ) : null}
            </ErrorNotice>
          ) : null}
        </div>

        {priceChanges.length > 0 ? (
          <p className="mb-6 border-l-2 border-warning bg-warning-soft px-4 py-3 text-[0.86rem] text-warning">
            Цената на {priceChanges.map((c) => `„${c.name}“`).join(", ")} е
            променена. Сумата по-долу е с актуалните цени.
          </p>
        ) : null}

        <div className="grid gap-12 lg:grid-cols-[1.35fr_1fr] lg:gap-14">
          <div>
            {/* ------------------------------------------------ Items */}
            <section className="border-t border-line pt-7">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <Label>Продукти</Label>
                <Link
                  href="/cart"
                  className="link-underline text-[0.74rem] font-semibold uppercase tracking-[0.14em] text-ink-soft hover:text-rose-dark"
                >
                  Промени количката
                </Link>
              </div>
              <ul className="mt-4 divide-y divide-line border-y border-line">
                {quote.lines.map((line) => (
                  <li key={line.productId} className="flex items-center gap-4 py-3">
                    <span className="relative size-14 flex-none overflow-hidden rounded-[3px] border border-line bg-blush-soft">
                      {line.imagePath ? (
                        <Image src={line.imagePath} alt="" fill sizes="56px" className="object-cover" />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{line.name}</span>
                      <span className="block text-[0.8rem] text-ink-soft">
                        {[
                          line.portions,
                          `${line.quantity} × ${
                            line.unitPriceCents === null
                              ? "цена след уточнение"
                              : formatPrice(line.unitPriceCents)
                          }`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <span className="numeral text-right font-bold">
                      {line.lineTotalCents === null ? "—" : formatPrice(line.lineTotalCents)}
                    </span>
                  </li>
                ))}
                {quote.unavailable.map((item) => (
                  <li key={item.productId} className="py-3 text-[0.88rem] text-danger">
                    „{item.name ?? "Продукт"}“ вече не се предлага —{" "}
                    <Link href="/cart" className="font-bold underline underline-offset-4">
                      премахнете го от количката
                    </Link>
                    .
                  </li>
                ))}
              </ul>
            </section>

            {/* ------------------------------------------------- When */}
            <section className="mt-12 border-t border-line pt-7">
              <Label>Детайли по поръчката</Label>
              <h2 className="display-3 mt-4">Кога и за какъв повод?</h2>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <Field
                  label="Желана дата"
                  hint="Наличността се потвърждава допълнително."
                  error={errors.fulfillmentDate}
                  htmlFor="fulfillment-date"
                >
                  <Input
                    id="fulfillment-date"
                    type="date"
                    min={data.minDate}
                    value={fulfillmentDate}
                    invalid={Boolean(errors.fulfillmentDate)}
                    onChange={(e) => setFulfillmentDate(e.target.value)}
                  />
                </Field>
                <Field label="Повод" htmlFor="occasion">
                  <Input
                    id="occasion"
                    value={occasion}
                    placeholder="Рожден ден, Коледа…"
                    maxLength={120}
                    onChange={(e) => setOccasion(e.target.value)}
                  />
                </Field>
              </div>
              {blockedReason ? (
                <p className="mt-3 border-l-2 border-warning bg-warning-soft px-4 py-3 text-[0.86rem] text-warning">
                  {blockedReason}
                </p>
              ) : null}
              <div className="mt-5">
                <Field
                  label="Допълнителни бележки"
                  hint="Всичко друго, което е важно да знаем."
                  htmlFor="notes"
                >
                  <Textarea
                    id="notes"
                    value={notes}
                    maxLength={2000}
                    placeholder="Например: ще ги вземем в 17:00…"
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </Field>
              </div>
              <div className="mt-5">
                <AttachmentPicker
                  files={files}
                  onChange={setFiles}
                  maxFiles={data.maxFiles}
                  maxFileMb={data.maxFileMb}
                  error={errors.files}
                />
              </div>
            </section>

            {/* --------------------------------------------- Delivery */}
            <section className="mt-12 border-t border-line pt-7">
              <Label>Получаване</Label>
              <h2 className="display-3 mb-7 mt-4">Как да стигне до Вас?</h2>
              {noMethod ? (
                <ErrorNotice title="Няма общ начин на получаване">
                  {blockerNotes.map((note) => (
                    <p key={note}>{note}</p>
                  ))}
                  <p>
                    Разделете продуктите в отделни поръчки или се свържете с нас
                    по телефона.
                  </p>
                </ErrorNotice>
              ) : (
                <>
                  <DeliveryPicker
                    method={method}
                    onMethodChange={setMethod}
                    value={shipping}
                    onChange={setShipping}
                    availableMethods={methods}
                    options={options}
                    notes={methodNotes}
                    errors={errors}
                    econtEnabled={data.econtEnabled}
                  />
                  {econtMethod ? (
                    <div className="mt-4 space-y-3 text-[0.86rem] leading-relaxed text-ink-soft">
                      <div aria-live="polite">
                        {!shipping.cityId ? (
                          <p>Изберете населено място, за да изчислите цената за доставка.</p>
                        ) : shippingQuote.loading ? (
                          <p className="flex items-center gap-2">
                            <Loader2 size={15} aria-hidden="true" className="animate-spin" />
                            Изчисляваме цената за доставка…
                          </p>
                        ) : delivery?.ok ? (
                          <p className="text-ink">
                            Доставка:{" "}
                            <strong className="numeral">
                              {delivery.paidBy === "sender"
                                ? "за наша сметка"
                                : formatPrice(delivery.priceCents)}
                            </strong>
                            {delivery.paidBy === "receiver"
                              ? ". Плаща се на Еконт при получаване."
                              : "."}
                            {delivery.parcelCount > 1
                              ? ` Поръчката пътува в ${delivery.parcelCount} пратки.`
                              : ""}
                          </p>
                        ) : deliveryProblem ? (
                          <div className="text-danger">
                            <p className="font-semibold">{deliveryProblem}</p>
                            <button
                              type="button"
                              onClick={() => {
                                setSubmittedKey("");
                                shippingQuote.retry();
                              }}
                              className="mt-1 min-h-10 font-semibold underline underline-offset-4"
                            >
                              Опитайте отново
                            </button>
                          </div>
                        ) : delivery?.ok === false ? (
                          <p>{delivery.message}</p>
                        ) : null}
                      </div>
                      {data.sms ? (
                        <p>Еконт известява получателя със SMS за пратката.</p>
                      ) : null}
                      {data.review && econtMethod !== "ECONT_APS" ? (
                        <p>Можете да прегледате пратката, преди да я платите.</p>
                      ) : null}
                      {data.returnNotice ? (
                        <p className="whitespace-pre-line">{data.returnNotice}</p>
                      ) : null}
                    </div>
                  ) : null}
                  {blockerNotes.length > 0 ? (
                    <div className="mt-4 space-y-1 border-l-2 border-info bg-info-soft px-4 py-3 text-[0.84rem] text-info">
                      {blockerNotes.map((note) => (
                        <p key={note}>{note}</p>
                      ))}
                      <p>Затова за тази поръчка е възможно само: {methods.map((m) => FULFILLMENT_LABELS[m]).join(", ")}.</p>
                    </div>
                  ) : null}
                  {errors.fulfillmentMethod ? (
                    <p className="mt-3 text-[0.8rem] font-semibold text-danger">
                      {errors.fulfillmentMethod}
                    </p>
                  ) : null}
                </>
              )}
            </section>

            {/* --------------------------------------------- Customer */}
            <section className="mt-12 border-t border-line pt-7">
              <Label>Вашите данни</Label>
              <h2 className="display-3 mt-4">Как да се свържем с Вас?</h2>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <Field label="Име" required error={errors.customerName} htmlFor="customer-name">
                  <Input
                    id="customer-name"
                    value={customerName}
                    autoComplete="name"
                    maxLength={80}
                    invalid={Boolean(errors.customerName)}
                    onChange={(e) => setCustomerName(e.target.value)}
                  />
                </Field>
                <Field label="Телефон" required error={errors.customerPhone} htmlFor="customer-phone">
                  <Input
                    id="customer-phone"
                    value={customerPhone}
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="08…"
                    maxLength={24}
                    invalid={Boolean(errors.customerPhone)}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                  />
                </Field>
                <Field
                  label="Имейл"
                  required
                  hint="Изпращаме потвърждение на този адрес."
                  error={errors.customerEmail}
                  htmlFor="customer-email"
                >
                  <Input
                    id="customer-email"
                    type="email"
                    value={customerEmail}
                    autoComplete="email"
                    maxLength={160}
                    invalid={Boolean(errors.customerEmail)}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                  />
                </Field>
                <Field label="Предпочитан контакт" htmlFor="preferred-contact">
                  <Select
                    id="preferred-contact"
                    value={preferredContact}
                    onChange={(e) =>
                      setPreferredContact(e.target.value as keyof typeof PREFERRED_CONTACT_LABELS)
                    }
                  >
                    {Object.entries(PREFERRED_CONTACT_LABELS).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div className="mt-7 border border-line bg-cream p-5">
                <Checkbox
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  label={
                    <>
                      Съгласен/на съм личните ми данни да бъдат обработени за
                      целите на тази поръчка съгласно{" "}
                      <a
                        href="/privacy"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bold underline underline-offset-4"
                      >
                        политиката за поверителност
                      </a>
                      .
                    </>
                  }
                />
                {errors.consent ? (
                  <p className="mt-2 text-[0.78rem] font-semibold text-danger">{errors.consent}</p>
                ) : null}
              </div>
            </section>
          </div>

          {/* ------------------------------------------------ Review */}
          <aside className="lg:sticky lg:top-[112px] lg:self-start">
            <section className="panel overflow-hidden">
              <div className="border-b border-line bg-blush-soft px-5 py-5 sm:px-7">
                <Label>Преглед</Label>
                <h2 className="display-3 mt-1.5">Вашата поръчка</h2>
              </div>
              <div className="space-y-6 px-5 py-6 sm:px-7">
                <PromoCodeField storedCode={cart.promoCode} quote={quote} loading={loading} />
                {errors.promoCode && !promoProblem ? (
                  <p className="text-[0.82rem] font-semibold text-danger">{errors.promoCode}</p>
                ) : null}

                <CartTotals
                  quote={quote}
                  loading={loading}
                  delivery={econtMethod ? delivery : undefined}
                  deliveryLoading={shippingQuote.loading}
                  deliveryNote={
                    method === "PICKUP"
                      ? "Вземане на място — без такса"
                      : !shipping.cityId
                        ? "Изберете населено място"
                        : deliveryPending
                          ? "Ще бъде потвърдена"
                          : "Няма изчислена цена"
                  }
                  disclaimer={data.disclaimer}
                />

                <Button
                  type="submit"
                  variant="rose"
                  size="lg"
                  fullWidth
                  disabled={
                    pending || loading || noMethod || unavailable || shippingQuote.loading
                  }
                >
                  {pending ? (
                    <>
                      <Loader2 size={17} aria-hidden="true" className="animate-spin" />
                      Изпращане…
                    </>
                  ) : (
                    "Изпрати поръчката"
                  )}
                </Button>

                {data.phone ? (
                  <a
                    href={`tel:${data.phone.replace(/[^\d+]/g, "")}`}
                    className="flex items-center justify-center gap-2 text-[0.8rem] font-semibold uppercase tracking-[0.14em] text-ink-soft hover:text-ink"
                  >
                    <Phone size={15} aria-hidden="true" />
                    Или се обадете: {data.phone}
                  </a>
                ) : null}
              </div>
            </section>
          </aside>
        </div>
      </Container>
    </form>
  );
}

function SuccessScreen({
  orderNumber,
  email,
  disclaimer,
  phone,
  items,
  pricing,
}: {
  orderNumber: string;
  email: string;
  disclaimer: string;
  phone: string;
  items: Extract<SubmitCartState, { status: "success" }>["items"];
  pricing: Extract<SubmitCartState, { status: "success" }>["pricing"];
}) {
  return (
    <Container>
      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto max-w-[640px] border-y border-line py-12 sm:py-16"
      >
        <div className="text-center">
          <span className="mx-auto flex size-14 items-center justify-center rounded-full border border-positive/30 bg-positive-soft text-positive">
            <CheckCircle2 size={30} aria-hidden="true" />
          </span>
          <h1 className="display-2 mt-6">Получихме Вашата поръчка</h1>
          <p className="mt-4 text-[1rem] text-ink-soft">Номер на поръчката</p>
          <p className="numeral mt-2 font-[family-name:var(--font-display)] text-[2.2rem] tracking-[0.02em]">
            {orderNumber}
          </p>
          <p className="lede mx-auto mt-6">
            Изпратихме потвърждение на <strong className="text-ink">{email}</strong>.
            Ако не го намирате, проверете и папката за нежелана поща.
          </p>
        </div>

        <div className="panel mt-8 px-5 py-5 sm:px-7">
          <OrderItemsSummary items={items} pricing={pricing} />
        </div>

        <p className="mx-auto mt-6 border-l-2 border-rose-dark bg-blush-soft px-5 py-4 text-left text-[0.9rem] leading-relaxed text-rose-deep">
          {disclaimer}
        </p>

        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <ButtonLink href="/menu" variant="rose">
            Обратно към менюто
          </ButtonLink>
          {phone ? (
            <a
              href={`tel:${phone.replace(/[^\d+]/g, "")}`}
              className="inline-flex min-h-12 items-center gap-2 rounded-[3px] border border-ink px-6 text-[0.84rem] font-semibold transition-colors hover:bg-ink hover:text-paper"
            >
              <Phone size={16} aria-hidden="true" />
              {phone}
            </a>
          ) : null}
        </div>
      </motion.div>
    </Container>
  );
}
