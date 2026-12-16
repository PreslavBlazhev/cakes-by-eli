import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";

import { db } from "@/db/client";
import {
  orderAttachments,
  orderCounters,
  orderItems,
  orders,
  orderStatusHistory,
} from "@/db/schema";
import type { PricedLine, PromoResult, CartTotals } from "@/features/cart/pricing";
import { buildCartSnapshot, snapshotTitle } from "@/features/orders/snapshot";
import type { OrderSnapshot, OrderSnapshotItem } from "@/features/orders/snapshot";
import type { StoredShippingQuote } from "@/features/shipping/types";
import { runSafely, scheduleAfterResponse } from "@/lib/after-response";
import { env } from "@/lib/env";
import {
  replyToAddress,
  sendCustomerOrderReceivedEmail,
  sendNewOrderAdminEmail,
} from "@/lib/email/service";
import { customerOrderEmail, ownerOrderEmail } from "@/lib/email/templates";
import { normalizeBgPhone } from "@/lib/format";
import type { StoredFile } from "@/lib/storage";
import { sanitizeText } from "@/lib/validation";
import type { CartOrderPayload } from "@/lib/validation";
import type { ServerPricingProduct } from "./data";

export type CreateCartOrderInput = {
  payload: CartOrderPayload;
  attachments: { file: StoredFile; originalName: string }[];
  /** Priced on the server from rows it has just loaded. */
  lines: PricedLine[];
  products: ReadonlyMap<string, ServerPricingProduct>;
  promo: PromoResult | null;
  totals: CartTotals;
  /** Delivery as just calculated; null for pickup. */
  shippingQuote?: StoredShippingQuote | null;
};

export type CreateCartOrderResult = {
  orderId: string;
  orderNumber: string;
  duplicate: boolean;
  snapshot: OrderSnapshot;
};

/**
 * What the parcel form starts with: the planned parcel when there is a plan,
 * otherwise whatever is known about the products.
 */
function parcelDefaults(
  lines: readonly PricedLine[],
  products: ReadonlyMap<string, ServerPricingProduct>,
  parcels: StoredShippingQuote["parcels"],
) {
  if (parcels.length > 0) {
    const [first] = parcels;
    const single = parcels.length === 1;
    const total = parcels.reduce((sum, parcel) => sum + parcel.weightKg, 0);
    return {
      shippingWeightKg: total.toFixed(2),
      shippingLengthCm: single ? Math.ceil(first.lengthCm) : null,
      shippingWidthCm: single ? Math.ceil(first.widthCm) : null,
      shippingHeightCm: single ? Math.ceil(first.heightCm) : null,
      packageCount: parcels.reduce((sum, parcel) => sum + parcel.packCount, 0),
    };
  }

  let weight = 0;
  let hasWeight = false;
  let length: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  let packages = 1;

  for (const line of lines) {
    const product = products.get(line.productId);
    if (!product) continue;
    const kg = product.shipWeightKg ? Number(product.shipWeightKg) : NaN;
    if (Number.isFinite(kg) && kg > 0) {
      weight += (kg + Number(product.packExtraWeightKg ?? 0)) * line.quantity;
      hasWeight = true;
    }
    const max = (a: number | null, b: number | null) =>
      b === null ? a : a === null ? b : Math.max(a, b);
    length = max(length, product.shipLengthCm);
    width = max(width, product.shipWidthCm);
    height = max(height, product.shipHeightCm);
    packages = Math.max(packages, product.packageCount);
  }

  return {
    shippingWeightKg: hasWeight ? weight.toFixed(2) : null,
    shippingLengthCm: length,
    shippingWidthCm: width,
    shippingHeightCm: height,
    packageCount: packages,
  };
}

