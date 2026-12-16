"use server";

import { revalidatePath } from "next/cache";

import { db } from "@/db/client";
import { econtSettings } from "@/db/schema";
import { EcontError, econtEnvironment, isEcontOutage } from "@/lib/econt/client";
import { findOffice, searchCities, searchOffices } from "@/lib/econt/nomenclatures";
import { econtReadiness } from "@/lib/econt/readiness";
import { labelOptions, parseEcontSettings } from "@/lib/econt/settings";
import type { EcontSettings } from "@/lib/econt/settings";
import {
  acceptanceProblems,
  calculateShipment,
  clientProfileNames,
  senderFor,
  validateAddress,
} from "@/lib/econt/shipments";
import { formatPrice, normalizeBgPhone } from "@/lib/format";
import { requireAdmin } from "@/server/auth/session";
import { clearShippingCache } from "@/server/shipping/quote";
import { describeError, FAIL, OK } from "./types";
import type { ActionResult } from "./types";

const str = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();
const on = (formData: FormData, name: string) => formData.get(name) === "on";

function place(formData: FormData, prefix: string): EcontSettings["sender"] {
  const cityId = Number(str(formData, `${prefix}CityId`));
  return {
    officeCode: str(formData, `${prefix}OfficeCode`),
    cityId: Number.isInteger(cityId) && cityId > 0 ? cityId : null,
    cityName: str(formData, `${prefix}CityName`),
    postCode: str(formData, `${prefix}PostCode`),
    quarter: str(formData, `${prefix}Quarter`),
    street: str(formData, `${prefix}Street`),
    streetNum: str(formData, `${prefix}StreetNum`),
    other: str(formData, `${prefix}Other`),
  };
}

/** Problems with an office or address, checked against Econt when it answers. */
async function placeErrors(
  prefix: string,
  kind: "office" | "address",
  value: EcontSettings["sender"],
): Promise<Record<string, string>> {
  try {
    if (kind === "office") {
      if (!value.officeCode) return { [`${prefix}OfficeCode`]: "Въведете код на офис." };
      const office = await findOffice(value.officeCode);
      if (!office) return { [`${prefix}OfficeCode`]: "Еконт няма офис с този код." };
      return {};
    }
    if (!value.cityId) {
      return { [`${prefix}CityId`]: "Изберете населено място от списъка." };
    }
    if (!value.other && !(value.street && value.streetNum)) {
      return { [`${prefix}Street`]: "Въведете улица и номер или допълнително описание." };
    }
    await validateAddress({
      city: {
        id: value.cityId,
        country: { code3: "BGR" },
        name: value.cityName,
        postCode: value.postCode,
      },
      quarter: value.quarter || undefined,
      street: value.street || undefined,
      num: value.streetNum || undefined,
      other: value.other || undefined,
    });
    return {};
  } catch (error) {
    // Econt being down must not stop the owner from saving other settings.
    if (isEcontOutage(error)) return {};
    return {
      [`${prefix}Street`]: `Еконт не приема адреса: ${(error as EcontError).details.join(" ")}`,
    };
  }
}

