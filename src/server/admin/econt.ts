"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, lt } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/db/client";
import { econtLabelLocks, econtShipments, orders } from "@/db/schema";
import { EcontError, econtEnvironment, isEcontOutcomeUnknown } from "@/lib/econt/client";
import { eurCents } from "@/lib/econt/money";
import { clearNomenclatureCache, findOffice } from "@/lib/econt/nomenclatures";
import { econtReadiness } from "@/lib/econt/readiness";
import { labelOptions } from "@/lib/econt/settings";
import {
  acceptanceProblems,
  appliedServices,
  calculateShipment,
  createShipment,
  senderFor,
  shipmentStatusMap,
  validateShipment,
} from "@/lib/econt/shipments";
import type { LabelContext, ShipmentInput } from "@/lib/econt/shipments";
import {
  SHIPMENT_STATUS_LABELS,
  shipmentStatusCode,
  shipmentStatusDetails,
} from "@/lib/econt/status";
import { isBgMobile } from "@/lib/validation";
import { getEcontSettings } from "@/server/queries/econt-settings";
import { requireAdmin } from "@/server/auth/session";
import { describeError, FAIL, OK } from "./types";
import type { ActionResult } from "./types";

const idSchema = z.uuid();

const shipmentFormSchema = z.object({
  orderId: idSchema,
  receiverName: z.string().trim().min(2).max(80),
  receiverPhone: z.string().trim().min(6).max(24),
  receiverEmail: z.string().trim().max(160).optional().default(""),
  deliveryTo: z.enum(["office", "address", "aps"]),
  /** Which of the order's planned parcels this is. */
  parcelIndex: z.coerce.number().int().min(0).max(49).default(0),
  /** Who pays Econt: the customer on delivery, or the shop. */
  deliveryPayer: z.enum(["receiver", "sender"]),
  /** The total the owner saw; an issued waybill must cost the same. */
  quotedTotalCents: z.coerce.number().int().min(0).optional(),
  officeCode: z.string().trim().max(20).optional().default(""),
  cityId: z.coerce.number().int().positive().optional(),
  cityName: z.string().trim().max(80).optional().default(""),
  postCode: z.string().trim().max(12).optional().default(""),
  quarter: z.string().trim().max(120).optional().default(""),
  street: z.string().trim().max(120).optional().default(""),
  streetNum: z.string().trim().max(20).optional().default(""),
  other: z.string().trim().max(240).optional().default(""),
  packCount: z.coerce.number().int().min(1).max(50),
  weightKg: z.coerce.number().min(0.05).max(50, "До 50 кг. По-тежка пратка се разделя."),
  lengthCm: z.coerce.number().int().min(1, "Въведете дължина.").max(300),
  widthCm: z.coerce.number().int().min(1, "Въведете ширина.").max(300),
  heightCm: z.coerce.number().int().min(1, "Въведете височина.").max(300),
  description: z.string().trim().min(1).max(250),
  keepUpright: z.coerce.boolean().optional().default(true),
  declaredValueEur: z.coerce.number().min(0).max(100000).optional(),
  /**
   * No default on purpose: the owner decides per order whether the customer
   * already paid for the dessert or pays it to the courier.
   */
  paymentMode: z.enum(["cod", "prepaid"], {
    message: "Изберете дали има наложен платеж.",
  }),
  codAmountEur: z.coerce.number().min(0).max(100000).optional(),
  codConfirmed: z.coerce.boolean().optional().default(false),
  confirmDuplicate: z.coerce.boolean().optional().default(false),
  /** How many active waybills the owner saw when the form was opened. */
  knownShipments: z.coerce.number().int().min(0).default(0),
}).superRefine((values, ctx) => {
  if (values.deliveryTo !== "address" && !values.officeCode) {
    ctx.addIssue({ code: "custom", path: ["officeCode"], message: "Въведете код на офис." });
  }
  if (values.deliveryTo === "address") {
    if (!values.cityId) {
      ctx.addIssue({ code: "custom", path: ["cityId"], message: "Изберете населено място от номенклатурата." });
    }
    if (!values.street && !values.quarter && !values.other) {
      ctx.addIssue({ code: "custom", path: ["street"], message: "Въведете улица или квартал." });
    }
  }
  if (values.paymentMode === "cod" && !(values.codAmountEur && values.codAmountEur > 0)) {
    ctx.addIssue({
      code: "custom",
      path: ["codAmountEur"],
      message: "Въведете точната сума на наложения платеж.",
    });
  }
});

