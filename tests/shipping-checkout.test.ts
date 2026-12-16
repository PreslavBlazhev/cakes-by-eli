import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Delivery prices, checkout and waybills against a throwaway database built
 * from the production migrations and a stand-in for Econt's API that answers
 * the way the demo environment does.
 */

const tmpDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cbe-ship-")), "pglite");
Object.assign(process.env, {
  PGLITE_DIR: tmpDir,
  DATABASE_URL: "",
  EMAIL_PROVIDER: "console",
  OWNER_NOTIFICATION_EMAIL: "owner@example.com",
  APP_URL: "http://localhost:3000",
  ECONT_ENVIRONMENT: "demo",
  ECONT_USERNAME: "user",
  ECONT_API_PASSWORD: "super-secret",
  ECONT_PASSWORD: "",
  ECONT_API_BASE_URL: "",
  ECONT_SENDER_NAME: "Подател",
  ECONT_SENDER_PHONE: "0888000111",
  ECONT_SENDER_AGENT_NAME: "Ели",
  ECONT_SENDER_OFFICE_CODE: "5800",
});

vi.mock("@/server/auth/session", () => ({
  requireAdmin: async () => ({ id: null, name: "Админ" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

/* ------------------------------------------------------ Econt stand-in */

type Label = {
  weight: number;
  payAfterAccept?: boolean;
  services?: { smsNotification?: boolean; cdAmount?: number };
  instructions?: { type: string; returnInstructionParams?: Record<string, string> }[];
  receiverOfficeCode?: string;
  paymentSenderMethod?: string;
};

const econt = {
  mode: "up" as "up" | "down" | "unauthorized" | "lost-create",
  pricePerKg: 1,
  labels: [] as { mode: string; label: Label }[],
  created: 0,
  dropReturnTerms: false,
  delayMs: 0,
};

const city = (id: number, name: string, postCode: string) => ({
  id,
  name,
  postCode,
  regionName: name,
  country: { code3: "BGR" },
});
const office = (code: string, cityId: number, cityName: string, isAPS = false) => ({
  code,
  name: `Офис ${code}`,
  isAPS,
  address: { city: city(cityId, cityName, "1000"), other: `Адрес ${code}` },
});

function labelAnswer({ label, mode }: { label: Label; mode: string }) {
  econt.labels.push({ mode, label });
  const aps = label.receiverOfficeCode === "1702";
  const terms = label.instructions?.find((i) => i.type === "return")?.returnInstructionParams;
  const echoed = mode !== "calculate" && !aps && !econt.dropReturnTerms;
  const price = 3 + label.weight * econt.pricePerKg;
  const create = mode === "create";
  if (create) econt.created += 1;
  return {
    label: {
      shipmentNumber: create ? String(1000 + econt.created) : null,
      pdfURL: create ? "https://demo.econt.com/label.pdf" : null,
      totalPrice: price,
      senderDueAmount: label.paymentSenderMethod ? price : 0,
      receiverDueAmount: label.paymentSenderMethod ? 0 : price,
      currency: "EUR",
      services: [
        { type: "C", description: "Куриерска услуга", price, currency: "EUR" },
        ...(label.services?.smsNotification
          ? [{ type: "SMS_NOTIFICATION", description: "SMS", price: 0.11, currency: "EUR" }]
          : []),
      ],
      rejectOriginalParcelPaySide: echoed ? terms?.rejectOriginalParcelPaySide : null,
      rejectReturnParcelPaySide: echoed ? terms?.rejectReturnParcelPaySide : null,
    },
    payAfterAcceptIgnored: aps ? "не може да се използва" : null,
  };
}

function answer(url: string, body: Record<string, unknown>): Record<string, unknown> {
  if (url.endsWith("getCities")) {
    return {
      cities: [
        city(41, "София", "1000"),
        city(32, "Плевен", "5800"),
        city(35, "Русе", "7000"),
      ],
    };
  }
  if (url.endsWith("getOffices")) {
    return {
      offices: [
        office("5800", 32, "Плевен"),
        office("1127", 41, "София"),
        office("7001", 35, "Русе"),
        office("1702", 35, "Русе", true),
      ],
    };
  }
  if (url.endsWith("validateAddress")) {
    const address = body.address as { street?: string };
    return address.street === "ул. Несъществуваща"
      ? { error: { type: "ExInvalidAddress", message: "Невалиден адрес" } }
      : { address };
  }
  if (url.endsWith("getShipmentStatuses")) {
    const [number] = body.shipmentNumbers as string[];
    const status =
      number === "900"
        ? {
            shipmentNumber: "900",
            shortDeliveryStatus: "Пътува",
            totalPrice: 5,
            currency: "€",
            receiverDueAmount: 5,
            senderDueAmount: 0,
          }
        : {
            shipmentNumber: number,
            shortDeliveryStatus: "Връща се към подател",
            totalPrice: 6,
            currency: "€",
            nextShipments: [{ shipmentNumber: "900", reason: "Отказана от получател" }],
          };
    return { shipmentStatuses: [{ status }] };
  }
  if (url.endsWith("createLabel")) return labelAnswer(body as never);
  return {};
}

const refuse = (type: string, message: string) =>
  new Response(JSON.stringify({ type, message, innerErrors: [] }), { status: 517 });

vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? "{}"));
  if (econt.mode === "down") throw new TypeError("fetch failed");
  if (econt.mode === "unauthorized") {
    return refuse("ExException", "Невалидно потребителско име и/или парола.");
  }
  if (econt.delayMs) await new Promise((resolve) => setTimeout(resolve, econt.delayMs));
  const result = answer(String(input).replace(/\.json$/, ""), body);
  if (econt.mode === "lost-create" && body.mode === "create") {
    throw new TypeError("socket hang up");
  }
  const error = result.error as { type: string; message: string } | undefined;
  if (error) return refuse(error.type, error.message);
  return new Response(JSON.stringify(result), { status: 200 });
});

/* ------------------------------------------------------------- Setup */

let db: Awaited<typeof import("@/db/client")>["db"];
let schema: typeof import("@/db/schema");
let eq: typeof import("drizzle-orm")["eq"];
let cart: typeof import("@/server/cart/actions");
let admin: typeof import("@/server/admin/econt");
let route: typeof import("@/app/api/shipping/quote/route");
let clearShippingCache: () => void;
const ids = { box: "", cake: "", noSize: "", pickup: "" };

beforeAll(async () => {
  for (const name of ["info", "error", "warn"] as const) {
    vi.spyOn(console, name).mockImplementation(() => {});
  }
  ({ db } = await import("@/db/client"));
  schema = await import("@/db/schema");
  ({ eq } = await import("drizzle-orm"));
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  await migrate(db as never, { migrationsFolder: path.join(process.cwd(), "drizzle") });

  const [category] = await db
    .insert(schema.categories)
    .values({ slug: "c", name: "К" })
    .returning();
  const base = {
    categoryId: category.id,
    shippingAllowed: true,
    shipWeightKg: "1.00",
    shipLengthCm: 20,
    shipWidthCm: 20,
    shipHeightCm: 10,
  };
  const rows = await db
    .insert(schema.products)
    .values([
      { ...base, slug: "box", name: "Кутия", basePriceCents: 2000 },
      { ...base, slug: "cake", name: "Торта", basePriceCents: 3000, shipSeparately: true },
      { ...base, slug: "nosize", name: "Без размери", basePriceCents: 1000, shipHeightCm: null },
      { ...base, slug: "pickup", name: "На място", basePriceCents: 1000, shippingAllowed: false },
    ])
    .returning();
  [ids.box, ids.cake, ids.noSize, ids.pickup] = rows.map((row) => row.id);

  cart = await import("@/server/cart/actions");
  admin = await import("@/server/admin/econt");
  route = await import("@/app/api/shipping/quote/route");
  ({ clearShippingCache } = await import("@/server/shipping/quote"));
}, 120_000);

afterAll(() => {
  try {
    fs.rmSync(path.dirname(tmpDir), { recursive: true, force: true });
  } catch {
    // PGlite may still hold handles on Windows.
  }
});

beforeEach(async () => {
  Object.assign(econt, { mode: "up", pricePerKg: 1, dropReturnTerms: false, delayMs: 0 });
  econt.labels.length = 0;
  clearShippingCache();
  await db.delete(schema.econtSettings);
});

async function settings(config: Record<string, unknown>) {
  await db.insert(schema.econtSettings).values({ id: 1, config });
}

let visitor = 0;
async function quote(
  items: [string, number][],
  methods: string[],
  destination: Record<string, unknown> = { cityId: 41 },
) {
  visitor += 1;
  const response = await route.POST(
    new Request("http://localhost/api/shipping/quote", {
      method: "POST",
      headers: { "x-forwarded-for": `10.1.0.${visitor}` },
      body: JSON.stringify({
        items: items.map(([productId, quantity]) => ({ productId, quantity })),
        methods,
        destination,
      }),
    }),
  );
  return { status: response.status, ...(await response.json()) };
}

let key = 0;
async function order(
  patch: Record<string, unknown> = {},
  shipping: Record<string, unknown> = {},
) {
  key += 1;
  const data = new FormData();
  data.set(
    "payload",
    JSON.stringify({
      items: [{ productId: ids.box, quantity: 1 }],
      idempotencyKey: `ship-key-${String(key).padStart(8, "0")}-abcdef`,
      customerName: "Мария Иванова",
      customerPhone: "0888123456",
      customerEmail: "maria@example.com",
      preferredContact: "PHONE",
      fulfillmentMethod: "ECONT_OFFICE",
      shipping: {
        recipientName: "Мария Иванова",
        cityId: 41,
        cityName: "измислен",
        officeCode: "1127",
        ...shipping,
      },
      expectedShippingCents: 400,
      consent: true,
      ...patch,
    }),
  );
  return cart.submitCartOrder({ status: "idle" }, data);
}

async function saved(result: Awaited<ReturnType<typeof order>>) {
  if (result.status !== "success") throw new Error(JSON.stringify(result));
  const [row] = await db
    .select()
    .from(schema.orders)
    .where(eq(schema.orders.orderNumber, result.orderNumber));
  return row;
}

/* ------------------------------------------------------------ Quotes */

describe("delivery price", () => {
  it("prices office and address through Econt without creating a waybill", async () => {
    const { results } = await quote([[ids.box, 1]], ["ECONT_OFFICE", "ECONT_ADDRESS"]);
    expect(results.ECONT_OFFICE).toEqual({
      ok: true,
      priceCents: 400,
      paidBy: "receiver",
      parcelCount: 1,
      includesCod: true,
    });
    expect(results.ECONT_ADDRESS).toMatchObject({ ok: true, priceCents: 400 });
    expect(econt.labels.every((l) => l.mode === "calculate")).toBe(true);
  });

  it("asks with SMS, review, refusal terms, the no-pallet text and real sizes", async () => {
    await quote([[ids.box, 1]], ["ECONT_OFFICE"]);
    expect(econt.labels[0].label).toMatchObject({
      services: { smsNotification: true, cdAmount: 20 },
      payAfterAccept: true,
      payAfterTest: false,
      packCount: 1,
      shipmentDimensionsL: 20,
      shipmentDimensionsW: 20,
      shipmentDimensionsH: 10,
      shipmentDescription: expect.stringContaining("НЕ ПАЛЕТИЗИРАЙ"),
      instructions: [
        {
          type: "return",
          returnInstructionParams: {
            rejectAction: "return_to_sender",
            rejectOriginalParcelPaySide: "receiver",
            rejectReturnParcelPaySide: "receiver",
          },
        },
        { type: "take" },
      ],
    });
  });

  it("follows the quantity, and sums only parcels that really travel apart", async () => {
    const office = async (items: [string, number][]) =>
      (await quote(items, ["ECONT_OFFICE"])).results.ECONT_OFFICE;
    // Three in one box: one base charge.
    expect(await office([[ids.box, 3]])).toMatchObject({ priceCents: 600, parcelCount: 1 });
    expect(await office([[ids.cake, 2]])).toMatchObject({ priceCents: 800, parcelCount: 2 });
    expect(await office([[ids.box, 2], [ids.cake, 1]])).toMatchObject({
      priceCents: 900,
      parcelCount: 2,
    });
  });

  it("does not ask Econt twice for the same parcel", async () => {
    await quote([[ids.box, 1]], ["ECONT_OFFICE"]);
    await quote([[ids.box, 1]], ["ECONT_OFFICE"]);
    expect(econt.labels).toHaveLength(1);
  });

  it("offers a parcel locker only once its limits are accepted, and only where there is one", async () => {
    const locker = async (cityId: number) =>
      (await quote([[ids.box, 1]], ["ECONT_APS"], { cityId })).results.ECONT_APS;
    expect(await locker(35)).toMatchObject({ ok: false, code: "METHOD_UNAVAILABLE" });
    await settings({ apsWithoutReview: true });
    expect(await locker(35)).toMatchObject({ ok: true });
    expect(econt.labels.at(-1)!.label.payAfterAccept).toBeUndefined();
    expect(await locker(41)).toMatchObject({ ok: false, code: "NO_OFFICE" });
  });

  it.each(["down", "unauthorized"] as const)("says so when Econt is %s, never 0", async (mode) => {
    econt.mode = mode;
    const body = await quote([[ids.box, 1]], ["ECONT_OFFICE"]);
    expect(body.results.ECONT_OFFICE).toEqual({
      ok: false,
      code: "API_UNAVAILABLE",
      message: "В момента не можем да изчислим цената за доставка. Моля, опитайте отново.",
    });
    expect(JSON.stringify(body)).not.toContain("super-secret");
  });

  it("reports missing sizes and products that do not travel", async () => {
    const code = async (id: string) =>
      (await quote([[id, 1]], ["ECONT_OFFICE"])).results.ECONT_OFFICE.code;
    expect(await code(ids.noSize)).toBe("INCOMPLETE_PRODUCT");
    expect(await code(ids.pickup)).toBe("METHOD_UNAVAILABLE");
  });

  it("rejects malformed requests", async () => {
    expect((await quote([], ["ECONT_OFFICE"])).status).toBe(400);
    expect((await quote([[ids.box, 1]], ["PICKUP"])).status).toBe(400);
  });
});

/* ---------------------------------------------------------- Checkout */

describe("checkout", () => {
  it("stores Econt's price apart from the goods, with the official office name", async () => {
    const row = await saved(await order());
    expect(row).toMatchObject({
      totalCents: 2000,
      shippingQuoteCents: 400,
      shipOfficeCode: "1127",
      shipCityName: "София",
      shipOfficeName: "Офис 1127 — Адрес 1127",
      shippingLengthCm: 20,
    });
    expect(row.shippingQuote).toMatchObject({
      status: "calculated",
      priceCents: 400,
      codCents: 2000,
    });
  });

  it.each([0, 1, null])(
    "refuses a delivery price of %s from the browser",
    async (expectedShippingCents) => {
      expect(await order({ expectedShippingCents })).toMatchObject({
        status: "error",
        shipping: { ok: true, priceCents: 400 },
      });
    },
  );

  it("does not accept the order when Econt is down", async () => {
    econt.mode = "down";
    expect(await order()).toMatchObject({
      status: "error",
      message: "В момента не можем да изчислим цената за доставка. Моля, опитайте отново.",
    });
  });

  it("refuses an address Econt does not know and an office from another town", async () => {
    expect(
      await order(
        { fulfillmentMethod: "ECONT_ADDRESS" },
        { officeCode: "", street: "ул. Несъществуваща", streetNum: "1" },
      ),
    ).toMatchObject({
      status: "error",
      fieldErrors: { "shipping.street": expect.stringContaining("Невалиден адрес") },
    });
    expect(await order({}, { officeCode: "7001" })).toMatchObject({
      status: "error",
      fieldErrors: { "shipping.officeCode": expect.any(String) },
    });
  });

  it("needs a mobile number while SMS is on", async () => {
    expect(await order({}, { recipientPhone: "064800100" })).toMatchObject({
      status: "error",
      fieldErrors: { "shipping.recipientPhone": expect.stringContaining("мобилен") },
    });
  });

  it("takes an order without a price only for incomplete products, and stores null", async () => {
    const items = [{ productId: ids.noSize, quantity: 1 }];
    const row = await saved(await order({ items, expectedShippingCents: null }));
    expect(row.shippingQuoteCents).toBeNull();
    expect(row.shippingQuote).toMatchObject({
      status: "pending",
      reason: "INCOMPLETE_PRODUCT",
      priceCents: null,
    });

    await settings({ allowOrderWithoutQuote: false });
    expect(await order({ items, expectedShippingCents: null })).toMatchObject({
      status: "error",
    });
  });

  it("leaves pickup orders alone", async () => {
    const row = await saved(
      await order({
        fulfillmentMethod: "PICKUP",
        shipping: undefined,
        expectedShippingCents: null,
      }),
    );
    expect(row.shippingQuote).toBeNull();
    expect(econt.labels).toHaveLength(0);
  });
});

/* ---------------------------------------------------------- Waybills */

describe("waybills", () => {
  function waybill(orderId: string, patch: Record<string, string> = {}) {
    const data = new FormData();
    const values: Record<string, string> = {
      orderId,
      receiverName: "Мария Иванова",
      receiverPhone: "0888123456",
      deliveryTo: "office",
      officeCode: "1127",
      parcelIndex: "0",
      deliveryPayer: "receiver",
      packCount: "1",
      weightKg: "1",
      lengthCm: "20",
      widthCm: "20",
      heightCm: "10",
      description: "Кутия",
      paymentMode: "prepaid",
      quotedTotalCents: "400",
      knownShipments: "0",
      ...patch,
    };
    for (const [name, value] of Object.entries(values)) data.set(name, value);
    return data;
  }
  const shipments = (orderId: string) =>
    db
      .select()
      .from(schema.econtShipments)
      .where(eq(schema.econtShipments.orderId, orderId));

  it("validates first, then creates one, and records what Econt accepted", async () => {
    const row = await saved(await order());
    econt.labels.length = 0;
    expect(await admin.createEcontShipment(waybill(row.id))).toMatchObject({ ok: true });
    expect(econt.labels.map((l) => l.mode)).toEqual(["validate", "create"]);
    const [shipment] = await shipments(row.id);
    expect(shipment).toMatchObject({
      totalPriceCents: 400,
      codAmountCents: null,
      appliedServices: {
        sms: true,
        review: true,
        noPalletizeRequested: true,
        rejectOriginalPaySide: "receiver",
        rejectReturnPaySide: "receiver",
      },
    });
    // The price quoted to the customer is history and does not move.
    const [after] = await db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.id, row.id));
    expect(after.shippingQuoteCents).toBe(400);
  });

  it("creates one waybill for a double click", async () => {
    const row = await saved(await order());
    const before = econt.created;
    econt.delayMs = 30;
    const results = await Promise.all([
      admin.createEcontShipment(waybill(row.id)),
      admin.createEcontShipment(waybill(row.id)),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(econt.created - before).toBe(1);
    expect(await shipments(row.id)).toHaveLength(1);
  });

  it("blocks a retry when the answer is lost, until someone has checked", async () => {
    const row = await saved(await order());
    const before = econt.created;
    econt.mode = "lost-create";
    expect(await admin.createEcontShipment(waybill(row.id))).toMatchObject({ ok: false });
    econt.mode = "up";
    expect(await admin.createEcontShipment(waybill(row.id))).toMatchObject({
      ok: false,
      message: expect.stringContaining("Проверете в e-Econt"),
    });
    expect(econt.created - before).toBe(1);

    const release = new FormData();
    release.set("orderId", row.id);
    release.set("parcelIndex", "0");
    expect(await admin.releaseEcontLock(release)).toMatchObject({ ok: true });
    expect(await admin.createEcontShipment(waybill(row.id))).toMatchObject({ ok: true });
  });

  it("does not create when the refusal terms are dropped or the price moved", async () => {
    const row = await saved(await order());
    const before = econt.created;
    econt.dropReturnTerms = true;
    expect(await admin.createEcontShipment(waybill(row.id))).toMatchObject({
      ok: false,
      message: expect.stringContaining("двете посоки"),
    });
    econt.dropReturnTerms = false;
    econt.pricePerKg = 2;
    expect(await admin.createEcontShipment(waybill(row.id))).toMatchObject({
      ok: false,
      message: expect.stringContaining("Цената"),
    });
    expect(econt.created).toBe(before);
  });

  it("refuses a parcel locker that contradicts the settings", async () => {
    const row = await saved(await order());
    expect(
      await admin.calculateEcontShipment(
        waybill(row.id, { deliveryTo: "aps", officeCode: "1702" }),
      ),
    ).toMatchObject({ ok: false, message: expect.stringContaining("не поддържа преглед") });
  });

  it("collects the goods once and never the delivery inside them", async () => {
    const row = await saved(await order());
    const cod = { paymentMode: "cod", codConfirmed: "on" };
    expect(
      await admin.createEcontShipment(waybill(row.id, { ...cod, codAmountEur: "24.00" })),
    ).toMatchObject({ ok: false, message: expect.stringContaining("включва и доставката") });
    expect(
      await admin.createEcontShipment(waybill(row.id, { ...cod, codAmountEur: "20.00" })),
    ).toMatchObject({ ok: true });
    expect(econt.labels.at(-1)!.label.services?.cdAmount).toBe(20);
  });

  it("bills the shop when the delivery is already paid", async () => {
    const row = await saved(await order());
    expect(
      await admin.createEcontShipment(waybill(row.id, { deliveryPayer: "sender" })),
    ).toMatchObject({ ok: true });
    const [shipment] = await shipments(row.id);
    expect(shipment).toMatchObject({ senderDueCents: 400, receiverDueCents: 0 });
  });

  it("follows a refused parcel and its return without touching the order", async () => {
    const row = await saved(await order());
    await admin.createEcontShipment(waybill(row.id));
    const [shipment] = await shipments(row.id);
    const data = new FormData();
    data.set("shipmentId", shipment.id);
    expect(await admin.refreshEcontStatus(data)).toMatchObject({
      ok: true,
      message: "Статус: Отказана",
    });
    const [after] = await shipments(row.id);
    expect(after).toMatchObject({
      statusCode: "REFUSED",
      returnShipmentNumber: "900",
      statusDetails: {
        returnShipment: { number: "900", receiverDueCents: 500, senderDueCents: 0 },
        codCollectedAt: null,
      },
    });
    const [unchanged] = await db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.id, row.id));
    expect(unchanged.status).toBe("NEW");
  });
});
