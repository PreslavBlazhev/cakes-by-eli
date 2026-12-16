import type { FulfillmentKind } from "@/features/cart/pricing";
import type { ShippingLine } from "@/features/shipping/packing";
import { isEcontMethod } from "@/features/shipping/types";
import type { StoredShippingQuote } from "@/features/shipping/types";
import { EcontError, isEcontOutage } from "@/lib/econt/client";
import { findCity, findOffice } from "@/lib/econt/nomenclatures";
import { canQuoteCustomers } from "@/lib/econt/readiness";
import type { EcontSettings } from "@/lib/econt/settings";
import { senderFor, validateAddress } from "@/lib/econt/shipments";
import { composeAddressDetails, isBgMobile } from "@/lib/validation";
import type { CartOrderPayload } from "@/lib/validation";
import { isPendingFailure, pendingQuote, quoteShipping } from "./quote";

type Shipping = NonNullable<CartOrderPayload["shipping"]>;

export type CheckoutShipping =
  | { ok: true; shipping: Shipping | undefined; quote: StoredShippingQuote | null }
  | { ok: false; message: string; field: string };

/**
 * The delivery part of an order, decided on the server: the city, office and
 * address are checked against Econt and the price is calculated again, so
 * neither can be altered in the browser.
 *
 * An order is refused when Econt cannot price it right now. It is accepted
 * with „price to be confirmed“ only when our own data is missing (a product
 * without weight or size, no Econt account yet) and the owner allows that.
 */
export async function resolveCheckoutShipping(input: {
  method: FulfillmentKind;
  shipping: Shipping | undefined;
  customerPhone: string;
  lines: readonly ShippingLine[];
  settings: EcontSettings;
}): Promise<CheckoutShipping> {
  const { method, settings, lines } = input;
  if (!isEcontMethod(method)) return { ok: true, shipping: undefined, quote: null };

  const given = input.shipping!;
  const shipping: Shipping = { ...given, other: composeAddressDetails(given) };
  const configured = canQuoteCustomers(senderFor(settings));

  if (configured) {
    const phone = shipping.recipientPhone || input.customerPhone;
    if (settings.smsNotification && !isBgMobile(phone)) {
      return {
        ok: false,
        field: shipping.recipientPhone ? "shipping.recipientPhone" : "customerPhone",
        message:
          "Еконт известява със SMS за пратката. Моля, посочете мобилен номер на получателя.",
      };
    }

    try {
      const city = shipping.cityId ? await findCity(shipping.cityId) : null;
      if (!city) {
        return {
          ok: false,
          field: "shipping.cityName",
          message: "Моля, изберете населено място от списъка на Еконт.",
        };
      }
      shipping.cityName = city.name;
      shipping.postCode = city.postCode;

      if (method === "ECONT_ADDRESS") {
        shipping.officeCode = "";
        shipping.officeName = "";
        await validateAddress({
          city: {
            id: city.id,
            country: { code3: "BGR" },
            name: city.name,
            postCode: city.postCode,
          },
          quarter: shipping.quarter || undefined,
          street: shipping.street || undefined,
          num: shipping.streetNum || undefined,
          other: shipping.other || undefined,
        });
      } else {
        const automated = method === "ECONT_APS";
        const office = await findOffice(shipping.officeCode);
        if (!office || office.isAutomated !== automated || office.cityId !== city.id) {
          return {
            ok: false,
            field: "shipping.officeCode",
            message: automated
              ? "Моля, изберете Еконтомат от списъка."
              : "Моля, изберете офис на Еконт от списъка.",
          };
        }
        shipping.officeName = [office.name, office.address].filter(Boolean).join(" — ");
        shipping.quarter = "";
        shipping.street = "";
        shipping.streetNum = "";
        shipping.other = "";
      }
    } catch (error) {
      if (!isEcontOutage(error) && error instanceof EcontError) {
        return {
          ok: false,
          field: "shipping.street",
          message: `Еконт не намира този адрес: ${error.details.join(" ") || error.message}`,
        };
      }
      // Econt is not answering. The calculation below decides what that means.
      console.error("Checkout address check failed:", (error as EcontError).type ?? error);
    }
  }

  const result = await quoteShipping({
    method,
    settings,
    lines,
    fresh: true,
    destination: {
      cityId: shipping.cityId ?? 0,
      officeCode: method === "ECONT_ADDRESS" ? undefined : shipping.officeCode,
      quarter: shipping.quarter,
      street: shipping.street,
      streetNum: shipping.streetNum,
      other: shipping.other,
    },
  });

  if (result.ok) return { ok: true, shipping, quote: result.quote };
  if (isPendingFailure(result.code) && settings.allowOrderWithoutQuote) {
    return {
      ok: true,
      shipping,
      quote: pendingQuote(method, result.code, settings, lines),
    };
  }
  return {
    ok: false,
    field: "shipping.price",
    message: isPendingFailure(result.code)
      ? "Доставката с Еконт за тези продукти се уточнява по телефона. Моля, свържете се с нас или изберете вземане на място."
      : result.message,
  };
}