type ShipmentForm = z.infer<typeof shipmentFormSchema>;

/** Cash on delivery the form asks for, in EUR, or null for a prepaid order. */
function codAmountOf(values: ShipmentForm): number | null {
  return values.paymentMode === "cod" && values.codAmountEur
    ? Math.round(values.codAmountEur * 100) / 100
    : null;
}

/** Longer than a creation can take: whatever held the lock is gone. */
const STALE_LOCK_MS = 2 * 60 * 1000;

const UNKNOWN_OUTCOME =
  "Няма отговор от Еконт дали товарителницата е създадена. Проверете в e-Econt, преди да опитате отново.";

/**
 * Claims one parcel of an order for issuing. The unique row turns a double
 * click, two tabs or two servers into a single request to Econt.
 */
async function claimParcel(orderId: string, parcelIndex: number): Promise<string | null> {
  const [claimed] = await db
    .insert(econtLabelLocks)
    .values({ orderId, parcelIndex })
    .onConflictDoNothing()
    .returning({ id: econtLabelLocks.id });
  return claimed?.id ?? null;
}

async function parcelClaimMessage(orderId: string, parcelIndex: number): Promise<string> {
  const mine = and(
    eq(econtLabelLocks.orderId, orderId),
    eq(econtLabelLocks.parcelIndex, parcelIndex),
  );
  // A server restart in the middle of a creation: the outcome is not known.
  await db
    .update(econtLabelLocks)
    .set({ state: "UNKNOWN" })
    .where(and(mine, lt(econtLabelLocks.createdAt, new Date(Date.now() - STALE_LOCK_MS))));
  const [lock] = await db.select().from(econtLabelLocks).where(mine).limit(1);
  return lock?.state === "UNKNOWN"
    ? UNKNOWN_OUTCOME
    : "За тази пратка вече се създава товарителница. Изчакайте резултата.";
}

async function econtOrder(orderId: string) {
  const rows = await db
    .select({
      fulfillmentMethod: orders.fulfillmentMethod,
      orderNumber: orders.orderNumber,
      priceCents: orders.estimatedPriceCents,
      shippingQuoteCents: orders.shippingQuoteCents,
      shippingQuote: orders.shippingQuote,
    })
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  return rows[0] ?? null;
}

function toShipmentInput(values: ShipmentForm, orderNumber: string): ShipmentInput {
  return {
    receiverName: values.receiverName,
    receiverPhone: values.receiverPhone,
    receiverEmail: values.receiverEmail || undefined,
    officeCode: values.deliveryTo === "address" ? undefined : values.officeCode,
    cityId: values.deliveryTo === "address" ? values.cityId : undefined,
    cityName: values.deliveryTo === "address" ? values.cityName : undefined,
    postCode: values.deliveryTo === "address" ? values.postCode : undefined,
    quarter: values.deliveryTo === "address" ? values.quarter : undefined,
    street: values.deliveryTo === "address" ? values.street : undefined,
    streetNum: values.deliveryTo === "address" ? values.streetNum : undefined,
    other: values.deliveryTo === "address" ? values.other : undefined,
    packCount: values.packCount,
    weightKg: values.weightKg,
    lengthCm: values.lengthCm,
    widthCm: values.widthCm,
    heightCm: values.heightCm,
    orderNumber,
    description: values.description,
    keepUpright: values.keepUpright,
    declaredValueEur: values.declaredValueEur ?? null,
    codAmountEur: codAmountOf(values),
  };
}

function parseForm(formData: FormData) {
  const raw = Object.fromEntries(formData);
  return shipmentFormSchema.safeParse({
    ...raw,
    paymentMode: raw.paymentMode || undefined,
    quotedTotalCents: raw.quotedTotalCents || undefined,
    keepUpright: formData.get("keepUpright") === "on",
    codConfirmed: formData.get("codConfirmed") === "on",
    confirmDuplicate: formData.get("confirmDuplicate") === "on",
    cityId: raw.cityId ? Number(raw.cityId) : undefined,
    declaredValueEur: raw.declaredValueEur ? Number(raw.declaredValueEur) : undefined,
    codAmountEur: raw.codAmountEur ? Number(raw.codAmountEur) : undefined,
  });
}

