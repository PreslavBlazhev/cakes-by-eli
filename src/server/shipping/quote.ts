import type { PricedLine, CartTotals } from "@/features/cart/pricing";
import { netLineCents } from "@/features/cart/pricing";
import { planParcels } from "@/features/shipping/packing";
import type { PlannedParcel, ShippingLine } from "@/features/shipping/packing";
import { SHIPPING_UNAVAILABLE_MESSAGE } from "@/features/shipping/types";
import type {
  ClientShippingResult,
  EcontMethod,
  ShippingFailureCode,
  StoredShippingQuote,
} from "@/features/shipping/types";
import { EcontError, econtEnvironment, isEcontOutage } from "@/lib/econt/client";
import { anyOfficeIn, findCity, findOffice } from "@/lib/econt/nomenclatures";
import { eurCents } from "@/lib/econt/money";
import { canQuoteCustomers } from "@/lib/econt/readiness";
import { labelOptions, shopMethods, APS_REVIEW_MESSAGE } from "@/lib/econt/settings";
import type { DeliveryKind, EcontSettings } from "@/lib/econt/settings";
import {
  acceptanceProblems,
  buildLabelRequest,
  sendLabel,
  senderFor,
} from "@/lib/econt/shipments";
import type { ShipmentOutcome } from "@/lib/econt/shipments";
import type { EcontLabelRequest } from "@/lib/econt/types";
import type { ServerPricingProduct } from "@/server/cart/data";

/**
 * Delivery prices for customers, always Econt's own: every parcel is sent to
 * LabelService.createLabel with `mode: "calculate"`, which creates nothing,
 * under the shop's account and therefore with its agreed discounts.
 *
 * No customer details are sent — Econt needs only the destination to price a
 * parcel, so the receiver is a placeholder.
 */

export type ShippingDestination = {
  cityId: number;
  officeCode?: string;
  quarter?: string;
  street?: string;
  streetNum?: string;
  other?: string;
};

export type ShippingQuoteResult =
  | { ok: true; quote: StoredShippingQuote }
  | { ok: false; code: ShippingFailureCode; message: string };

const KIND: Record<EcontMethod, DeliveryKind> = {
  ECONT_OFFICE: "office",
  ECONT_ADDRESS: "address",
  ECONT_APS: "aps",
};

const fail = (code: ShippingFailureCode, message: string) =>
  ({ ok: false, code, message }) as const;

export const PENDING_MESSAGE =
  "Цената за доставка се определя по тарифата на Еконт. Ще я потвърдим с Вас, преди да изпратим поръчката.";

/** Priced cart lines with what the parcel planner needs. */
export function shippingLines(
  lines: readonly PricedLine[],
  products: ReadonlyMap<string, ServerPricingProduct>,
  totals: Pick<CartTotals, "eligibleCents" | "discountCents">,
): ShippingLine[] {
  const net = netLineCents(lines, totals);
  const kg = (value: string | null) => (value === null ? null : Number(value));
  return lines.map((line, index) => {
    const product = products.get(line.productId)!;
    return {
      productId: line.productId,
      name: line.product.name,
      quantity: line.quantity,
      goodsCents: net[index],
      weightKg: kg(product.shipWeightKg),
      packExtraKg: kg(product.packExtraWeightKg),
      lengthCm: product.shipLengthCm,
      widthCm: product.shipWidthCm,
      heightCm: product.shipHeightCm,
      packageCount: product.packageCount,
      separately: product.shipSeparately,
      combinable: product.shipCombinable,
    };
  });
}

/* ------------------------------------------------------------------ *
 * Calculation cache
 * ------------------------------------------------------------------ */

const TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 400;
const cache = new Map<string, { outcome: ShipmentOutcome; expiresAt: number }>();
const inFlight = new Map<string, Promise<ShipmentOutcome>>();

export function clearShippingCache(): void {
  cache.clear();
}

