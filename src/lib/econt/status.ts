import type { EcontShipmentStatus } from "./types";
import { eurCents } from "./money";

/**
 * Reads Econt's shipment status into one of our own codes.
 *
 * Econt has no field that says „refused“ or „not collected“, so those two are
 * only reported when Econt's own reason says so; otherwise a parcel on its
 * way back is simply RETURNING.
 */
export const SHIPMENT_STATUS_LABELS = {
  CREATED: "Създадена товарителница",
  ACCEPTED: "Приета от Еконт",
  IN_TRANSIT: "В транзит",
  OUT_FOR_DELIVERY: "При куриер за доставка",
  READY_FOR_PICKUP: "Готова за получаване",
  DELIVERED: "Доставена",
  REFUSED: "Отказана",
  NOT_TAKEN: "Непотърсена",
  RETURNING: "В процес на връщане",
  RETURNED: "Върната",
  CANCELLED: "Анулирана",
  UNKNOWN: "Неизвестен статус",
} as const;

export type ShipmentStatusCode = keyof typeof SHIPMENT_STATUS_LABELS;

/** Nothing more will happen to these. */
export const FINAL_STATUSES: readonly ShipmentStatusCode[] = [
  "DELIVERED",
  "RETURNED",
  "CANCELLED",
];

export type ShipmentStatusDetails = {
  /** Econt's own words. */
  econtStatus: string;
  totalPriceCents: number | null;
  senderDueCents: number | null;
  receiverDueCents: number | null;
  /** Set only when Econt reports the moment it was collected. */
  codCollectedCents: number | null;
  codCollectedAt: string | null;
  codPaidCents: number | null;
  codPaidAt: string | null;
  rejectOriginalPaySide: string | null;
  rejectReturnPaySide: string | null;
  deliveryAttempts: number | null;
  /** The waybill Econt issued for the way back. */
  returnShipment: {
    number: string;
    reason: string;
    pdfUrl: string | null;
    econtStatus: string | null;
    totalPriceCents: number | null;
    senderDueCents: number | null;
    receiverDueCents: number | null;
  } | null;
  events: { at: string | null; text: string; place: string }[];
};

const has = (value: string, pattern: RegExp) => pattern.test(value.toLowerCase());

export function shipmentStatusCode(status: EcontShipmentStatus): ShipmentStatusCode {
  const words = `${status.shortDeliveryStatus ?? ""} | ${status.shortDeliveryStatusEn ?? ""}`;
  const events = status.trackingEvents ?? [];
  const last = events.at(-1);
  const types = new Set(events.map((event) => event.destinationType ?? ""));
  const reasons = [
    ...(status.nextShipments ?? []).map((next) => next.reason ?? ""),
    ...events
      .filter((event) => event.destinationType === "failed_delivery")
      .map((event) => event.destinationDetails ?? ""),
  ].join(" | ");

  if (has(words, /анулиран|cancel/)) return "CANCELLED";
  if (has(words, /върната|returned to/) || types.has("returned_to_sender")) return "RETURNED";

  const returning =
    has(words, /връща се|is returning/) ||
    types.has("is_returning_to_sender") ||
    types.has("return") ||
    status.lastProcessedInstruction === "return";
  if (returning) {
    if (has(reasons, /непотърс|не е потърс|not taken|unclaimed/)) return "NOT_TAKEN";
    if (has(reasons, /отказ|reject|refus/)) return "REFUSED";
    return "RETURNING";
  }

  if (has(words, /доставена|delivered/) || types.has("client")) return "DELIVERED";
  if (has(words, /подготвена|очаква предаване|prepared|awaiting delivery to/)) return "CREATED";

  // „В офис“ means ready only when it is the office the customer chose.
  const atReceiverOffice =
    Boolean(status.receiverOfficeCode) && last?.officeCode === status.receiverOfficeCode;
  if (atReceiverOffice && has(words, /в офис|пристигнала в офис|in office|arrived in office/)) {
    return "READY_FOR_PICKUP";
  }
  if (last?.destinationType === "in_delivery_courier") return "OUT_FOR_DELIVERY";
  if (has(words, /приета в еконт|приета в офис|accepted in/)) return "ACCEPTED";
  if (has(words, /пътува|в куриер|офис|логистич|route|courier|office|hub/)) return "IN_TRANSIT";
  if (last?.destinationType === "prepared") return "CREATED";
  return "UNKNOWN";
}

export function isoTime(value: unknown): string | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function shipmentStatusDetails(
  status: EcontShipmentStatus,
  returned: EcontShipmentStatus | null,
): ShipmentStatusDetails {
  const next = status.nextShipments?.find((shipment) => shipment.shipmentNumber);
  const collectedAt = isoTime(status.cdCollectedTime);
  const paidAt = isoTime(status.cdPaidTime);

  return {
    econtStatus: status.shortDeliveryStatus || status.shortDeliveryStatusEn || "",
    totalPriceCents: eurCents(status.totalPrice, status.currency),
    senderDueCents: eurCents(status.senderDueAmount, status.currency),
    receiverDueCents: eurCents(status.receiverDueAmount, status.currency),
    // Econt answers 0 until the money is taken; the time is the confirmation.
    codCollectedCents: collectedAt
      ? eurCents(status.cdCollectedAmount, status.cdCollectedCurrency)
      : null,
    codCollectedAt: collectedAt,
    codPaidCents: paidAt ? eurCents(status.cdPaidAmount, status.cdPaidCurrency) : null,
    codPaidAt: paidAt,
    rejectOriginalPaySide: status.rejectOriginalParcelPaySide || null,
    rejectReturnPaySide: status.rejectReturnParcelPaySide || null,
    deliveryAttempts: status.deliveryAttemptCount ?? null,
    returnShipment: next?.shipmentNumber
      ? {
          number: String(next.shipmentNumber),
          reason: next.reason ?? "",
          pdfUrl: next.pdfURL ?? null,
          econtStatus: returned?.shortDeliveryStatus ?? null,
          totalPriceCents: eurCents(returned?.totalPrice, returned?.currency),
          senderDueCents: eurCents(returned?.senderDueAmount, returned?.currency),
          receiverDueCents: eurCents(returned?.receiverDueAmount, returned?.currency),
        }
      : null,
    events: (status.trackingEvents ?? []).slice(-12).map((event) => ({
      at: isoTime(event.time),
      text: event.destinationDetails ?? "",
      place: [event.cityName, event.officeName].filter(Boolean).join(", "),
    })),
  };
}