function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) out[issue.path.join(".")] = issue.message;
  return out;
}

export type EcontQuote = {
  totalPriceCents: number | null;
  senderDueCents: number | null;
  receiverDueCents: number | null;
  codAmountCents: number | null;
  currency: string;
  expectedDeliveryDate: string | null;
  discountPercent: number | null;
  services: { description: string; price: number; currency: string }[];
};

export type QuoteResult =
  | { ok: true; message: string; quote: EcontQuote }
  | { ok: false; message: string; fieldErrors?: Record<string, string> };

/** Common gatekeeping for both calculating and creating. */
async function prepare(
  formData: FormData,
): Promise<
  | {
      ok: true;
      values: ShipmentForm;
      input: ShipmentInput;
      context: LabelContext;
      /** The whole order travels in this one parcel. */
      onlyParcel: boolean;
    }
  | { ok: false; result: Extract<ActionResult, { ok: false }> }
> {
  const settings = await getEcontSettings();
  const sender = senderFor(settings);
  const readiness = await econtReadiness(sender);
  if (!readiness.ready) {
    return { ok: false, result: FAIL(readiness.problems.join(" ")) };
  }

  const parsed = parseForm(formData);
  if (!parsed.success) {
    return {
      ok: false,
      result: FAIL(
        "Моля, попълнете задължителните полета.",
        fieldErrorsFrom(parsed.error),
      ),
    };
  }

  const order = await econtOrder(parsed.data.orderId);
  if (!order) {
    return { ok: false, result: FAIL("Поръчката не е намерена.") };
  }
  if (order.fulfillmentMethod === "PICKUP") {
    return {
      ok: false,
      result: FAIL(
        "Тази поръчка е за вземане от сладкарницата — товарителница не се създава.",
      ),
    };
  }

  const values = parsed.data;
  if (values.deliveryTo !== "address") {
    const office = await findOffice(values.officeCode);
    const automated = values.deliveryTo === "aps";
    if (!office || office.isAutomated !== automated) {
      const message = automated
        ? "Няма Еконтомат с този код."
        : "Няма офис на Еконт с този код. Ако е Еконтомат, изберете „Еконтомат“.";
      return { ok: false, result: FAIL(message, { officeCode: message }) };
    }
  }
  if (settings.smsNotification && !isBgMobile(values.receiverPhone)) {
    const message = "За SMS известяване е нужен валиден мобилен номер на получателя.";
    return { ok: false, result: FAIL(message, { receiverPhone: message }) };
  }

  // Goods and delivery are collected separately; adding one to the other
  // would charge the customer twice.
  const cod = codAmountOf(values);
  if (
    cod !== null &&
    values.deliveryPayer === "receiver" &&
    order.priceCents !== null &&
    order.shippingQuoteCents &&
    Math.round(cod * 100) === order.priceCents + order.shippingQuoteCents
  ) {
    const message =
      "Сумата включва и доставката, а Еконт я събира отделно. Въведете само сумата за продуктите.";
    return { ok: false, result: FAIL(message, { codAmountEur: message }) };
  }

  const options = labelOptions(
    settings,
    values.deliveryTo,
    econtEnvironment(),
    values.deliveryPayer,
  );
  if (!options) {
    return {
      ok: false,
      result: FAIL(
        "Еконтомат не поддържа преглед и условия при отказ, а те са включени в „Настройки → Еконт“. " +
          "Изберете офис или адрес, или разрешете там изключението за Еконтомат.",
      ),
    };
  }

  return {
    ok: true,
    values,
    input: toShipmentInput(values, order.orderNumber),
    context: { sender, options },
    onlyParcel: (order.shippingQuote?.parcels.length ?? 1) <= 1,
  };
}

