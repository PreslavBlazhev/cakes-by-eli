import { econtSenderGaps, env } from "@/lib/env";
import { econtCall, EcontError } from "./client";
import { eurCents } from "./money";
import { resolveSender } from "./settings";
import type { EcontSettings, LabelOptions, SenderConfig } from "./settings";
import type {
  AppliedServices,
  EcontAddress,
  EcontReturnInstruction,
  EcontLabelRequest,
  EcontLabelResponse,
  EcontShipmentStatus,
  EcontShipmentType,
} from "./types";

/**
 * Shipment (waybill) operations.
 *
 * `mode` selects what Econt actually does:
 *   validate  — check the data, create nothing
 *   calculate — price the shipment, create nothing
 *   create    — issue a real waybill and return its number and label PDF
 */
export type LabelMode = "validate" | "calculate" | "create";

export type ShipmentInput = {
  receiverName: string;
  receiverPhone: string;
  receiverEmail?: string;

  /** Office delivery. */
  officeCode?: string;

  /** Address delivery. */
  cityId?: number;
  cityName?: string;
  postCode?: string;
  quarter?: string;
  street?: string;
  streetNum?: string;
  other?: string;

  packCount: number;
  weightKg: number;
  /** Outer size of the shipment — without it Econt prices by weight only. */
  lengthCm?: number | null;
  widthCm?: number | null;
  heightCm?: number | null;
  orderNumber?: string;
  description: string;
  shipmentType?: EcontShipmentType;
  keepUpright?: boolean;
  declaredValueEur?: number | null;
  /**
   * Cash on delivery for the goods, in EUR — separate from the delivery
   * charge. Omit (or 0) for a prepaid order.
   */
  codAmountEur?: number | null;
};

export type ShipmentOutcome = {
  shipmentNumber: string | null;
  pdfUrl: string | null;
  totalPriceCents: number | null;
  /** What Econt collects from each side for the delivery, in cents. */
  senderDueCents: number | null;
  receiverDueCents: number | null;
  currency: string | null;
  expectedDeliveryDate: Date | null;
  discountPercent: number | null;
  services: { type: string; description: string; price: number; currency: string }[];
  request: EcontLabelRequest;
  response: EcontLabelResponse;
};

/** Builds the sender block; without an explicit sender, from the environment. */
function senderBlocks(env: SenderConfig): Pick<
  EcontLabelRequest,
  "senderClient" | "senderAgent" | "senderAddress" | "senderOfficeCode"
> {
  const gaps = econtSenderGaps(env);
  if (gaps.length > 0) {
    throw new EcontError(gaps.join(" "), { type: "SenderNotConfigured" });
  }

  const senderClient = {
    name: env.ECONT_SENDER_NAME!,
    phones: [env.ECONT_SENDER_PHONE!],
  };

  const senderAgent = env.ECONT_SENDER_AGENT_NAME
    ? { name: env.ECONT_SENDER_AGENT_NAME, phones: [env.ECONT_SENDER_PHONE!] }
    : undefined;

  if (env.ECONT_SENDER_OFFICE_CODE) {
    return {
      senderClient,
      senderAgent,
      senderOfficeCode: env.ECONT_SENDER_OFFICE_CODE,
    };
  }

  const senderAddress: EcontAddress = {
    city: {
      id: env.ECONT_SENDER_CITY_ID,
      country: { code3: "BGR" },
      name: env.ECONT_SENDER_CITY_NAME,
      postCode: env.ECONT_SENDER_POST_CODE,
    },
    quarter: env.ECONT_SENDER_QUARTER,
    street: env.ECONT_SENDER_STREET,
    num: env.ECONT_SENDER_STREET_NUM,
    other: env.ECONT_SENDER_OTHER,
  };

  return { senderClient, senderAgent, senderAddress };
}

/** Printed on the waybill, because Econt has no „do not palletise“ field. */
export const NO_PALLETIZE_TEXT = "НЕ ПАЛЕТИЗИРАЙ";

