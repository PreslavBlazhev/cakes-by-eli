"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Calculator,
  ExternalLink,
  FileText,
  Printer,
  RefreshCw,
  Truck,
} from "lucide-react";

import {
  ActionForm,
  ConfirmAction,
  QuickAction,
  SubmitButton,
} from "@/components/admin/ActionForm";
import { CopyButton } from "@/components/admin/CopyButton";
import { Card, DefinitionList } from "@/components/admin/ui";
import { Checkbox, Field, Input, OptionCard } from "@/components/ui/form";
import { Badge } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { formatDate, formatDateTime, formatPrice } from "@/lib/format";
import type { EcontReadiness } from "@/lib/econt/readiness";
import { SHIPMENT_STATUS_LABELS } from "@/lib/econt/status";
import type { ShipmentStatusCode, ShipmentStatusDetails } from "@/lib/econt/status";
import type { AppliedServices } from "@/lib/econt/types";
import {
  calculateEcontShipment,
  createEcontShipment,
  importEcontShipment,
  refreshEcontStatus,
  releaseEcontLock,
  voidEcontShipmentRecord,
} from "@/server/admin/econt";
import type { EcontQuote } from "@/server/admin/econt";

export type ShipmentView = {
  id: string;
  shipmentNumber: string;
  pdfUrl: string | null;
  totalPriceCents: number | null;
  codAmountCents: number | null;
  receiverDueCents: number | null;
  currency: string | null;
  expectedDeliveryDate: string | null;
  environment: string;
  trackingStatus: string | null;
  trackingUpdatedAt: string | null;
  voidedAt: string | null;
  createdAt: string;
  parcelIndex: number;
  statusCode: string | null;
  details: ShipmentStatusDetails | null;
  applied: AppliedServices | null;
};

/** One parcel of the order, as it was planned when the order was placed. */
export type ParcelDefaults = {
  index: number;
  /** What is inside; empty for an order that travels whole. */
  contents: string;
  weightKg: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  packCount: string;
  goodsCents: number | null;
  quotedCents: number | null;
};

/** What the saved Econt settings add to every waybill. */
export type PanelServices = {
  sms: boolean;
  review: boolean;
  noPalletize: boolean;
  refusalTerms: boolean;
  /** Wanted in the settings, but not confirmed with Econt for the live account. */
  refusalUnconfirmed: boolean;
};

export type ShipmentDefaults = {
  orderId: string;
  receiverName: string;
  receiverPhone: string;
  receiverEmail: string;
  deliveryTo: "office" | "address" | "aps";
  deliveryPayer: "receiver" | "sender";
  officeCode: string;
  officeName: string;
  cityId: string;
  cityName: string;
  postCode: string;
  quarter: string;
  street: string;
  streetNum: string;
  other: string;
  description: string;
};

const CONFIRMATIONS = new Set(["codConfirmed", "confirmDuplicate"]);

/**
 * Econt waybill management.
 *
 * Creating a waybill costs real money, so the flow is: review a prefilled
 * form, decide on cash on delivery, price it through Econt, then create. The
 * customer always pays for delivery. Any change to the form discards the
 * price, so what gets created is what was priced. A second waybill for the
 * same order requires an explicit confirmation.
 */
