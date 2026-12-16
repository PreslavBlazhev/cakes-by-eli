import { NextResponse } from "next/server";
import { z } from "zod";

import { MAX_CART_LINES } from "@/features/cart/pricing";
import { ECONT_METHODS } from "@/features/shipping/types";
import type { ClientShippingResult, EcontMethod } from "@/features/shipping/types";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { cartItemSchema } from "@/lib/validation";
import { quoteFulfillment, serverQuote } from "@/server/cart/data";
import { fulfillmentBlockerMessage } from "@/features/cart/pricing";
import { quoteShipping, shippingLines, toClientShipping } from "@/server/shipping/quote";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  items: z.array(cartItemSchema).min(1).max(MAX_CART_LINES),
  promoCode: z.string().max(40).optional().default(""),
  methods: z.array(z.enum(ECONT_METHODS)).min(1).max(3),
  destination: z.object({
    cityId: z.number().int().positive(),
    officeCode: z.string().trim().max(20).optional(),
  }),
});

/**
 * Delivery price for a product or a cart. The browser names products,
 * quantities and a destination; weights, sizes and prices come from the
 * database and Econt.
 */
export async function POST(request: Request) {
  const limited = rateLimit(clientKey(request.headers, "shipping-quote"), {
    limit: 40,
    windowMs: 60_000,
  });
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "Твърде много заявки. Опитайте отново след малко." },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSeconds) } },
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Невалидна заявка." }, { status: 400 });
  }
  const { items, promoCode, methods, destination } = parsed.data;

  try {
    const quote = await serverQuote(items, promoCode);
    if (quote.lines.length === 0) {
      return NextResponse.json({ error: "Няма продукти за изпращане." }, { status: 400 });
    }
    const settings = quote.shippingSettings;
    const lines = shippingLines(quote.lines, quote.productMap, quote.totals);
    const { blockers } = quoteFulfillment(quote.lines, settings);

    const entries = await Promise.all(
      [...new Set(methods)].map(
        async (method): Promise<[EcontMethod, ClientShippingResult]> => {
          const blocking = blockers[method];
          if (blocking?.length) {
            return [
              method,
              {
                ok: false,
                code: "METHOD_UNAVAILABLE",
                message: fulfillmentBlockerMessage(method, blocking),
              },
            ];
          }
          return [
            method,
            toClientShipping(await quoteShipping({ method, destination, lines, settings })),
          ];
        },
      ),
    );
    return NextResponse.json({ results: Object.fromEntries(entries) });
  } catch (error) {
    console.error("Shipping quote failed:", error);
    return NextResponse.json({ error: "Възникна неочаквана грешка." }, { status: 500 });
  }
}