export type LabelContext = { sender?: SenderConfig; options?: LabelOptions };

/** Where a refused parcel goes, and who pays, as Econt documents it. */
function returnInstruction(
  returns: NonNullable<LabelOptions["returns"]>,
  sender: Pick<EcontLabelRequest, "senderClient" | "senderAgent">,
): EcontReturnInstruction {
  const { place } = returns;
  const out: EcontReturnInstruction = { rejectAction: "return_to_sender" };
  if (returns.to !== "sender") {
    out.rejectReturnClient = sender.senderClient;
    if (sender.senderAgent) out.rejectReturnAgent = sender.senderAgent;
  }
  if (returns.to === "office") {
    out.rejectAction = "return_to_office";
    out.rejectReturnOfficeCode = place.officeCode;
  }
  if (returns.to === "address") {
    out.rejectAction = "return_to_address";
    out.rejectReturnAddress = {
      city: {
        id: place.cityId ?? undefined,
        country: { code3: "BGR" },
        name: place.cityName,
        postCode: place.postCode,
      },
      quarter: place.quarter || undefined,
      street: place.street || undefined,
      num: place.streetNum || undefined,
      other: place.other || undefined,
    };
  }
  if (returns.receiverPays) {
    out.rejectOriginalParcelPaySide = "receiver";
    out.rejectReturnParcelPaySide = "receiver";
  }
  // Both are separate decisions: a parcel nobody opened or nobody collected
  // is not a refusal after review.
  if (returns.withoutReview) out.executeIfRejectedWithoutReview = true;
  if (returns.notTakenDays) out.executeIfNotTaken = returns.notTakenDays;
  return out;
}

export function buildLabelRequest(
  input: ShipmentInput,
  { sender: senderConfig = env, options }: LabelContext = {},
): EcontLabelRequest {
  const sender = senderBlocks(senderConfig);
  const size = [input.lengthCm, input.widthCm, input.heightCm];
  const hasSize = size.every((side) => typeof side === "number" && side > 0);

  const receiverClient = {
    name: input.receiverName,
    phones: [input.receiverPhone],
    email: input.receiverEmail,
  };

  const base: EcontLabelRequest = {
    ...sender,
    receiverClient,
    packCount: Math.max(1, Math.round(input.packCount)),
    shipmentType: input.shipmentType ?? "PACK",
    weight: Math.max(0.1, Number(input.weightKg.toFixed(2))),
    shipmentDescription: (options?.noPalletize
      ? `${NO_PALLETIZE_TEXT} · ${input.description}`
      : input.description
    ).slice(0, 250),
    keepUpright: input.keepUpright ?? true,
    sizeUnder60cm: hasSize && size.every((side) => side! < 60),
  };
  // Exactly one side is named, so Econt bills the whole charge to it and the
  // response confirms it as that side's due amount. The customer pays unless
  // the delivery is already paid to the shop.
  if (options?.payer === "sender") base.paymentSenderMethod = "cash";
  else base.paymentReceiverMethod = "cash";

  if (input.orderNumber) base.orderNumber = input.orderNumber;
  if (hasSize) {
    base.shipmentDimensionsL = input.lengthCm!;
    base.shipmentDimensionsW = input.widthCm!;
    base.shipmentDimensionsH = input.heightCm!;
  }
  if (options?.review) {
    base.payAfterAccept = true;
    base.payAfterTest = false;
  }

  const instructions: NonNullable<EcontLabelRequest["instructions"]> = [];
  if (options?.returns) {
    instructions.push({
      type: "return",
      title: "При отказ",
      returnInstructionParams: returnInstruction(options.returns, sender),
    });
  }
  if (options?.noPalletize) {
    instructions.push({
      type: "take",
      title: "Не палетизирай",
      description: "Не палетизирай пратката.",
    });
  }
  if (instructions.length > 0) base.instructions = instructions;

  if (input.officeCode) {
    base.receiverOfficeCode = input.officeCode;
  } else {
    base.receiverAddress = {
      city: {
        id: input.cityId,
        country: { code3: "BGR" },
        name: input.cityName,
        postCode: input.postCode,
      },
      quarter: input.quarter || undefined,
      street: input.street || undefined,
      num: input.streetNum || undefined,
      other: input.other || undefined,
    };
  }

  const services: NonNullable<EcontLabelRequest["services"]> = {};
  if (input.declaredValueEur && input.declaredValueEur > 0) {
    services.declaredValueAmount = input.declaredValueEur;
    services.declaredValueCurrency = "EUR";
  }
  if (input.codAmountEur && input.codAmountEur > 0) {
    services.cdAmount = input.codAmountEur;
    services.cdType = "get";
    services.cdCurrency = "EUR";
  }
  if (options?.sms) services.smsNotification = true;
  if (Object.keys(services).length > 0) base.services = services;

  return base;
}