/** Prices the shipment through Econt without creating anything. */
export async function calculateEcontShipment(
  formData: FormData,
): Promise<QuoteResult> {
  try {
    await requireAdmin();

    const prepared = await prepare(formData);
    if (!prepared.ok) return prepared.result;

    const outcome = await calculateShipment(prepared.input, prepared.context);
    const problems = acceptanceProblems(outcome, "calculate");
    if (problems.length > 0) return FAIL(problems.join(" "));
    if (!outcome.totalPriceCents) return FAIL("Еконт не върна цена за тази пратка.");
    const cod = codAmountOf(prepared.values);

    return {
      ok: true,
      message: "Цената е изчислена от Еконт. Прегледайте я преди създаване.",
      quote: {
        totalPriceCents: outcome.totalPriceCents,
        senderDueCents: outcome.senderDueCents,
        receiverDueCents: outcome.receiverDueCents,
        codAmountCents: cod === null ? null : Math.round(cod * 100),
        currency: outcome.currency ?? "EUR",
        expectedDeliveryDate: outcome.expectedDeliveryDate?.toISOString() ?? null,
        discountPercent: outcome.discountPercent,
        services: outcome.services,
      },
    };
  } catch (error) {
    console.error("calculateEcontShipment:", error);
    return FAIL(econtMessage(error));
  }
}

/**
 * Issues a real waybill.
 *
 * The customer pays for delivery. Cash on delivery is only added when the
 * owner chose it and confirmed the exact amount. A second shipment for the
 * same order needs an explicit confirmation, and concurrent submissions for
 * one order are refused — a duplicate here costs real money.
 */
export async function createEcontShipment(
  formData: FormData,
): Promise<ActionResult> {
  let lockId: string | null = null;
  /** Set from the moment Econt may have issued something we have not saved. */
  let outcomeUnknown = false;
  try {
    const admin = await requireAdmin();

    const prepared = await prepare(formData);
    if (!prepared.ok) return prepared.result;
    const { values, input, context, onlyParcel } = prepared;

    if (values.paymentMode === "cod" && !values.codConfirmed) {
      return FAIL("Потвърдете точната сума на наложения платеж.", {
        codConfirmed: "Потвърдете сумата.",
      });
    }

    lockId = await claimParcel(values.orderId, values.parcelIndex);
    if (!lockId) {
      return FAIL(await parcelClaimMessage(values.orderId, values.parcelIndex));
    }

    const existing = await db
      .select({ shipmentNumber: econtShipments.shipmentNumber })
      .from(econtShipments)
      .where(
        and(
          eq(econtShipments.orderId, values.orderId),
          eq(econtShipments.parcelIndex, values.parcelIndex),
          isNull(econtShipments.voidedAt),
        ),
      );

    // A confirmation covers exactly the waybills the owner saw. Anything
    // created since (another tab, a repeated submit) is refused, not repeated.
    if (existing.length > values.knownShipments) {
      return FAIL(
        "Междувременно за тази пратка е създадена товарителница. " +
          "Презаредете страницата и проверете, преди да създадете нова.",
      );
    }

    if (existing.length > 0 && !values.confirmDuplicate) {
      return FAIL(
        `За тази пратка вече има товарителница ${existing[0].shipmentNumber}. ` +
          "Отметнете потвърждението, ако наистина искате втора.",
      );
    }

    const cod = codAmountOf(values);

    // Checked by Econt first: the address, that every service is accepted,
    // and that the price is still the one the owner saw. Creates nothing.
    const checked = await validateShipment(input, context);
    const refused = acceptanceProblems(checked, "validate");
    if (refused.length > 0) {
      return FAIL(`Товарителницата не е създадена. ${refused.join(" ")}`);
    }
    if (
      values.quotedTotalCents === undefined ||
      checked.totalPriceCents !== values.quotedTotalCents
    ) {
      return FAIL("Цената от Еконт вече е различна. Изчислете я отново и я прегледайте.");
    }

    outcomeUnknown = true;
    let outcome;
    try {
      outcome = await createShipment(input, context);
    } catch (error) {
      outcomeUnknown = isEcontOutcomeUnknown(error);
      if (outcomeUnknown) {
        console.error("createEcontShipment: неясен изход", (error as EcontError).type);
        revalidatePath(`/admin/orders/${values.orderId}`);
        return FAIL(UNKNOWN_OUTCOME);
      }
      throw error;
    }

    if (!outcome.shipmentNumber) {
      return FAIL(UNKNOWN_OUTCOME);
    }
    console.info("Econt: създадена товарителница", outcome.shipmentNumber);

    await db.transaction(async (tx) => {
      await tx.insert(econtShipments).values({
        orderId: values.orderId,
        shipmentNumber: outcome.shipmentNumber!,
        pdfUrl: outcome.pdfUrl,
        totalPriceCents: outcome.totalPriceCents,
        codAmountCents: cod === null ? null : Math.round(cod * 100),
        senderDueCents: outcome.senderDueCents,
        receiverDueCents: outcome.receiverDueCents,
        currency: outcome.currency,
        expectedDeliveryDate: outcome.expectedDeliveryDate,
        environment: econtEnvironment(),
        parcelIndex: values.parcelIndex,
        appliedServices: appliedServices(outcome),
        statusCode: "CREATED",
        requestPayload: outcome.request,
        responsePayload: outcome.response,
        createdBy: admin.id,
      });

      await tx
        .update(orders)
        .set({
          ...(onlyParcel
            ? {
                shippingWeightKg: values.weightKg.toFixed(2),
                shippingLengthCm: values.lengthCm,
                shippingWidthCm: values.widthCm,
                shippingHeightCm: values.heightCm,
                packageCount: values.packCount,
              }
            : {}),
          shippingDescription: values.description,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, values.orderId));
    });
    outcomeUnknown = false;

    revalidatePath(`/admin/orders/${values.orderId}`);
    const notes = acceptanceProblems(outcome, "create");
    return OK(
      `Товарителница ${outcome.shipmentNumber} е създадена.${notes.length > 0 ? ` Внимание: ${notes.join(" ")}` : ""}`,
    );
  } catch (error) {
    console.error("createEcontShipment:", error);
    // Never mark an order as shipped on failure — surface the reason instead.
    if (outcomeUnknown) return FAIL(UNKNOWN_OUTCOME);
    return FAIL(`Товарителницата не беше създадена. ${econtMessage(error)}`);
  } finally {
    if (lockId) {
      const mine = eq(econtLabelLocks.id, lockId);
      try {
        if (outcomeUnknown) {
          await db.update(econtLabelLocks).set({ state: "UNKNOWN" }).where(mine);
        } else {
          await db.delete(econtLabelLocks).where(mine);
        }
      } catch (error) {
        // The row stays and turns UNKNOWN by age: blocked is the safe side.
        console.error("econt label lock:", error);
      }
    }
  }
}

