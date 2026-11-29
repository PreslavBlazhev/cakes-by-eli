"use server";

import { z } from "zod";

import {
  fulfillmentBlockerMessage,
  MAX_CART_LINES,
} from "@/features/cart/pricing";
import type { CartQuote } from "@/features/cart/types";
import { snapshotItemsView, snapshotPricingView } from "@/features/orders/view";
import type { OrderItemView, OrderPricingView } from "@/features/orders/view";
import { env } from "@/lib/env";
import { todayInSofia } from "@/lib/format";
import { isDateBlockedForOrders } from "@/lib/schedule";
import { keyFromUrl, storage, storeUploadedImage } from "@/lib/storage";
import type { StoredFile } from "@/lib/storage";
import { cartItemSchema, cartOrderPayloadSchema } from "@/lib/validation";
import { getUpcomingExceptions } from "@/server/queries/settings";
import { serverQuote, toClientQuote } from "./data";
import { createCartOrder } from "./service";

const quoteInputSchema = z.object({
  lines: z.array(cartItemSchema).max(MAX_CART_LINES),
  promoCode: z.string().max(40).optional().default(""),
});

/**
 * Prices the cart from the database: current names, prices, availability and
 * the promo verdict at this moment. Used to draw the cart and the checkout.
 */
export async function quoteCartAction(input: unknown): Promise<CartQuote | null> {
  const parsed = quoteInputSchema.safeParse(input);
  if (!parsed.success) return null;
  const quote = await serverQuote(parsed.data.lines, parsed.data.promoCode);
  return toClientQuote(quote);
}

export type SubmitCartState =
  | { status: "idle" }
  | {
      status: "error";
      message: string;
      fieldErrors: Record<string, string>;
      /** A fresh quote when prices, availability or the promo changed. */
      quote?: CartQuote;
    }
  | {
      status: "success";
      orderNumber: string;
      items: OrderItemView[];
      pricing: OrderPricingView;
    };

function fail(
  message: string,
  fieldErrors: Record<string, string> = {},
  quote?: CartQuote,
): SubmitCartState {
  return { status: "error", message, fieldErrors, quote };
}

/**
 * Sends the whole cart as one order. Everything is re-read on the server: the
 * products and their prices, the categories, the promo code's period and
 * percentage — the browser contributes product ids, quantities and the
 * customer's details only.
 */
export async function submitCartOrder(
  _previous: SubmitCartState,
  formData: FormData,
): Promise<SubmitCartState> {
  const raw = formData.get("payload");
  if (typeof raw !== "string") {
    return fail("Заявката е непълна. Моля, опитайте отново.");
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return fail("Заявката е повредена. Моля, презаредете страницата.");
  }

  const parsed = cartOrderPayloadSchema.safeParse(json);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".");
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return fail("Моля, проверете отбелязаните полета.", fieldErrors);
  }
  const payload = parsed.data;

  /* -------------------------------------------- Trusted, fresh pricing */

  const quote = await serverQuote(payload.items, payload.promoCode, new Date());
  const clientQuote = toClientQuote(quote);

  if (quote.missing.length > 0) {
    const names = clientQuote.unavailable
      .map((item) => (item.name ? `„${item.name}“` : "продукт"))
      .join(", ");
    return fail(
      `${names} вече не се предлага за поръчка. Премахнете го от количката и опитайте отново.`,
      { items: "Има неналични продукти." },
      clientQuote,
    );
  }
  if (quote.lines.length === 0) {
    return fail("Количката е празна.", { items: "Количката е празна." });
  }

  if (quote.promo && quote.promo.status !== "applied") {
    return fail(quote.promo.message, { promoCode: quote.promo.message }, clientQuote);
  }

  /* ---------------------------------------------------------- Delivery */

  const { methods, blockers } = clientQuote.fulfillment;
  if (!methods.includes(payload.fulfillmentMethod)) {
    const reason = blockers[payload.fulfillmentMethod]?.length
      ? fulfillmentBlockerMessage(
          payload.fulfillmentMethod,
          blockers[payload.fulfillmentMethod]!,
        )
      : "Избраният начин на получаване не е възможен за тази поръчка.";
    return fail(reason, { fulfillmentMethod: reason }, clientQuote);
  }

  /* -------------------------------------------------------------- Date */

  if (payload.fulfillmentDate) {
    if (payload.fulfillmentDate < todayInSofia()) {
      const reason = "Датата е в миналото. Моля, изберете друга.";
      return fail(reason, { fulfillmentDate: reason });
    }
    const blocked = isDateBlockedForOrders(
      payload.fulfillmentDate,
      await getUpcomingExceptions(),
    );
    if (blocked.blocked) {
      const reason = blocked.reason ?? "За тази дата не се приемат поръчки.";
      return fail(reason, { fulfillmentDate: reason });
    }
  }

  /* ------------------------------------------- Price shown vs. price now */

  if (
    payload.expectedTotalCents !== undefined &&
    payload.expectedTotalCents !== null &&
    payload.expectedTotalCents !== quote.totals.totalCents
  ) {
    return fail(
      "Цените в количката се промениха, докато попълвахте поръчката. Прегледайте новата сума и изпратете отново.",
      { total: "Сумата е обновена." },
      clientQuote,
    );
  }

  /* ------------------------------------------------------- Attachments */

  const files = formData
    .getAll("files")
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  if (files.length > env.UPLOAD_MAX_FILES) {
    return fail(`Може да прикачите най-много ${env.UPLOAD_MAX_FILES} снимки.`, {
      files: "Твърде много файлове.",
    });
  }

  const accepted: { file: StoredFile; originalName: string }[] = [];
  const discardUploads = async () => {
    await Promise.all(
      accepted.map((item) => storage().remove(keyFromUrl(item.file.url))),
    );
  };

  for (const file of files) {
    const result = await storeUploadedImage(file, "orders");
    if (!result.ok) {
      await discardUploads();
      return fail(`„${result.originalName}“: ${result.error}`, {
        files: result.error,
      });
    }
    accepted.push({ file: result.file, originalName: result.originalName });
  }

  /* ------------------------------------------------------------ Create */

  try {
    const result = await createCartOrder({
      payload,
      attachments: accepted,
      lines: quote.lines,
      products: quote.productMap,
      promo: quote.promo,
      totals: quote.totals,
    });

    // The same order came back for a repeated submit: the files sent this time
    // are not attached to anything.
    if (result.duplicate) await discardUploads();

    return {
      status: "success",
      orderNumber: result.orderNumber,
      items: snapshotItemsView(result.snapshot),
      pricing: snapshotPricingView(result.snapshot),
    };
  } catch (error) {
    console.error("Създаването на поръчка от количката се провали:", error);
    await discardUploads();
    return fail(
      "Възникна техническа грешка при записа на поръчката. Количката и въведените данни са запазени — опитайте отново или се обадете по телефона.",
    );
  }
}