export async function saveEcontSettings(formData: FormData): Promise<ActionResult> {
  try {
    await requireAdmin();

    const days = str(formData, "returnIfNotTakenDays");
    const settings = parseEcontSettings({
      senderName: str(formData, "senderName"),
      senderPhone: str(formData, "senderPhone"),
      senderAgentName: str(formData, "senderAgentName"),
      senderFrom: str(formData, "senderFrom"),
      sender: place(formData, "sender"),
      returnTo: str(formData, "returnTo"),
      returnPlace: place(formData, "return"),
      methodOffice: on(formData, "methodOffice"),
      methodAddress: on(formData, "methodAddress"),
      methodAps: on(formData, "methodAps"),
      smsNotification: on(formData, "smsNotification"),
      allowReview: on(formData, "allowReview"),
      apsWithoutReview: on(formData, "apsWithoutReview"),
      noPalletize: on(formData, "noPalletize"),
      rejectReceiverPays: on(formData, "rejectReceiverPays"),
      rejectConfirmed: on(formData, "rejectConfirmed"),
      rejectWithoutReview: on(formData, "rejectWithoutReview"),
      returnIfNotTakenDays: days ? Number(days) : null,
      deliveryPayer: str(formData, "deliveryPayer"),
      quoteWithCod: on(formData, "quoteWithCod"),
      allowOrderWithoutQuote: on(formData, "allowOrderWithoutQuote"),
      returnNotice: str(formData, "returnNotice"),
      returnNoticeApproved: on(formData, "returnNoticeApproved"),
    });

    const errors: Record<string, string> = {};
    if (settings.senderPhone && !normalizeBgPhone(settings.senderPhone)) {
      errors.senderPhone = "Въведете валиден български телефон.";
    }
    if (days && settings.returnIfNotTakenDays === null) {
      errors.returnIfNotTakenDays = "Въведете цяло число от 1 до 30.";
    }
    if (settings.returnNoticeApproved && !settings.returnNotice) {
      errors.returnNotice = "Въведете текста, който да се показва.";
    }
    if (settings.senderFrom) {
      Object.assign(errors, await placeErrors("sender", settings.senderFrom, settings.sender));
    }
    if (settings.returnTo !== "sender") {
      Object.assign(errors, await placeErrors("return", settings.returnTo, settings.returnPlace));
    }
    if (Object.keys(errors).length > 0) {
      return FAIL(`Настройките не са запазени. ${Object.values(errors).join(" ")}`, errors);
    }

    await db
      .insert(econtSettings)
      .values({ id: 1, config: settings, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: econtSettings.id,
        set: { config: settings, updatedAt: new Date() },
      });
    clearShippingCache();
    revalidatePath("/", "layout");
    return OK("Настройките за Еконт са запазени.");
  } catch (error) {
    console.error("saveEcontSettings:", error);
    return FAIL(describeError(error));
  }
}

/**
 * A real request with the saved credentials, then a sample price (1 kg to an
 * office in Sofia) that shows whether the contract's discount is applied.
 * Nothing is created.
 */
export async function testEcontConnection(): Promise<ActionResult> {
  try {
    await requireAdmin();
    const environment = econtEnvironment();
    const profiles = await clientProfileNames();
    const connected = `Връзката работи (${environment === "demo" ? "тестова среда" : "реална среда"}). Профил: ${profiles.join(", ") || "без име"}.`;

    const settings = parseEcontSettings(
      (await db.select({ config: econtSettings.config }).from(econtSettings).limit(1))[0]?.config,
    );
    const sender = senderFor(settings);
    const readiness = await econtReadiness(sender);
    if (!readiness.ready) return FAIL(`${connected} ${readiness.problems.join(" ")}`);

    const city = (await searchCities("София"))[0];
    const office = city && (await searchOffices("", city.id, 1, false))[0];
    if (!office) return OK(connected);

    const outcome = await calculateShipment(
      {
        receiverName: "Тест",
        receiverPhone: sender.ECONT_SENDER_PHONE!,
        officeCode: office.code,
        packCount: 1,
        weightKg: 1,
        lengthCm: 20,
        widthCm: 20,
        heightCm: 20,
        description: "Тестово изчисление",
        codAmountEur: null,
      },
      { sender, options: labelOptions(settings, "office", environment) ?? undefined },
    );
    const problems = acceptanceProblems(outcome, "calculate");
    const price = formatPrice(outcome.totalPriceCents) ?? "без цена";
    const discount = outcome.discountPercent
      ? `с отстъпка ${outcome.discountPercent}%`
      : "без договорна отстъпка";
    const summary = `${connected} Примерна пратка 1 кг до офис в София: ${price}, ${discount}.`;
    return problems.length > 0 ? FAIL(`${summary} ${problems.join(" ")}`) : OK(summary);
  } catch (error) {
    if (error instanceof EcontError) {
      console.error("testEcontConnection:", error.type);
      return FAIL(error.details.join(" ") || error.message);
    }
    console.error("testEcontConnection:", error);
    return FAIL(describeError(error));
  }
}