const lockSchema = z.object({
  orderId: idSchema,
  parcelIndex: z.coerce.number().int().min(0).max(49),
});

/** The owner has looked in e-Econt and there is no such waybill. */
export async function releaseEcontLock(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdmin();
    const parsed = lockSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return FAIL("Невалидна поръчка.");
    const { orderId, parcelIndex } = parsed.data;
    await db
      .delete(econtLabelLocks)
      .where(
        and(
          eq(econtLabelLocks.orderId, orderId),
          eq(econtLabelLocks.parcelIndex, parcelIndex),
          eq(econtLabelLocks.state, "UNKNOWN"),
        ),
      );
    revalidatePath(`/admin/orders/${orderId}`);
    return OK("Можете да създадете товарителницата отново.");
  } catch (error) {
    console.error("releaseEcontLock:", error);
    return FAIL(describeError(error));
  }
}

/** Records a waybill that exists at Econt but whose answer never arrived. */
export async function importEcontShipment(formData: FormData): Promise<ActionResult> {
  try {
    const admin = await requireAdmin();
    const parsed = lockSchema
      .extend({ shipmentNumber: z.string().trim().regex(/^\d{8,20}$/) })
      .safeParse(Object.fromEntries(formData));
    if (!parsed.success) {
      return FAIL("Въведете номера на товарителницата — само цифри.", {
        shipmentNumber: "Само цифри.",
      });
    }
    const { orderId, parcelIndex, shipmentNumber } = parsed.data;

    const status = (await shipmentStatusMap([shipmentNumber])).get(shipmentNumber);
    if (!status) return FAIL("Еконт не намира товарителница с този номер.");

    await db.transaction(async (tx) => {
      await tx.insert(econtShipments).values({
        orderId,
        shipmentNumber,
        parcelIndex,
        pdfUrl: status.pdfURL ?? null,
        totalPriceCents: eurCents(status.totalPrice, status.currency),
        senderDueCents: eurCents(status.senderDueAmount, status.currency),
        receiverDueCents: eurCents(status.receiverDueAmount, status.currency),
        currency: "EUR",
        environment: econtEnvironment(),
        trackingStatus: status.shortDeliveryStatus ?? null,
        trackingUpdatedAt: new Date(),
        statusCode: shipmentStatusCode(status),
        statusDetails: shipmentStatusDetails(status, null),
        createdBy: admin.id,
      });
      await tx
        .delete(econtLabelLocks)
        .where(
          and(
            eq(econtLabelLocks.orderId, orderId),
            eq(econtLabelLocks.parcelIndex, parcelIndex),
          ),
        );
    });
    revalidatePath(`/admin/orders/${orderId}`);
    return OK(`Товарителница ${shipmentNumber} е добавена към поръчката.`);
  } catch (error) {
    console.error("importEcontShipment:", error);
    return FAIL(
      /unique|duplicate/i.test(String((error as { cause?: unknown })?.cause ?? error))
        ? "Тази товарителница вече е записана."
        : econtMessage(error),
    );
  }
}

