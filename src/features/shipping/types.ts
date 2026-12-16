import type { PlannedParcel } from "./packing";

/** The three ways Econt can deliver, as stored in `orders.fulfillment_method`. */
export const ECONT_METHODS = ["ECONT_OFFICE", "ECONT_ADDRESS", "ECONT_APS"] as const;
export type EcontMethod = (typeof ECONT_METHODS)[number];

export function isEcontMethod(value: unknown): value is EcontMethod {
  return ECONT_METHODS.includes(value as EcontMethod);
}

/** Why there is no price. Never turned into a price of 0. */
export type ShippingFailureCode =
  /** Weight or packed size missing on a product. */
  | "INCOMPLETE_PRODUCT"
  /** No Econt account, sender, or a demo account on the live site. */
  | "NOT_CONFIGURED"
  | "API_UNAVAILABLE"
  | "METHOD_UNAVAILABLE"
  | "NO_OFFICE"
  | "NOT_SUPPORTED"
  | "INVALID_ADDRESS"
  | "TOO_MANY_PARCELS";

export const SHIPPING_UNAVAILABLE_MESSAGE =
  "В момента не можем да изчислим цената за доставка. Моля, опитайте отново.";

/** What the browser gets: no sender, account or request details. */
export type ClientShippingResult =
  | {
      ok: true;
      /** What the customer pays for delivery; 0 only when the shop pays it. */
      priceCents: number;
      paidBy: "receiver" | "sender";
      parcelCount: number;
      /** The price includes Econt's fee for cash on delivery. */
      includesCod: boolean;
    }
  | { ok: false; code: ShippingFailureCode; message: string };

/** Kept on the order: what was priced, when and with which services. */
export type StoredShippingQuote = {
  status: "calculated" | "pending";
  /** For "pending": why Econt could not price it. */
  reason?: ShippingFailureCode;
  method: EcontMethod;
  priceCents: number | null;
  currency: "EUR";
  paidBy: "receiver" | "sender";
  /** Goods amount used for the cash-on-delivery fee; null = not included. */
  codCents: number | null;
  environment: string;
  calculatedAt: string;
  parcels: (PlannedParcel & { priceCents: number | null })[];
  services: { type: string; description: string; priceCents: number }[];
};
