import { describe, expect, it } from "vitest";

import { eurCents } from "@/lib/econt/money";
import {
  labelOptions,
  parseEcontSettings,
  resolveSender,
  shopMethods,
} from "@/lib/econt/settings";
import { shipmentStatusCode, shipmentStatusDetails } from "@/lib/econt/status";
import { composeAddressDetails, isBgMobile } from "@/lib/validation";

const defaults = parseEcontSettings({});

describe("Econt settings", () => {
  it("defaults to SMS, review, no pallet and refusal at the receiver's cost", () => {
    expect(defaults).toMatchObject({
      smsNotification: true,
      allowReview: true,
      noPalletize: true,
      rejectReceiverPays: true,
      rejectConfirmed: false,
      returnNoticeApproved: false,
      deliveryPayer: "receiver",
    });
  });

  it("survives a damaged stored value", () => {
    expect(parseEcontSettings({ smsNotification: "x", returnIfNotTakenDays: 900 })).toEqual(
      defaults,
    );
    expect(parseEcontSettings("nonsense")).toEqual(defaults);
  });

  it("sends refusal terms to the live account only after they are confirmed", () => {
    expect(labelOptions(defaults, "office", "demo")?.returns?.receiverPays).toBe(true);
    expect(labelOptions(defaults, "office", "production")?.returns).toBeNull();
    const confirmed = { ...defaults, rejectConfirmed: true };
    expect(labelOptions(confirmed, "office", "production")?.returns).toMatchObject({
      receiverPays: true,
      withoutReview: false,
    });
  });

  it("does not offer a parcel locker that would drop review or refusal terms", () => {
    expect(labelOptions(defaults, "aps", "demo")).toBeNull();
    expect(shopMethods(defaults, "demo")).toMatchObject({
      methods: ["ECONT_OFFICE", "ECONT_ADDRESS"],
      notes: { ECONT_APS: expect.stringContaining("не поддържа преглед") },
    });
    const waived = { ...defaults, apsWithoutReview: true };
    expect(labelOptions(waived, "aps", "demo")).toMatchObject({
      review: false,
      returns: null,
      sms: true,
    });
    expect(shopMethods(waived, "demo").methods).toContain("ECONT_APS");
  });

  it("keeps the return period even without refusal terms", () => {
    const settings = { ...defaults, rejectReceiverPays: false, returnIfNotTakenDays: 5 };
    expect(labelOptions(settings, "office", "demo")?.returns).toMatchObject({
      receiverPays: false,
      notTakenDays: 5,
    });
  });

  it("prefers the sender from the admin panel and falls back to the server's", () => {
    const env = {
      ECONT_SENDER_NAME: "Сървър",
      ECONT_SENDER_PHONE: "0888",
      ECONT_SENDER_CITY_ID: 32,
    } as never;
    expect(resolveSender(defaults, env)).toMatchObject({
      ECONT_SENDER_NAME: "Сървър",
      ECONT_SENDER_CITY_ID: 32,
    });
    const office = parseEcontSettings({
      senderName: "Ели",
      senderFrom: "office",
      sender: { officeCode: "5800" },
    });
    expect(resolveSender(office, env)).toMatchObject({
      ECONT_SENDER_NAME: "Ели",
      ECONT_SENDER_PHONE: "0888",
      ECONT_SENDER_OFFICE_CODE: "5800",
      ECONT_SENDER_CITY_ID: undefined,
    });
  });
});

describe("amounts from Econt", () => {
  it("reads both spellings of euro, converts leva and refuses the rest", () => {
    expect(eurCents(6.19, "EUR")).toBe(619);
    expect(eurCents(6.19, "€")).toBe(619);
    expect(eurCents(1.95583, "BGN")).toBe(100);
    expect(eurCents(5, "USD")).toBeNull();
    expect(eurCents(null, "EUR")).toBeNull();
  });
});

describe("shipment status", () => {
  const back = (reason: string) => ({
    shortDeliveryStatus: "Връща се към подател",
    nextShipments: [{ shipmentNumber: "2", reason }],
  });
  const inOffice = (officeCode: string) => ({
    shortDeliveryStatus: "В офис",
    receiverOfficeCode: "1127",
    trackingEvents: [{ destinationType: "office", officeCode }],
  });

  it.each([
    ["prepared", { shortDeliveryStatus: "Очаква предаване към Еконт" }, "CREATED"],
    ["delivered", { shortDeliveryStatus: "Доставена" }, "DELIVERED"],
    ["in transit", { shortDeliveryStatus: "Пътува по линия" }, "IN_TRANSIT"],
    ["waiting at the chosen office", inOffice("1127"), "READY_FOR_PICKUP"],
    ["in some other office", inOffice("5800"), "IN_TRANSIT"],
    ["going back, reason unknown", { shortDeliveryStatus: "Връща се към подател" }, "RETURNING"],
    ["refused", back("Отказана от получател"), "REFUSED"],
    ["not collected", back("Непотърсена"), "NOT_TAKEN"],
    ["returned", { shortDeliveryStatus: "Върната към подател" }, "RETURNED"],
    ["something new", { shortDeliveryStatus: "Нещо ново" }, "UNKNOWN"],
  ])("%s", (_name, status, code) => {
    expect(shipmentStatusCode(status as never)).toBe(code);
  });

  it("reports cash on delivery as collected only with Econt's confirmation", () => {
    expect(
      shipmentStatusDetails({ cdCollectedAmount: 0, currency: "€" } as never, null),
    ).toMatchObject({ codCollectedCents: null, codCollectedAt: null });
    expect(
      shipmentStatusDetails(
        {
          cdCollectedAmount: 30,
          cdCollectedCurrency: "EUR",
          cdCollectedTime: Date.UTC(2026, 11, 20),
        } as never,
        null,
      ).codCollectedCents,
    ).toBe(3000);
  });

  it("keeps the return waybill with its own price and payer", () => {
    expect(
      shipmentStatusDetails(
        { nextShipments: [{ shipmentNumber: 99, reason: "Отказ" }] } as never,
        { totalPrice: 5, currency: "EUR", receiverDueAmount: 5, senderDueAmount: 0 } as never,
      ).returnShipment,
    ).toMatchObject({
      number: "99",
      reason: "Отказ",
      totalPriceCents: 500,
      receiverDueCents: 500,
      senderDueCents: 0,
    });
  });
});

describe("address and phone", () => {
  it("joins block, entrance, floor and apartment for Econt", () => {
    expect(
      composeAddressDetails({
        block: "5",
        entrance: "А",
        floor: "3",
        apartment: "12",
        other: "код 4",
      }),
    ).toBe("бл. 5, вх. А, ет. 3, ап. 12, код 4");
    expect(composeAddressDetails({})).toBe("");
  });

  it("accepts only mobile numbers for SMS", () => {
    expect(isBgMobile("0888 123 456")).toBe(true);
    expect(isBgMobile("+359 98 812 3456")).toBe(true);
    expect(isBgMobile("064 800 100")).toBe(false);
    expect(isBgMobile("abc")).toBe(false);
  });
});