function isUniqueViolation(error: unknown): boolean {
  const code =
    (error as { code?: string })?.code ??
    (error as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

async function findByIdempotencyKey(key: string) {
  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      snapshot: orders.snapshot,
    })
    .from(orders)
    .where(eq(orders.idempotencyKey, key))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Writes one order with all of its lines in a single transaction. The same
 * idempotency key always yields the same order: a double click, a retried
 * request or two racing submissions never create a second one.
 */
export async function createCartOrder(
  input: CreateCartOrderInput,
): Promise<CreateCartOrderResult> {
  const { payload, lines, products, promo, totals } = input;
  const shippingQuote = input.shippingQuote ?? null;

  const existing = await findByIdempotencyKey(payload.idempotencyKey);
  if (existing) {
    return {
      orderId: existing.id,
      orderNumber: existing.orderNumber,
      duplicate: true,
      snapshot: existing.snapshot as OrderSnapshot,
    };
  }

  const applied = promo?.status === "applied" && promo.percent !== null;

  const items: OrderSnapshotItem[] = lines.map((line) => ({
    productId: line.product.id,
    name: line.product.name,
    slug: line.product.slug,
    categoryId: line.product.categoryId,
    categoryName: line.product.categoryName,
    portions: line.product.portions,
    options: [],
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    lineTotalCents: line.lineTotalCents,
    promoEligible: applied && line.promoEligible,
  }));

  const snapshot = buildCartSnapshot({
    items,
    pricing: {
      subtotalCents: totals.subtotalCents,
      discountCents: totals.discountCents,
      feesCents: totals.feesCents,
      totalCents: totals.totalCents,
      hasUnpricedItems: totals.hasUnpricedItems,
      promo: applied
        ? {
            code: promo.code,
            percent: promo.percent!,
            label: promo.label,
            eligibleCents: totals.eligibleCents,
          }
        : null,
      delivery: shippingQuote
        ? {
            priceCents: shippingQuote.priceCents,
            paidBy: shippingQuote.paidBy,
            parcelCount: shippingQuote.parcels.length,
          }
        : null,
    },
  });

  const shipping = payload.shipping;
  const shippingRequired = payload.fulfillmentMethod !== "PICKUP";
  const phoneE164 =
    normalizeBgPhone(payload.customerPhone) ?? payload.customerPhone;
  const parcel = parcelDefaults(lines, products, shippingQuote?.parcels ?? []);
  const anyPriced = lines.some((line) => line.lineTotalCents !== null);

  let created: { id: string; orderNumber: string };
  try {
    created = await db.transaction(async (tx) => {
      const year = new Date().getUTCFullYear();
      const counter = await tx
        .insert(orderCounters)
        .values({ year, lastSeq: 1 })
        .onConflictDoUpdate({
          target: orderCounters.year,
          set: { lastSeq: sql`${orderCounters.lastSeq} + 1` },
        })
        .returning({ lastSeq: orderCounters.lastSeq });

      const seq = counter[0]?.lastSeq ?? 1;
      const orderNumber = `CBE-${year}-${String(seq).padStart(5, "0")}`;

      const [order] = await tx
        .insert(orders)
        .values({
          orderNumber,
          year,
          seq,
          orderType: "CATALOG",
          status: "NEW",

          customerName: sanitizeText(payload.customerName),
          customerPhone: sanitizeText(payload.customerPhone),
          customerPhoneE164: phoneE164,
          customerEmail: payload.customerEmail.toLowerCase(),
          preferredContact: payload.preferredContact,

          fulfillmentDate: payload.fulfillmentDate ?? null,
          occasion: sanitizeText(payload.occasion ?? ""),
          quantity: totals.itemCount,
          notes: sanitizeText(payload.notes ?? ""),
          fulfillmentMethod: payload.fulfillmentMethod,

          // A one-line cart still links its product, as before the cart.
          productId: lines.length === 1 ? lines[0].product.id : null,
          dessertTypeId:
            lines.length === 1
              ? (products.get(lines[0].productId)?.dessertTypeId ?? null)
              : null,

          snapshot,
          configState: null,

          estimatedPriceCents: anyPriced ? totals.totalCents : null,
          priceIsEstimate: totals.hasUnpricedItems,
          subtotalCents: anyPriced ? totals.subtotalCents : null,
          discountCents: totals.discountCents,
          totalCents: anyPriced ? totals.totalCents : null,
          promoCode: applied ? promo.code : null,
          promoPercent: applied ? promo.percent : null,
          promoEligibleCents: applied ? totals.eligibleCents : null,
          hasUnpricedItems: totals.hasUnpricedItems,
          idempotencyKey: payload.idempotencyKey,

          shipRecipientName: shippingRequired
            ? sanitizeText(shipping?.recipientName ?? "")
            : null,
          shipRecipientPhone: shippingRequired
            ? sanitizeText(shipping?.recipientPhone ?? "")
            : null,
          shipCityId: shippingRequired ? (shipping?.cityId ?? null) : null,
          shipCityName: shippingRequired ? (shipping?.cityName ?? "") : null,
          shipPostCode: shippingRequired ? (shipping?.postCode ?? "") : null,
          shipQuarter: shippingRequired ? (shipping?.quarter ?? "") : null,
          shipStreet: shippingRequired ? (shipping?.street ?? "") : null,
          shipStreetNum: shippingRequired ? (shipping?.streetNum ?? "") : null,
          shipOther: shippingRequired
            ? sanitizeText(shipping?.other ?? "")
            : null,
          shipOfficeCode: shippingRequired ? (shipping?.officeCode ?? "") : null,
          shipOfficeName: shippingRequired ? (shipping?.officeName ?? "") : null,

          ...parcel,
          shippingQuoteCents: shippingQuote?.priceCents ?? null,
          shippingQuote,
          shippingDescription: snapshotTitle(snapshot).slice(0, 200),

          qrToken: randomBytes(24).toString("base64url"),
          consentAcceptedAt: new Date(),
        })
        .returning({ id: orders.id, orderNumber: orders.orderNumber });

      await tx.insert(orderItems).values(
        lines.map((line, index) => ({
          orderId: order.id,
          position: index,
          productId: line.product.id,
          productName: line.product.name,
          productSlug: line.product.slug,
          categoryId: line.product.categoryId,
          categoryName: line.product.categoryName,
          imagePath: line.product.imagePath,
          portions: line.product.portions,
          options: [],
          quantity: line.quantity,
          unitPriceCents: line.unitPriceCents,
          lineTotalCents: line.lineTotalCents,
          promoEligible: applied && line.promoEligible,
        })),
      );

      if (input.attachments.length > 0) {
        await tx.insert(orderAttachments).values(
          input.attachments.map((attachment) => ({
            orderId: order.id,
            path: attachment.file.url,
            originalName: sanitizeText(attachment.originalName).slice(0, 180),
            mimeType: attachment.file.mimeType,
            sizeBytes: attachment.file.sizeBytes,
          })),
        );
      }

      await tx.insert(orderStatusHistory).values({
        orderId: order.id,
        fromStatus: null,
        toStatus: "NEW",
        note: "Поръчката е получена през сайта (количка).",
        actor: "клиент",
      });

      return order;
    });
  } catch (error) {
    // Two submissions with the same key raced; the other one won.
    if (isUniqueViolation(error)) {
      const winner = await findByIdempotencyKey(payload.idempotencyKey);
      if (winner) {
        return {
          orderId: winner.id,
          orderNumber: winner.orderNumber,
          duplicate: true,
          snapshot: winner.snapshot as OrderSnapshot,
        };
      }
    }
    throw error;
  }

  await scheduleAfterResponse(() =>
    notifyCartOrder({
      orderId: created.id,
      orderNumber: created.orderNumber,
      payload,
      snapshot,
      attachmentCount: input.attachments.length,
    }),
  );

  return {
    orderId: created.id,
    orderNumber: created.orderNumber,
    duplicate: false,
    snapshot,
  };
}

async function notifyCartOrder(input: {
  orderId: string;
  orderNumber: string;
  payload: CartOrderPayload;
  snapshot: OrderSnapshot;
  attachmentCount: number;
}) {
  const { payload, snapshot } = input;
  const settingsModule = await import("@/server/queries/settings");
  const settings = await settingsModule.getSettings();

  const shippingSummary =
    payload.fulfillmentMethod === "PICKUP"
      ? null
      : [
          payload.shipping?.recipientName,
          payload.shipping?.recipientPhone,
          payload.shipping?.officeName ||
            [
              payload.shipping?.cityName,
              payload.shipping?.quarter,
              payload.shipping?.street,
              payload.shipping?.streetNum,
              payload.shipping?.other,
            ]
              .filter(Boolean)
              .join(", "),
        ]
          .filter(Boolean)
          .join(" · ");

  const data = {
    orderNumber: input.orderNumber,
    orderType: "CATALOG" as const,
    status: "NEW" as const,
    customerName: payload.customerName,
    customerPhone: payload.customerPhone,
    customerEmail: payload.customerEmail,
    preferredContact: payload.preferredContact,
    fulfillmentDate: payload.fulfillmentDate ?? null,
    fulfillmentMethod: payload.fulfillmentMethod,
    occasion: payload.occasion ?? "",
    quantity: snapshot.quantity,
    notes: payload.notes ?? "",
    snapshot,
    attachmentCount: input.attachmentCount,
    shippingSummary: shippingSummary || null,
    businessName: settings.businessName,
    adminUrl: `${env.APP_URL}/admin/orders/${input.orderId}`,
    disclaimer:
      settings.orderDisclaimer ||
      `Поръчката се счита за потвърдена след потвърждение от ${settings.businessName}.`,
  };

  await runSafely(
    async () => {
      const owner = ownerOrderEmail(data);
      await sendNewOrderAdminEmail(input.orderId, {
        subject: owner.subject,
        html: owner.html,
        text: owner.text,
        replyTo: payload.customerEmail,
      });
    },
    "ORDER_EMAIL_FAILED",
    { kind: "OWNER_NEW_ORDER" },
  );

  await runSafely(
    async () => {
      const customer = customerOrderEmail(data);
      await sendCustomerOrderReceivedEmail(input.orderId, {
        to: payload.customerEmail,
        subject: customer.subject,
        html: customer.html,
        text: customer.text,
        replyTo: replyToAddress(),
      });
    },
    "ORDER_EMAIL_FAILED",
    { kind: "CUSTOMER_RECEIVED" },
  );
}