/** The same question within ten minutes is not asked twice — except `fresh`. */
async function calculate(request: EcontLabelRequest, fresh: boolean) {
  const key = JSON.stringify(request);
  if (!fresh) {
    const hit = cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.outcome;
    const pending = inFlight.get(key);
    if (pending) return pending;
  }

  const started = sendLabel(request, "calculate")
    .then((outcome) => {
      cache.delete(key);
      while (cache.size >= MAX_ENTRIES) {
        const oldest = cache.keys().next();
        if (oldest.done) break;
        cache.delete(oldest.value);
      }
      cache.set(key, { outcome, expiresAt: Date.now() + TTL_MS });
      return outcome;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, started);
  return started;
}

/* ------------------------------------------------------------------ *
 * Quote
 * ------------------------------------------------------------------ */

type Receiver = {
  officeCode?: string;
  cityId?: number;
  cityName?: string;
  postCode?: string;
  quarter?: string;
  street?: string;
  streetNum?: string;
  other?: string;
};

/** Where to, checked against Econt's own lists. */
async function resolveReceiver(
  method: EcontMethod,
  destination: ShippingDestination,
): Promise<Receiver | ReturnType<typeof fail>> {
  const city = await findCity(destination.cityId);
  if (!city) return fail("INVALID_ADDRESS", "Моля, изберете населено място от списъка.");

  if (method === "ECONT_ADDRESS") {
    return {
      cityId: city.id,
      cityName: city.name,
      postCode: city.postCode,
      quarter: destination.quarter,
      street: destination.street,
      streetNum: destination.streetNum,
      other: destination.other,
    };
  }

  const automated = method === "ECONT_APS";
  const office = destination.officeCode
    ? await findOffice(destination.officeCode)
    : await anyOfficeIn(city.id, automated);
  if (!office || office.isAutomated !== automated || office.cityId !== city.id) {
    return fail(
      "NO_OFFICE",
      automated
        ? "В това населено място няма Еконтомат."
        : "В това населено място няма офис на Еконт.",
    );
  }
  return { officeCode: office.code };
}

async function quoteParcel(
  parcel: PlannedParcel,
  receiver: Receiver,
  method: EcontMethod,
  settings: EcontSettings,
  fresh: boolean,
): Promise<ShipmentOutcome> {
  const sender = senderFor(settings);
  const options = labelOptions(settings, KIND[method], econtEnvironment())!;
  const request = buildLabelRequest(
    {
      receiverName: "Клиент",
      receiverPhone: sender.ECONT_SENDER_PHONE!,
      ...receiver,
      packCount: parcel.packCount,
      weightKg: parcel.weightKg,
      lengthCm: parcel.lengthCm,
      widthCm: parcel.widthCm,
      heightCm: parcel.heightCm,
      description: "Десерти",
      codAmountEur:
        settings.quoteWithCod && parcel.goodsCents > 0 ? parcel.goodsCents / 100 : null,
    },
    { sender, options },
  );
  return calculate(request, fresh);
}

export async function quoteShipping(input: {
  method: EcontMethod;
  destination: ShippingDestination;
  lines: readonly ShippingLine[];
  settings: EcontSettings;
  /** Ask Econt again even if the same parcel was just priced. */
  fresh?: boolean;
}): Promise<ShippingQuoteResult> {
  const { method, settings, fresh = false } = input;
  const environment = econtEnvironment();

  const shop = shopMethods(settings, environment);
  if (!shop.methods.includes(method)) {
    return fail(
      "METHOD_UNAVAILABLE",
      method === "ECONT_APS" && shop.notes.ECONT_APS
        ? APS_REVIEW_MESSAGE
        : "Този начин на доставка не се предлага в момента.",
    );
  }
  if (!canQuoteCustomers(senderFor(settings))) {
    return fail("NOT_CONFIGURED", PENDING_MESSAGE);
  }

  const plan = planParcels(input.lines);
  if (!plan.ok) {
    if (plan.code === "INCOMPLETE_PRODUCT") {
      return fail("INCOMPLETE_PRODUCT", PENDING_MESSAGE);
    }
    return fail(
      "TOO_MANY_PARCELS",
      "Поръчката е твърде голяма за стандартна куриерска пратка. Моля, свържете се с нас, за да уточним доставката.",
    );
  }

  try {
    const receiver = await resolveReceiver(method, input.destination);
    if ("ok" in receiver) return receiver;

    const outcomes = await Promise.all(
      plan.parcels.map((parcel) =>
        quoteParcel(parcel, receiver, method, settings, fresh),
      ),
    );

    const problem = outcomes.flatMap((o) => acceptanceProblems(o, "calculate"))[0];
    if (problem) {
      console.error("Econt quote: услуга не е приета:", problem);
      return fail(
        "NOT_SUPPORTED",
        "Избраното място не поддържа услугите, с които изпращаме. Моля, изберете друг офис или начин на доставка.",
      );
    }

    const paidBy = settings.deliveryPayer;
    const services = new Map<string, StoredShippingQuote["services"][number]>();
    const parcels: StoredShippingQuote["parcels"] = [];
    let total = 0;

    for (const [index, outcome] of outcomes.entries()) {
      const cents =
        paidBy === "receiver" ? outcome.receiverDueCents : outcome.senderDueCents;
      // A missing, zero or unconvertible price is no price at all.
      if (cents === null || cents <= 0) {
        console.error("Econt quote: отговор без използваема цена", outcome.currency);
        return fail("API_UNAVAILABLE", SHIPPING_UNAVAILABLE_MESSAGE);
      }
      total += cents;
      parcels.push({ ...plan.parcels[index], priceCents: cents });
      for (const service of outcome.services) {
        const key = service.type || service.description;
        const entry = services.get(key) ?? {
          type: service.type,
          description: service.description,
          priceCents: 0,
        };
        entry.priceCents += eurCents(service.price, service.currency) ?? 0;
        services.set(key, entry);
      }
    }

    const codCents = plan.parcels.reduce((sum, parcel) => sum + parcel.goodsCents, 0);
    return {
      ok: true,
      quote: {
        status: "calculated",
        method,
        priceCents: total,
        currency: "EUR",
        paidBy,
        codCents: settings.quoteWithCod && codCents > 0 ? codCents : null,
        environment,
        calculatedAt: new Date().toISOString(),
        parcels,
        services: [...services.values()],
      },
    };
  } catch (error) {
    // Type and Econt's explanation only — the request holds an address.
    if (error instanceof EcontError) {
      console.error("Econt quote failed:", error.type, error.details);
    } else {
      console.error("Econt quote failed:", error);
    }
    if (isEcontOutage(error)) return fail("API_UNAVAILABLE", SHIPPING_UNAVAILABLE_MESSAGE);
    if (method === "ECONT_APS") {
      return fail(
        "NOT_SUPPORTED",
        "Тази поръчка не може да се изпрати до Еконтомат (размер или тегло). Моля, изберете офис или адрес.",
      );
    }
    return fail("API_UNAVAILABLE", SHIPPING_UNAVAILABLE_MESSAGE);
  }
}

/** A quote that could not be calculated but does not stop the order. */
export function pendingQuote(
  method: EcontMethod,
  reason: ShippingFailureCode,
  settings: EcontSettings,
  lines: readonly ShippingLine[],
): StoredShippingQuote {
  const plan = planParcels(lines);
  return {
    status: "pending",
    reason,
    method,
    priceCents: null,
    currency: "EUR",
    paidBy: settings.deliveryPayer,
    codCents: null,
    environment: econtEnvironment(),
    calculatedAt: new Date().toISOString(),
    parcels: plan.ok ? plan.parcels.map((p) => ({ ...p, priceCents: null })) : [],
    services: [],
  };
}

/** Failures that are about our own missing data, not about this order. */
export function isPendingFailure(code: ShippingFailureCode): boolean {
  return code === "INCOMPLETE_PRODUCT" || code === "NOT_CONFIGURED";
}

export function toClientShipping(result: ShippingQuoteResult): ClientShippingResult {
  if (!result.ok) return result;
  const { quote } = result;
  return {
    ok: true,
    priceCents: quote.paidBy === "receiver" ? quote.priceCents! : 0,
    paidBy: quote.paidBy,
    parcelCount: quote.parcels.length,
    includesCod: quote.codCents !== null,
  };
}