export function EcontPanel({
  shipments,
  parcels,
  unknownParcels,
  services,
  defaults,
  readiness,
  priceIsEstimate,
  environment,
  trackingBaseUrl,
}: {
  shipments: ShipmentView[];
  parcels: ParcelDefaults[];
  /** Parcels whose last attempt ended without an answer from Econt. */
  unknownParcels: number[];
  services: PanelServices;
  defaults: ShipmentDefaults;
  readiness: EcontReadiness;
  priceIsEstimate: boolean;
  environment: string;
  trackingBaseUrl: string;
}) {
  const configured = readiness.ready;
  const [open, setOpen] = useState(false);
  const [deliveryTo, setDeliveryTo] = useState(defaults.deliveryTo);
  const [paymentMode, setPaymentMode] = useState<"cod" | "prepaid" | "">("");
  const [codAmount, setCodAmount] = useState("");
  const [quote, setQuote] = useState<EcontQuote | null>(null);
  const [payer, setPayer] = useState(defaults.deliveryPayer);
  const [parcelIndex, setParcelIndex] = useState(0);
  const parcel = parcels.find((p) => p.index === parcelIndex) ?? parcels[0];
  const active = shipments.filter((s) => !s.voidedAt && s.parcelIndex === parcel.index);
  const referencePrice = formatPrice(parcel.goodsCents);
  const parcelName = (index: number) =>
    parcels.length > 1 ? `Пратка ${index + 1} от ${parcels.length}` : "Пратката";

  const openForm = (index: number) => {
    const next = parcels.find((p) => p.index === index) ?? parcels[0];
    setParcelIndex(index);
    setQuote(null);
    setPaymentMode("");
    // An agreed price is prefilled; an estimate is left for the owner.
    setCodAmount(
      next.goodsCents && !priceIsEstimate ? (next.goodsCents / 100).toFixed(2) : "",
    );
    setDeliveryTo(defaults.deliveryTo);
    setPayer(defaults.deliveryPayer);
    setOpen(true);
  };

  return (
    <Card
      title="Еконт"
      description={
        configured
          ? `Активна среда: ${environment === "demo" ? "демо (тестова)" : "продукция"}.`
          : undefined
      }
      actions={
        parcels.length === 1 ? (
          <button
            type="button"
            onClick={() => openForm(parcels[0].index)}
            disabled={!configured || unknownParcels.length > 0}
            className={GENERATE_CLASS}
          >
            <Truck size={15} aria-hidden="true" />
            Генерирай товарителница
          </button>
        ) : undefined
      }
    >
      {!configured ? (
        <div className="mb-4 flex items-start gap-2 rounded-[var(--radius-sm)] border border-warning/30 bg-warning-soft px-4 py-3 text-[0.86rem] text-warning">
          <AlertTriangle size={15} aria-hidden="true" className="mt-0.5 flex-none" />
          <div>
            <p className="font-bold">Товарителници още не могат да се създават</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {readiness.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {unknownParcels.map((index) => (
        <UnknownOutcome
          key={index}
          orderId={defaults.orderId}
          parcelIndex={index}
          name={parcelName(index)}
        />
      ))}

      {parcels.length > 1 ? (
        <ul className="mb-4 divide-y divide-line border-y border-line">
          {parcels.map((p) => {
            const issued = shipments.some((s) => !s.voidedAt && s.parcelIndex === p.index);
            return (
              <li
                key={p.index}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-[0.86rem]"
              >
                <div className="min-w-0">
                  <p className="font-bold">{parcelName(p.index)}</p>
                  <p className="text-ink-soft">{p.contents}</p>
                  <p className="text-ink-soft">
                    {p.weightKg} кг, {p.lengthCm} × {p.widthCm} × {p.heightCm} см
                    {p.quotedCents !== null ? `, ${formatPrice(p.quotedCents)}` : ""}
                  </p>
                </div>
                {issued ? (
                  <Badge tone="positive">Има товарителница</Badge>
                ) : (
                  <button
                    type="button"
                    onClick={() => openForm(p.index)}
                    disabled={!configured || unknownParcels.includes(p.index)}
                    className={GENERATE_CLASS}
                  >
                    <Truck size={15} aria-hidden="true" />
                    Генерирай товарителница
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {shipments.length === 0 ? (
        <p className="text-[0.88rem] text-ink-soft">
          За тази поръчка още няма създадена товарителница.
        </p>
      ) : (
        <ul className="space-y-4">
          {shipments.map((shipment) => (
            <li
              key={shipment.id}
              className="rounded-[var(--radius-sm)] border border-line p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-[family-name:var(--font-display)] text-[1.3rem] tabular-nums">
                    {shipment.shipmentNumber}
                  </span>
                  {shipment.voidedAt ? (
                    <Badge tone="danger">Невалидна</Badge>
                  ) : (
                    <Badge tone="positive">Активна</Badge>
                  )}
                  {shipment.environment === "demo" ? (
                    <Badge tone="warning">Демо</Badge>
                  ) : null}
                  {parcels.length > 1 ? (
                    <Badge tone="muted">{parcelName(shipment.parcelIndex)}</Badge>
                  ) : null}
                </div>
              </div>

              <DefinitionList
                className="mt-3"
                items={[
                  // Older waybills predate the recorded payer split, so they
                  // only claim what is actually known about them.
                  shipment.receiverDueCents === null
                    ? {
                        label: "Цена на доставката",
                        value:
                          formatPrice(shipment.totalPriceCents) ??
                          "няма информация",
                      }
                    : {
                        label:
                          shipment.applied?.payer === "sender"
                            ? "Доставка (плаща магазинът)"
                            : "Доставка (плаща получателят)",
                        value:
                          formatPrice(
                            shipment.applied?.payer === "sender"
                              ? shipment.totalPriceCents
                              : shipment.receiverDueCents,
                          ) ?? "—",
                      },
                  {
                    label: "Наложен платеж",
                    value:
                      formatPrice(shipment.codAmountCents) ??
                      (shipment.receiverDueCents === null
                        ? "—"
                        : "няма (предплатена)"),
                  },
                  {
                    label: "Очаквана доставка",
                    value: shipment.expectedDeliveryDate
                      ? formatDate(shipment.expectedDeliveryDate)
                      : "—",
                  },
                  {
                    label: "Статус в Еконт",
                    value: shipment.trackingUpdatedAt
                      ? [
                          shipment.statusCode
                            ? SHIPMENT_STATUS_LABELS[shipment.statusCode as ShipmentStatusCode]
                            : null,
                          shipment.trackingStatus,
                        ]
                          .filter((v, i, all) => v && all.indexOf(v) === i)
                          .join(" · ") || "няма информация"
                      : "не е проверяван",
                  },
                  {
                    label: "Създадена",
                    value: formatDateTime(shipment.createdAt),
                  },
                  {
                    label: "Изчислена при поръчката",
                    value:
                      formatPrice(
                        parcels.find((p) => p.index === shipment.parcelIndex)?.quotedCents ??
                          null,
                      ) ?? "—",
                  },
                ]}
              />

              {shipment.applied ? <AppliedList applied={shipment.applied} /> : null}
              {shipment.details ? <StatusDetails details={shipment.details} /> : null}

              <div className="mt-4 flex flex-wrap gap-2">
                {shipment.pdfUrl ? (
                  <>
                    <a
                      href={shipment.pdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-10 items-center gap-2 rounded-[3px] border border-line bg-paper px-4 text-[0.84rem] font-semibold transition-colors hover:border-ink"
                    >
                      <FileText size={14} aria-hidden="true" />
                      Изтегли товарителница
                    </a>
                    <a
                      href={shipment.pdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-10 items-center gap-2 rounded-[3px] border border-line bg-paper px-4 text-[0.84rem] font-semibold transition-colors hover:border-ink"
                    >
                      <Printer size={14} aria-hidden="true" />
                      Принтирай етикета
                    </a>
                  </>
                ) : null}

                <CopyButton
                  value={shipment.shipmentNumber}
                  label="Копирай номера"
                />

                <a
                  href={`${trackingBaseUrl}${encodeURIComponent(shipment.shipmentNumber)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 items-center gap-2 rounded-[3px] border border-line bg-paper px-4 text-[0.84rem] font-semibold transition-colors hover:border-ink"
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  Проследи пратката
                </a>

                <QuickAction
                  action={refreshEcontStatus}
                  hiddenFields={{ shipmentId: shipment.id }}
                  label={
                    <>
                      <RefreshCw size={14} aria-hidden="true" />
                      Обнови статус
                    </>
                  }
                />

                {!shipment.voidedAt ? (
                  <ConfirmAction
                    action={voidEcontShipmentRecord}
                    hiddenFields={{ shipmentId: shipment.id }}
                    label="Маркирай като невалидна"
                    title="Маркиране като невалидна"
                    message="Товарителницата ще се отбележи като невалидна в системата. Самата пратка се отказва от портала на Еконт."
                    confirmLabel="Маркирай"
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={
          parcels.length > 1 ? `Товарителница: ${parcelName(parcel.index)}` : "Нова товарителница"
        }
        description="Прегледайте и коригирайте данните, преди пратката да бъде подадена към Еконт."
        size="lg"
      >
        <ActionForm
          id="econt-shipment-form"
          action={createEcontShipment}
          onSuccess={() => setOpen(false)}
        >
          {({ pending, fieldErrors }) => (
            // Any edit to the shipment invalidates the price, so only what was
            // priced gets created. The confirmations do not change the price.
            <div
              key={parcel.index}
              className="space-y-5"
              onChange={(event) => {
                const name = (event.target as HTMLInputElement).name;
                if (!CONFIRMATIONS.has(name)) setQuote(null);
              }}
            >
              <input type="hidden" name="orderId" value={defaults.orderId} />
              <input type="hidden" name="deliveryTo" value={deliveryTo} />
              <input type="hidden" name="paymentMode" value={paymentMode} />
              <input type="hidden" name="knownShipments" value={active.length} />
              <input type="hidden" name="parcelIndex" value={parcel.index} />
              <input type="hidden" name="deliveryPayer" value={payer} />
              <input type="hidden" name="quotedTotalCents" value={quote?.totalPriceCents ?? ""} />

              <section>
                <h3 className="text-[0.95rem] font-bold">Получател</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field
                    label="Име"
                    required
                    error={fieldErrors.receiverName}
                    htmlFor="ec-name"
                  >
                    <Input
                      id="ec-name"
                      name="receiverName"
                      defaultValue={defaults.receiverName}
                      required
                    />
                  </Field>
                  <Field
                    label="Телефон"
                    required
                    error={fieldErrors.receiverPhone}
                    htmlFor="ec-phone"
                  >
                    <Input
                      id="ec-phone"
                      name="receiverPhone"
                      defaultValue={defaults.receiverPhone}
                      required
                    />
                  </Field>
                  <Field label="Имейл" htmlFor="ec-email">
                    <Input
                      id="ec-email"
                      name="receiverEmail"
                      type="email"
                      defaultValue={defaults.receiverEmail}
                    />
                  </Field>
                </div>
              </section>

              <section>
                <h3 className="text-[0.95rem] font-bold">Доставка до</h3>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <OptionCard
                    selected={deliveryTo === "office"}
                    title="Офис на Еконт"
                    onSelect={() => {
                      setDeliveryTo("office");
                      setQuote(null);
                    }}
                  />
                  <OptionCard
                    selected={deliveryTo === "address"}
                    title="Адрес на получателя"
                    onSelect={() => {
                      setDeliveryTo("address");
                      setQuote(null);
                    }}
                  />
                  <OptionCard
                    selected={deliveryTo === "aps"}
                    title="Еконтомат"
                    onSelect={() => {
                      setDeliveryTo("aps");
                      setQuote(null);
                    }}
                  />
                </div>

                {deliveryTo !== "address" ? (
                  <div className="mt-3">
                    <Field
                      label={deliveryTo === "aps" ? "Код на Еконтомата" : "Код на офиса"}
                      required
                      hint={
                        defaults.officeName
                          ? `Избран от клиента: ${defaults.officeName}`
                          : "Кодът е видим в списъка с офиси на Еконт."
                      }
                      error={fieldErrors.officeCode}
                      htmlFor="ec-office"
                    >
                      <Input
                        id="ec-office"
                        name="officeCode"
                        defaultValue={defaults.officeCode}
                        required
                      />
                    </Field>
                  </div>
                ) : (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <Field
                      label="ID на населеното място"
                      required
                      hint="От номенклатурата на Еконт."
                      error={fieldErrors.cityId}
                      htmlFor="ec-city-id"
                    >
                      <Input
                        id="ec-city-id"
                        name="cityId"
                        type="number"
                        defaultValue={defaults.cityId}
                        required
                      />
                    </Field>
                    <Field label="Населено място" htmlFor="ec-city">
                      <Input
                        id="ec-city"
                        name="cityName"
                        defaultValue={defaults.cityName}
                      />
                    </Field>
                    <Field label="Пощенски код" htmlFor="ec-post">
                      <Input
                        id="ec-post"
                        name="postCode"
                        defaultValue={defaults.postCode}
                      />
                    </Field>
                    <Field label="Квартал" htmlFor="ec-quarter">
                      <Input
                        id="ec-quarter"
                        name="quarter"
                        defaultValue={defaults.quarter}
                      />
                    </Field>
                    <Field
                      label="Улица"
                      hint="Точно както е в номенклатурата, вкл. „ул.“ / „бул.“."
                      error={fieldErrors.street}
                      htmlFor="ec-street"
                    >
                      <Input
                        id="ec-street"
                        name="street"
                        defaultValue={defaults.street}
                      />
                    </Field>
                    <Field label="Номер" htmlFor="ec-num">
                      <Input
                        id="ec-num"
                        name="streetNum"
                        defaultValue={defaults.streetNum}
                      />
                    </Field>
                    <Field
                      label="Допълнително"
                      className="sm:col-span-2"
                      htmlFor="ec-other"
                    >
                      <Input
                        id="ec-other"
                        name="other"
                        defaultValue={defaults.other}
                      />
                    </Field>
                  </div>
                )}
              </section>

              <section>
                <h3 className="text-[0.95rem] font-bold">Пратка</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field
                    label="Описание"
                    required
                    error={fieldErrors.description}
                    htmlFor="ec-desc"
                    className="sm:col-span-2"
                  >
                    <Input
                      id="ec-desc"
                      name="description"
                      defaultValue={defaults.description}
                      required
                    />
                  </Field>
                  <Field
                    label="Тегло (кг)"
                    required
                    error={fieldErrors.weightKg}
                    htmlFor="ec-weight"
                  >
                    <Input
                      id="ec-weight"
                      name="weightKg"
                      type="number"
                      step="0.05"
                      min="0.05"
                      max="50"
                      defaultValue={parcel.weightKg}
                      required
                    />
                  </Field>
                  {(
                    [
                      ["lengthCm", "Дължина (см)"],
                      ["widthCm", "Ширина (см)"],
                      ["heightCm", "Височина (см)"],
                    ] as const
                  ).map(([name, label]) => (
                    <Field
                      key={name}
                      label={label}
                      required
                      error={fieldErrors[name]}
                      htmlFor={`ec-${name}`}
                    >
                      <Input
                        id={`ec-${name}`}
                        name={name}
                        type="number"
                        min="1"
                        max="300"
                        defaultValue={parcel[name]}
                        required
                      />
                    </Field>
                  ))}
                  <Field
                    label="Брой пакети"
                    required
                    error={fieldErrors.packCount}
                    htmlFor="ec-packs"
                  >
                    <Input
                      id="ec-packs"
                      name="packCount"
                      type="number"
                      min="1"
                      defaultValue={parcel.packCount}
                      required
                    />
                  </Field>
                  <Field
                    label="Обявена стойност (EUR)"
                    hint="Незадължително."
                    htmlFor="ec-declared"
                  >
                    <Input
                      id="ec-declared"
                      name="declaredValueEur"
                      type="number"
                      step="0.01"
                      min="0"
                    />
                  </Field>
                </div>

                <div className="mt-4 space-y-2.5">
                  <Checkbox
                    name="keepUpright"
                    defaultChecked
                    label="Пази изправено"
                    description="Препоръчително за торти и десерти."
                  />
                  {active.length > 0 ? (
                    <Checkbox
                      name="confirmDuplicate"
                      label="Да, създай втора товарителница"
                      description={`За тази поръчка вече има активна товарителница ${active[0].shipmentNumber}.`}
                    />
                  ) : null}
                </div>
              </section>

              <section>
                <h3 className="text-[0.95rem] font-bold">Плащане</h3>
                <p className="mt-1 text-[0.82rem] text-ink-soft">
                  Доставката и наложеният платеж са отделни суми. В наложения
                  платеж въвеждайте само стойността на продуктите.
                </p>
                <div
                  className="mt-3 grid gap-2 sm:grid-cols-2"
                  role="radiogroup"
                  aria-label="Кой плаща доставката"
                >
                  <OptionCard
                    selected={payer === "receiver"}
                    title="Клиентът плаща доставката"
                    description="Еконт я събира при получаване."
                    onSelect={() => {
                      setPayer("receiver");
                      setQuote(null);
                    }}
                  />
                  <OptionCard
                    selected={payer === "sender"}
                    title="Магазинът плаща доставката"
                    description="Когато е поета от Вас или клиентът вече я е платил."
                    onSelect={() => {
                      setPayer("sender");
                      setQuote(null);
                    }}
                  />
                </div>
                <div
                  className="mt-3 grid gap-2 sm:grid-cols-2"
                  role="radiogroup"
                  aria-label="Наложен платеж"
                >
                  <OptionCard
                    selected={paymentMode === "cod"}
                    title="С наложен платеж"
                    description="Клиентът плаща десерта на куриера."
                    onSelect={() => {
                      setPaymentMode("cod");
                      setQuote(null);
                    }}
                  />
                  <OptionCard
                    selected={paymentMode === "prepaid"}
                    title="Предплатена"
                    description="Десертът е платен — без наложен платеж."
                    onSelect={() => {
                      setPaymentMode("prepaid");
                      setQuote(null);
                    }}
                  />
                </div>
                {fieldErrors.paymentMode ? (
                  <p className="mt-2 text-[0.8rem] text-danger">
                    {fieldErrors.paymentMode}
                  </p>
                ) : null}

                {paymentMode === "cod" ? (
                  <div className="mt-3 space-y-3">
                    <Field
                      label="Наложен платеж (EUR)"
                      required
                      hint={
                        referencePrice
                          ? `За справка: ${priceIsEstimate ? "ориентировъчна цена" : "цена"} от поръчката ${referencePrice}. Въведете окончателната сума.`
                          : "Въведете окончателната сума, договорена с клиента."
                      }
                      error={fieldErrors.codAmountEur}
                      htmlFor="ec-cod"
                    >
                      <Input
                        id="ec-cod"
                        name="codAmountEur"
                        type="number"
                        step="0.01"
                        min="0.01"
                        value={codAmount}
                        onChange={(event) => setCodAmount(event.target.value)}
                        required
                      />
                    </Field>
                    <Checkbox
                      name="codConfirmed"
                      label={
                        Number(codAmount) > 0
                          ? `Потвърждавам наложен платеж от ${formatPrice(Math.round(Number(codAmount) * 100))}`
                          : "Потвърждавам сумата на наложения платеж"
                      }
                      description="Това е точната сума, която куриерът ще събере от клиента."
                    />
                    {fieldErrors.codConfirmed ? (
                      <p className="text-[0.8rem] text-danger">
                        {fieldErrors.codConfirmed}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </section>

              <ServicesNote services={services} aps={deliveryTo === "aps"} />

              {quote ? (
                <QuoteSummary
                  quote={quote}
                  payer={payer}
                  quotedCents={parcel.quotedCents}
                />
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
                {!quote ? (
                  <p className="mr-auto text-[0.78rem] text-ink-soft">
                    Първо изчислете цената, после създайте товарителницата.
                  </p>
                ) : null}
                <CalculateButton
                  formId="econt-shipment-form"
                  onQuote={setQuote}
                />
                <SubmitButton pending={pending} disabled={!quote}>
                  Генерирай товарителница
                </SubmitButton>
              </div>
            </div>
          )}
        </ActionForm>
      </Modal>
    </Card>
  );
}

/**
 * Prices the shipment without creating it, reusing whatever is currently in
 * the form. Kept separate from the submit button so the result is reported
 * through the same toast pipeline as every other admin action.
 */
function CalculateButton({
  formId,
  onQuote,
}: {
  formId: string;
  onQuote: (quote: EcontQuote | null) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    const form = document.getElementById(formId);
    if (!(form instanceof HTMLFormElement)) return;

    setBusy(true);
    try {
      const result = await calculateEcontShipment(new FormData(form));
      if (result.ok) {
        onQuote(result.quote);
        toast.success(result.message);
      } else {
        onQuote(null);
        const details = Object.values(result.fieldErrors ?? {});
        toast.error(
          details.length > 0
            ? `${result.message} ${details.join(" ")}`
            : result.message,
        );
      }
    } catch (error) {
      console.error(error);
      toast.error("Изчислението не беше извършено.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={run}
      disabled={busy}
      className="inline-flex min-h-10 items-center gap-2 rounded-[3px] border border-line bg-paper px-4 text-[0.86rem] font-semibold transition-colors hover:border-ink disabled:opacity-60"
    >
      <Calculator size={14} aria-hidden="true" />
      {busy ? "Изчисляване…" : "Изчисли цената"}
    </button>
  );
}

const GENERATE_CLASS =
  "inline-flex min-h-10 items-center gap-2 rounded-[3px] bg-ink px-4 text-[0.86rem] font-semibold text-paper transition-colors hover:bg-cocoa disabled:opacity-50";

const SIDES: Record<string, string> = { receiver: "получателят", sender: "подателят" };

/** Econt never answered, so the waybill may or may not exist. */
function UnknownOutcome({
  orderId,
  parcelIndex,
  name,
}: {
  orderId: string;
  parcelIndex: number;
  name: string;
}) {
  return (
    <div className="mb-4 space-y-3 border-l-2 border-danger bg-danger-soft px-4 py-3 text-[0.86rem]">
      <p className="font-semibold text-danger">
        {name}: няма отговор от Еконт дали товарителницата е създадена.
      </p>
      <p>
        Проверете в e-Econt. Ако е там, въведете номера ѝ. Ако я няма, разрешете
        нов опит.
      </p>
      <ActionForm action={importEcontShipment} className="flex flex-wrap items-end gap-2">
        {({ pending, fieldErrors }) => (
          <>
            <input type="hidden" name="orderId" value={orderId} />
            <input type="hidden" name="parcelIndex" value={parcelIndex} />
            <Field
              label="Номер на товарителница"
              htmlFor={`import-${parcelIndex}`}
              error={fieldErrors.shipmentNumber}
            >
              <Input id={`import-${parcelIndex}`} name="shipmentNumber" inputMode="numeric" />
            </Field>
            <SubmitButton pending={pending} variant="secondary">
              Добави към поръчката
            </SubmitButton>
          </>
        )}
      </ActionForm>
      <ConfirmAction
        action={releaseEcontLock}
        hiddenFields={{ orderId, parcelIndex: String(parcelIndex) }}
        label="Няма я в e-Econt, разреши нов опит"
        title="Разрешаване на нов опит"
        message="Проверихте ли в e-Econt, че няма създадена товарителница за тази поръчка? Иначе ще платите две."
        confirmLabel="Проверих, няма"
      />
    </div>
  );
}

/** What the saved settings will add, so nothing is applied unseen. */
function ServicesNote({ services, aps }: { services: PanelServices; aps: boolean }) {
  const lines = [
    `SMS известие: ${services.sms ? "да" : "не"}`,
    `Преглед преди плащане: ${aps ? "не се поддържа за Еконтомат" : services.review ? "да" : "не"}`,
    `Не палетизирай: ${services.noPalletize ? "като указание и в описанието" : "не"}`,
    `При отказ получателят плаща двете посоки: ${
      aps
        ? "не се поддържа за Еконтомат"
        : services.refusalTerms
          ? "да"
          : services.refusalUnconfirmed
            ? "не се подава, условията не са потвърдени с Еконт"
            : "не"
    }`,
  ];
  return (
    <section>
      <h3 className="text-[0.95rem] font-bold">Услуги и указания</h3>
      <ul className="mt-2 space-y-0.5 text-[0.84rem] text-ink-soft">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="mt-1.5 text-[0.78rem] text-ink-soft">
        Променят се от „Еконт“ в менюто.
      </p>
    </section>
  );
}

/** What Econt accepted for an issued waybill. */
function AppliedList({ applied }: { applied: AppliedServices }) {
  const lines = [
    applied.sms ? "SMS известие" : null,
    applied.review ? "Преглед преди плащане" : null,
    applied.noPalletizeRequested ? "Указание „Не палетизирай“ (изпратено, без потвърждение от Еконт)" : null,
    applied.rejectOriginalPaySide && applied.rejectReturnPaySide
      ? `При отказ: изпращането плаща ${SIDES[applied.rejectOriginalPaySide] ?? applied.rejectOriginalPaySide}, връщането — ${SIDES[applied.rejectReturnPaySide] ?? applied.rejectReturnPaySide}${applied.rejectWithoutReview ? ", включително без преглед" : ""}`
      : null,
    applied.returnIfNotTakenDays
      ? `Връщане, ако не бъде потърсена до ${applied.returnIfNotTakenDays} дни`
      : null,
    ...applied.warnings.map((warning) => `Бележка от Еконт: ${warning}`),
  ].filter(Boolean);
  if (lines.length === 0) return null;
  return (
    <ul className="mt-3 space-y-0.5 text-[0.82rem] text-ink-soft">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** The latest from Econt: money collected, the return parcel, the route. */
function StatusDetails({ details }: { details: ShipmentStatusDetails }) {
  const back = details.returnShipment;
  return (
    <div className="mt-3 space-y-3 text-[0.82rem]">
      <p className="text-ink-soft">
        {details.totalPriceCents !== null
          ? `Цена при Еконт: ${formatPrice(details.totalPriceCents)}. `
          : ""}
        {details.codCollectedAt
          ? `Наложен платеж: събран ${formatPrice(details.codCollectedCents) ?? ""} на ${formatDateTime(details.codCollectedAt)}. `
          : ""}
        {details.codPaidAt
          ? `Изплатен към Вас ${formatPrice(details.codPaidCents) ?? ""} на ${formatDateTime(details.codPaidAt)}.`
          : ""}
      </p>
      {back ? (
        <div className="border-l-2 border-warning bg-warning-soft px-4 py-3">
          <p className="font-bold">Обратна товарителница {back.number}</p>
          {back.reason ? <p>Причина: {back.reason}</p> : null}
          {back.econtStatus ? <p>Статус: {back.econtStatus}</p> : null}
          <p>
            Цена: {formatPrice(back.totalPriceCents) ?? "няма информация"}
            {back.receiverDueCents ? `, дължи получателят ${formatPrice(back.receiverDueCents)}` : ""}
            {back.senderDueCents ? `, дължи подателят ${formatPrice(back.senderDueCents)}` : ""}
          </p>
          {back.pdfUrl ? (
            <a
              href={back.pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold underline underline-offset-4"
            >
              Отвори PDF
            </a>
          ) : null}
        </div>
      ) : null}
      {details.events.length > 0 ? (
        <details>
          <summary className="cursor-pointer font-semibold">Движение на пратката</summary>
          <ol className="mt-2 space-y-1 text-ink-soft">
            {details.events.map((event, index) => (
              <li key={index}>
                {[event.at ? formatDateTime(event.at) : "", event.text, event.place]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
}

/** What Econt quoted, split the way it will actually be collected. */
function QuoteSummary({
  quote,
  payer,
  quotedCents,
}: {
  quote: EcontQuote;
  payer: "receiver" | "sender";
  quotedCents: number | null;
}) {
  const senderPays = payer === "receiver" && (quote.senderDueCents ?? 0) > 0;
  return (
    <section className="rounded-[var(--radius-sm)] border border-line bg-surface-sunk px-4 py-3">
      <h3 className="text-[0.95rem] font-bold">Изчисление от Еконт</h3>
      <DefinitionList
        className="mt-2"
        items={[
          {
            label:
              payer === "receiver"
                ? "Доставка — плаща получателят"
                : "Доставка — плаща магазинът",
            value:
              formatPrice(
                payer === "receiver" ? quote.receiverDueCents : quote.senderDueCents,
              ) ?? "—",
          },
          {
            label: "Показана на клиента",
            value: formatPrice(quotedCents) ?? "—",
          },
          {
            label: "Договорна отстъпка",
            value: quote.discountPercent ? `${quote.discountPercent}%` : "няма",
          },
          {
            label: "Наложен платеж",
            value: formatPrice(quote.codAmountCents) ?? "няма (предплатена)",
          },
          {
            label: "Очаквана доставка",
            value: quote.expectedDeliveryDate
              ? formatDate(quote.expectedDeliveryDate)
              : "—",
          },
        ]}
      />
      {quote.services.length > 0 ? (
        <ul className="mt-2 space-y-0.5 text-[0.78rem] text-ink-soft">
          {quote.services.map((service, index) => (
            <li key={index}>
              {service.description}: {service.price.toFixed(2)} {service.currency}
            </li>
          ))}
        </ul>
      ) : null}
      {senderPays ? (
        <p className="mt-2 flex items-start gap-2 text-[0.82rem] font-semibold text-danger">
          <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 flex-none" />
          Еконт начислява сума и на подателя ({formatPrice(quote.senderDueCents)}).
          Проверете договора с Еконт, преди да създадете товарителницата.
        </p>
      ) : null}
    </section>
  );
}
