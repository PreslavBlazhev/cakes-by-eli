import { describe, expect, it } from "vitest";

import { statusChangeEmail } from "@/lib/email/templates";
import type { StatusEmailData } from "@/lib/email/templates";
import { CUSTOMER_NOTIFIABLE_STATUSES, ORDER_STATUS_ORDER } from "@/lib/labels";

/**
 * Every stage of an order after it arrives sends the customer its own e-mail,
 * with its own subject — the owner asked for one message per stage.
 */

const base: StatusEmailData = {
  orderNumber: "CBE-2026-0042",
  customerName: "Мария",
  status: "CONFIRMED",
  businessName: "Cakes by ELI",
  note: "",
  title: "Торта „Шоколад“",
  fulfillmentMethod: "PICKUP",
  fulfillmentDate: "2026-12-20",
  shopAddress: "гр. Плевен, пл. „Възраждане“ 1",
  shopMapsUrl: "https://maps.example/shop",
  shopPhone: "087 857 6728",
};

describe("status e-mails", () => {
  it("covers every stage except NEW", () => {
    expect(CUSTOMER_NOTIFIABLE_STATUSES).toEqual(
      ORDER_STATUS_ORDER.filter((status) => status !== "NEW"),
    );
    expect(statusChangeEmail({ ...base, status: "NEW" })).toBeNull();
  });

  it("gives each stage a distinct subject", () => {
    const subjects = CUSTOMER_NOTIFIABLE_STATUSES.map(
      (status) => statusChangeEmail({ ...base, status })?.subject,
    );
    expect(subjects.every(Boolean)).toBe(true);
    expect(new Set(subjects).size).toBe(subjects.length);
    for (const subject of subjects) expect(subject).toContain(base.orderNumber);
  });

  it("tells a pickup customer where to collect a ready order", () => {
    const email = statusChangeEmail({ ...base, status: "READY" })!;
    expect(email.subject).toContain("готова за вземане");
    expect(email.text).toContain(base.shopAddress);
    expect(email.html).toContain("https://maps.example/shop");
  });

  it("tells a delivery customer a ready order will ship", () => {
    const email = statusChangeEmail({
      ...base,
      status: "READY",
      fulfillmentMethod: "ECONT_OFFICE",
    })!;
    expect(email.text).toContain("Еконт");
    expect(email.text).not.toContain(base.shopAddress);
  });

  it("includes the waybill and tracking link once shipped", () => {
    const email = statusChangeEmail({
      ...base,
      status: "SHIPPED",
      fulfillmentMethod: "ECONT_ADDRESS",
      trackingNumber: "1051234567",
      trackingUrl: "https://www.econt.com/services/track-shipment/1051234567",
    })!;
    expect(email.text).toContain("1051234567");
    expect(email.html).toContain("Проследи пратката");
  });

  it("escapes the owner's note", () => {
    const email = statusChangeEmail({
      ...base,
      status: "IN_PRODUCTION",
      note: "<b>до петък</b>",
    })!;
    expect(email.html).toContain("&lt;b&gt;до петък&lt;/b&gt;");
    expect(email.text).toContain("<b>до петък</b>");
  });
});