export async function submitLabel(
  input: ShipmentInput,
  mode: LabelMode,
  context: LabelContext = {},
): Promise<ShipmentOutcome> {
  return sendLabel(buildLabelRequest(input, context), mode);
}

/** Sends an already built request — `calculate` and `validate` create nothing. */
export async function sendLabel(
  request: EcontLabelRequest,
  mode: LabelMode,
): Promise<ShipmentOutcome> {
  const response = await econtCall<EcontLabelResponse>(
    "Shipments/LabelService.createLabel",
    { label: request, mode },
    { timeoutMs: mode === "create" ? 45_000 : 15_000 },
  );

  const label = response.label ?? {};
  const cents = (value: number | null | undefined) => eurCents(value, label.currency);

  return {
    shipmentNumber: label.shipmentNumber || null,
    pdfUrl: label.pdfURL || null,
    totalPriceCents: cents(label.totalPrice),
    senderDueCents: cents(label.senderDueAmount),
    receiverDueCents: cents(label.receiverDueAmount),
    currency: label.currency ?? null,
    expectedDeliveryDate: label.expectedDeliveryDate
      ? new Date(label.expectedDeliveryDate)
      : null,
    discountPercent: label.discountPercent ?? null,
    services: (label.services ?? []).map((service) => ({
      type: service.type ?? "",
      description: service.description ?? "",
      price: service.price ?? 0,
      currency: service.currency ?? "EUR",
    })),
    request,
    response,
  };
}

/** Prices a shipment without creating anything. */
export function calculateShipment(input: ShipmentInput, context?: LabelContext) {
  return submitLabel(input, "calculate", context);
}

/** Checks the data without creating anything. */
export function validateShipment(input: ShipmentInput, context?: LabelContext) {
  return submitLabel(input, "validate", context);
}

/** Issues a real waybill. */
export function createShipment(input: ShipmentInput, context?: LabelContext) {
  return submitLabel(input, "create", context);
}

/**
 * Services that were asked for and Econt did not take.
 *
 * Econt drops some of them without an error — a parcel locker silently loses
 * review and the refusal terms — so every answer is compared with the request.
 * `calculate` does not echo the refusal terms; only validate and create do.
 */
export function acceptanceProblems(outcome: ShipmentOutcome, mode: LabelMode): string[] {
  const { request, response } = outcome;
  const problems: string[] = [];

  if (
    request.services?.smsNotification &&
    !outcome.services.some((service) => service.type === "SMS_NOTIFICATION")
  ) {
    problems.push("Еконт не прие услугата „SMS известяване“ за тази пратка.");
  }
  if (request.payAfterAccept && response.payAfterAcceptIgnored) {
    problems.push(`Еконт не прие „Преглед“: ${response.payAfterAcceptIgnored}`);
  }
  const terms = request.instructions?.find((i) => i.type === "return")?.returnInstructionParams;
  if (mode !== "calculate" && terms?.rejectOriginalParcelPaySide) {
    const label = response.label;
    if (
      label?.rejectOriginalParcelPaySide !== terms.rejectOriginalParcelPaySide ||
      label?.rejectReturnParcelPaySide !== terms.rejectReturnParcelPaySide
    ) {
      problems.push(
        "Еконт не потвърди, че получателят плаща доставката в двете посоки при отказ.",
      );
    }
  }
  return problems;
}