export async function refreshEcontStatus(
  formData: FormData,
): Promise<ActionResult> {
  try {
    await requireAdmin();

    const shipmentId = idSchema.safeParse(formData.get("shipmentId"));
    if (!shipmentId.success) return FAIL("Невалидна товарителница.");

    const rows = await db
      .select()
      .from(econtShipments)
      .where(eq(econtShipments.id, shipmentId.data))
      .limit(1);

    const shipment = rows[0];
    if (!shipment) return FAIL("Товарителницата не е намерена.");

    const status = (await shipmentStatusMap([shipment.shipmentNumber])).get(
      shipment.shipmentNumber,
    );
    // No answer is not a status: what was known before stays.
    if (!status) return FAIL("Еконт не върна информация за тази товарителница.");

    // The way back has its own waybill, with its own price and payer.
    const nextNumber = status.nextShipments?.find((next) => next.shipmentNumber)?.shipmentNumber;
    const returned = nextNumber
      ? ((await shipmentStatusMap([String(nextNumber)])).get(String(nextNumber)) ?? null)
      : null;

    const code = shipmentStatusCode(status);
    const details = shipmentStatusDetails(status, returned);

    // Only the shipment is updated. The order's own status and payments stay
    // the owner's decision.
    await db
      .update(econtShipments)
      .set({
        trackingStatus: details.econtStatus || null,
        trackingUpdatedAt: new Date(),
        statusCode: code,
        statusDetails: details,
        returnShipmentNumber:
          details.returnShipment?.number ?? shipment.returnShipmentNumber,
      })
      .where(eq(econtShipments.id, shipment.id));

    revalidatePath(`/admin/orders/${shipment.orderId}`);
    return OK(`Статус: ${SHIPMENT_STATUS_LABELS[code]}`);
  } catch (error) {
    console.error("refreshEcontStatus:", error);
    return FAIL(econtMessage(error));
  }
}

/** Marks a shipment as void locally — does not cancel it at Econt. */
export async function voidEcontShipmentRecord(
  formData: FormData,
): Promise<ActionResult> {
  try {
    await requireAdmin();

    const shipmentId = idSchema.safeParse(formData.get("shipmentId"));
    if (!shipmentId.success) return FAIL("Невалидна товарителница.");

    const rows = await db
      .select({ orderId: econtShipments.orderId })
      .from(econtShipments)
      .where(eq(econtShipments.id, shipmentId.data))
      .limit(1);

    if (!rows[0]) return FAIL("Товарителницата не е намерена.");

    await db
      .update(econtShipments)
      .set({ voidedAt: new Date() })
      .where(eq(econtShipments.id, shipmentId.data));

    revalidatePath(`/admin/orders/${rows[0].orderId}`);
    return OK(
      "Товарителницата е маркирана като невалидна в системата. Отказът към Еконт се прави от техния портал.",
    );
  } catch (error) {
    console.error("voidEcontShipmentRecord:", error);
    return FAIL(describeError(error));
  }
}

export async function refreshEcontNomenclatures(): Promise<ActionResult> {
  try {
    await requireAdmin();
    clearNomenclatureCache();
    return OK("Списъците с градове и офиси ще се презаредят при следващо търсене.");
  } catch (error) {
    return FAIL(describeError(error));
  }
}

function econtMessage(error: unknown): string {
  if (error instanceof EcontError) {
    return error.details.length > 0 ? error.details.join(" · ") : error.message;
  }
  return describeError(error);
}