/** What to keep on the order about an issued waybill. */
export function appliedServices(outcome: ShipmentOutcome): AppliedServices {
  const { request, response } = outcome;
  const terms = request.instructions?.find((i) => i.type === "return")?.returnInstructionParams;
  return {
    sms: outcome.services.some((service) => service.type === "SMS_NOTIFICATION"),
    review: Boolean(request.payAfterAccept) && !response.payAfterAcceptIgnored,
    noPalletizeRequested: request.shipmentDescription.startsWith(NO_PALLETIZE_TEXT),
    payer: request.paymentSenderMethod ? "sender" : "receiver",
    rejectOriginalPaySide: response.label?.rejectOriginalParcelPaySide || null,
    rejectReturnPaySide: response.label?.rejectReturnParcelPaySide || null,
    rejectWithoutReview: Boolean(terms?.executeIfRejectedWithoutReview),
    returnIfNotTakenDays: terms?.executeIfNotTaken ?? null,
    returnTo:
      terms?.rejectAction === "return_to_office"
        ? "office"
        : terms?.rejectAction === "return_to_address"
          ? "address"
          : "sender",
    services: outcome.services.map((service) => ({
      type: service.type,
      description: service.description,
      priceCents: eurCents(service.price, service.currency),
    })),
    warnings: [
      response.label?.warnings,
      response.delayedDeliveryWarning,
      response.delayedRequestWarning,
    ].filter((warning): warning is string => Boolean(warning?.trim())),
  };
}

export function senderFor(settings: EcontSettings): SenderConfig {
  return resolveSender(settings, env);
}

export async function getShipmentStatuses(
  shipmentNumbers: string[],
): Promise<EcontShipmentStatus[]> {
  const response = await econtCall<{
    shipmentStatuses?: { status?: EcontShipmentStatus; error?: unknown }[];
  }>("Shipments/ShipmentService.getShipmentStatuses", { shipmentNumbers });

  return (response.shipmentStatuses ?? [])
    .map((entry) => entry.status)
    .filter((status): status is EcontShipmentStatus => Boolean(status));
}

export async function deleteShipments(
  shipmentNumbers: string[],
): Promise<void> {
  await econtCall("Shipments/LabelService.deleteLabels", { shipmentNumbers });
}

/** The statuses that were found, by number. */
export async function shipmentStatusMap(
  shipmentNumbers: string[],
): Promise<Map<string, EcontShipmentStatus>> {
  const out = new Map<string, EcontShipmentStatus>();
  if (shipmentNumbers.length === 0) return out;
  for (const status of await getShipmentStatuses(shipmentNumbers)) {
    if (status.shipmentNumber) out.set(String(status.shipmentNumber), status);
  }
  return out;
}

/**
 * Checks an address against Econt's streets and quarters. Throws an
 * EcontError with Econt's explanation when it does not exist.
 */
export async function validateAddress(address: EcontAddress): Promise<void> {
  await econtCall("Nomenclatures/AddressService.validateAddress", { address }, {
    timeoutMs: 15_000,
  });
}

/** Names of the client profiles behind the credentials — the cheapest real call. */
export async function clientProfileNames(): Promise<string[]> {
  const response = await econtCall<{ profiles?: { client?: { name?: string } }[] }>(
    "Profile/ProfileService.getClientProfiles",
    {},
    { timeoutMs: 15_000 },
  );
  return (response.profiles ?? [])
    .map((profile) => profile.client?.name ?? "")
    .filter(Boolean);
}

/** Direct link to the public tracking page. */
export function trackingUrl(shipmentNumber: string): string {
  return `https://www.econt.com/services/track-shipment/${encodeURIComponent(shipmentNumber)}`;
}
