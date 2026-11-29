import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Cart orders end to end against a real PostgreSQL (a throwaway PGlite built
 * from the production migrations): migration 0007, server-side pricing with
 * ELI10, one order with several lines, duplicate protection, tampered input,
 * and old single-product orders still reading correctly.
 *
 * The promo period is exercised with a faked `Date` only — the real campaign
 * dates and the system clock are untouched.
 */

const tmpDir = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), "cbe-cart-")),
  "pglite",
);

process.env.PGLITE_DIR = tmpDir;
process.env.DATABASE_URL = "";
process.env.EMAIL_PROVIDER = "console";
process.env.OWNER_NOTIFICATION_EMAIL = "owner@example.com";
process.env.APP_URL = "http://localhost:3000";

type Db = Awaited<typeof import("@/db/client")>["db"];
type Schema = typeof import("@/db/schema");
type Actions = typeof import("@/server/cart/actions");

let db: Db;
let schema: Schema;
let actions: Actions;
let sqlTag: typeof import("drizzle-orm")["sql"];
let eq: typeof import("drizzle-orm")["eq"];

const ids = {
  xmasCookies: "",
  xmasBoxes: "",
  plainCookies: "",
  cakes: "",
  cookie: "",
  box: "",
  cake: "",
  plainCookie: "",
  quoted: "",
  colourA: "",
  colourB: "",
};

const MIGRATION_0007 = path.join(
  process.cwd(),
  "drizzle",
  "0007_cart_promo_food_colourings.sql",
);

async function runMigration0007() {
  const text = fs.readFileSync(MIGRATION_0007, "utf8");
  for (const statement of text.split("--> statement-breakpoint")) {
    if (statement.replace(/--.*$/gm, "").trim()) {
      await db.execute(sqlTag.raw(statement));
    }
  }
}

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});

  const client = await import("@/db/client");
  db = client.db;
  schema = await import("@/db/schema");
  ({ sql: sqlTag, eq } = await import("drizzle-orm"));

  const { migrate } = await import("drizzle-orm/pglite/migrator");
  await migrate(db as never, {
    migrationsFolder: path.join(process.cwd(), "drizzle"),
  });

  // The real category names and slugs from the live site.
  const cats = await db
    .insert(schema.categories)
    .values([
      { slug: "dekorirani-biskvitki", name: "Коледни декорирани бисквитки", sortOrder: 1 },
      { slug: "koledni-sladki-i-praznichni-kutii", name: "Коледни сладки и празнични кутии", sortOrder: 2 },
      { slug: "dekorirani-biskviti", name: "Декорирани бисквити", sortOrder: 3 },
      { slug: "torti", name: "Торти", sortOrder: 4 },
    ])
    .returning({ id: schema.categories.id, slug: schema.categories.slug });
  const bySlug = new Map(cats.map((c) => [c.slug, c.id]));
  ids.xmasCookies = bySlug.get("dekorirani-biskvitki")!;
  ids.xmasBoxes = bySlug.get("koledni-sladki-i-praznichni-kutii")!;
  ids.plainCookies = bySlug.get("dekorirani-biskviti")!;
  ids.cakes = bySlug.get("torti")!;

  const rows = await db
    .insert(schema.products)
    .values([
      { slug: "zimna-prikazka", name: "Зимна приказка", categoryId: ids.xmasCookies, basePriceCents: 2500, shippingAllowed: true, shipWeightKg: "0.40" },
      { slug: "praznichna-kutiya", name: "Празнична кутия", categoryId: ids.xmasBoxes, basePriceCents: 5000, shippingAllowed: true, shipWeightKg: "1.10" },
      { slug: "torta", name: "Шоколадова торта", categoryId: ids.cakes, basePriceCents: 4000, shippingAllowed: false },
      { slug: "biskvita", name: "Бисквита с име", categoryId: ids.plainCookies, basePriceCents: 1000, shippingAllowed: true },
      { slug: "po-dogovarqne", name: "Кутия по поръчка", categoryId: ids.xmasBoxes, basePriceCents: null, shippingAllowed: true },
      { slug: "s-otsvetiteli", name: "С оцветители", categoryId: ids.cakes, allergens: ["milk", "food_colourings", "gluten"] },
      { slug: "samo-otsvetiteli", name: "Само оцветители", categoryId: ids.cakes, allergens: ["food_colourings"] },
    ])
    .returning({ id: schema.products.id, slug: schema.products.slug });
  const product = new Map(rows.map((r) => [r.slug, r.id]));
  ids.cookie = product.get("zimna-prikazka")!;
  ids.box = product.get("praznichna-kutiya")!;
  ids.cake = product.get("torta")!;
  ids.plainCookie = product.get("biskvita")!;
  ids.quoted = product.get("po-dogovarqne")!;
  ids.colourA = product.get("s-otsvetiteli")!;
  ids.colourB = product.get("samo-otsvetiteli")!;

  actions = await import("@/server/cart/actions");
}, 120_000);

afterAll(() => {
  vi.useRealTimers();
  try {
    fs.rmSync(path.dirname(tmpDir), { recursive: true, force: true });
  } catch {
    // PGlite may still hold handles on Windows.
  }
});

/* ------------------------------------------------------------------ */

describe("migration 0007", () => {
  it("creates ELI10 with the real period, and resolves the two categories once they exist", async () => {
    const [before] = await db
      .select()
      .from(schema.promoCodes)
      .where(eq(schema.promoCodes.code, "ELI10"));
    expect(before.percent).toBe(10);
    expect(before.startsAt.toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(before.endsAt.toISOString()).toBe("2026-12-24T22:00:00.000Z");
    // The migration ran on an empty database.
    expect(before.categoryIds).toEqual([]);

    await runMigration0007();

    const [after] = await db
      .select()
      .from(schema.promoCodes)
      .where(eq(schema.promoCodes.code, "ELI10"));
    expect([...after.categoryIds].sort()).toEqual(
      [ids.xmasCookies, ids.xmasBoxes].sort(),
    );
    // „Декорирани бисквити“ looks similar but is not a Christmas category.
    expect(after.categoryIds).not.toContain(ids.plainCookies);
  });

  it("moves food colourings from the allergens to the flag and keeps the rest", async () => {
    // Products inserted after the migration still carry the old value.
    await runMigration0007();

    const rows = await db
      .select({
        id: schema.products.id,
        allergens: schema.products.allergens,
        flag: schema.products.hasFoodColourings,
      })
      .from(schema.products);
    const a = rows.find((r) => r.id === ids.colourA)!;
    const b = rows.find((r) => r.id === ids.colourB)!;
    const cake = rows.find((r) => r.id === ids.cake)!;

    expect(a).toMatchObject({ allergens: ["milk", "gluten"], flag: true });
    expect(b).toMatchObject({ allergens: [], flag: true });
    expect(cake.flag).toBe(false);
  });

  it("is safe to run again", async () => {
    const snapshot = async () =>
      JSON.stringify(
        await db
          .select({
            id: schema.products.id,
            allergens: schema.products.allergens,
            flag: schema.products.hasFoodColourings,
          })
          .from(schema.products)
          .orderBy(schema.products.slug),
      ) +
      JSON.stringify(
        (await db.select().from(schema.promoCodes)).map((p) => [p.code, [...p.categoryIds].sort()]),
      );
    const first = await snapshot();
    await runMigration0007();
    await runMigration0007();
    expect(await snapshot()).toBe(first);
  });

  it("a flag switched off in the admin stays off after a rerun", async () => {
    await db
      .update(schema.products)
      .set({ hasFoodColourings: false })
      .where(eq(schema.products.id, ids.colourA));
    await runMigration0007();
    const [row] = await db
      .select({ flag: schema.products.hasFoodColourings })
      .from(schema.products)
      .where(eq(schema.products.id, ids.colourA));
    expect(row.flag).toBe(false);
  });
});

/* ------------------------------------------------------------------ */

let keyCounter = 0;
function key() {
  keyCounter += 1;
  return `test-key-${String(keyCounter).padStart(8, "0")}-abcdef`;
}

function payload(overrides: Record<string, unknown> = {}) {
  return {
    items: [
      { productId: ids.cookie, quantity: 2 },
      { productId: ids.box, quantity: 1 },
      { productId: ids.plainCookie, quantity: 4 },
    ],
    promoCode: " eli10 ",
    idempotencyKey: key(),
    fulfillmentDate: "2026-12-20",
    occasion: "Коледа",
    notes: "",
    customerName: "Мария Иванова",
    customerPhone: "0888123456",
    customerEmail: "maria@example.com",
    preferredContact: "PHONE",
    fulfillmentMethod: "PICKUP",
    consent: true,
    ...overrides,
  };
}

function form(body: unknown) {
  const data = new FormData();
  data.set("payload", JSON.stringify(body));
  return data;
}

async function submit(body: unknown) {
  return actions.submitCartOrder({ status: "idle" }, form(body));
}

function at(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
}

describe("one order with several lines", () => {
  it("prices on the server, applies ELI10 to the Christmas lines only, and saves everything atomically", async () => {
    at("2026-12-10T10:00:00Z");

    const result = await submit(payload());
    expect(result.status).toBe("success");
    if (result.status !== "success") return;

    // 2 × 25 + 1 × 50 = 100 eligible; 4 × 10 = 40 not eligible.
    expect(result.pricing).toMatchObject({
      subtotalCents: 14000,
      discountCents: 1000,
      totalCents: 13000,
    });
    expect(result.pricing.promo).toMatchObject({
      code: "ELI10",
      percent: 10,
      eligibleCents: 10000,
    });
    expect(result.items).toHaveLength(3);

    const [order] = await db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.orderNumber, result.orderNumber));
    expect(order).toMatchObject({
      orderType: "CATALOG",
      quantity: 7,
      subtotalCents: 14000,
      discountCents: 1000,
      totalCents: 13000,
      estimatedPriceCents: 13000,
      promoCode: "ELI10",
      promoPercent: 10,
      promoEligibleCents: 10000,
      hasUnpricedItems: false,
      priceIsEstimate: false,
      productId: null,
    });

    const items = await db
      .select()
      .from(schema.orderItems)
      .where(eq(schema.orderItems.orderId, order.id))
      .orderBy(schema.orderItems.position);
    expect(
      items.map((i) => [i.productName, i.quantity, i.unitPriceCents, i.lineTotalCents, i.promoEligible]),
    ).toEqual([
      ["Зимна приказка", 2, 2500, 5000, true],
      ["Празнична кутия", 1, 5000, 5000, true],
      ["Бисквита с име", 4, 1000, 4000, false],
    ]);
    expect(items[0].categoryName).toBe("Коледни декорирани бисквитки");
  });

  it("ignores prices, categories and discounts sent by the browser", async () => {
    at("2026-12-10T10:00:00Z");
    const tampered = payload({
      items: [
        { productId: ids.cookie, quantity: 1, unitPriceCents: 1, priceCents: 1, categoryId: ids.xmasBoxes },
        { productId: ids.cake, quantity: 1, unitPriceCents: 1, categoryId: ids.xmasCookies },
      ],
      discountCents: 999999,
      promoPercent: 90,
      totalCents: 1,
      subtotalCents: 1,
    });
    const result = await submit(tampered);
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    // 25.00 eligible + 40.00 cake (not eligible even though the browser said so).
    expect(result.pricing).toMatchObject({
      subtotalCents: 6500,
      discountCents: 250,
      totalCents: 6250,
    });
  });

  it("refuses an order whose total changed since the customer saw it", async () => {
    at("2026-12-10T10:00:00Z");
    const result = await submit(
      payload({ items: [{ productId: ids.cookie, quantity: 1 }], expectedTotalCents: 1 }),
    );
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.message).toContain("Цените в количката се промениха");
    expect(result.quote?.totals.totalCents).toBe(2250);
  });

  it("returns the same order for a repeated submission with the same key", async () => {
    at("2026-12-10T10:00:00Z");
    const body = payload({ items: [{ productId: ids.box, quantity: 2 }] });
    const [first, second] = await Promise.all([submit(body), submit(body)]);
    const third = await submit(body);
    expect(first.status).toBe("success");
    expect(second.status).toBe("success");
    expect(third.status).toBe("success");
    if (first.status !== "success" || second.status !== "success" || third.status !== "success") return;
    expect(second.orderNumber).toBe(first.orderNumber);
    expect(third.orderNumber).toBe(first.orderNumber);

    const rows = await db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.idempotencyKey, body.idempotencyKey as string));
    expect(rows).toHaveLength(1);
  });

  it("keeps a product without a price as „след уточнение“, never 0 €", async () => {
    at("2026-12-10T10:00:00Z");
    const result = await submit(
      payload({
        items: [
          { productId: ids.quoted, quantity: 1 },
          { productId: ids.cookie, quantity: 1 },
        ],
      }),
    );
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    const quoted = result.items.find((i) => i.name === "Кутия по поръчка");
    expect(quoted?.unitPriceCents).toBeNull();
    expect(quoted?.lineTotalCents).toBeNull();
    expect(result.pricing.hasUnpricedItems).toBe(true);
    expect(result.pricing.totalCents).toBe(2250);
  });
});

describe("ELI10 at submission time", () => {
  const christmasOnly = () => payload({ items: [{ productId: ids.cookie, quantity: 1 }] });

  it("is refused one millisecond before 01.12.2026 00:00 Sofia time", async () => {
    at("2026-11-30T21:59:59.999Z");
    const result = await submit({ ...christmasOnly(), fulfillmentDate: "2026-12-05" });
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.fieldErrors.promoCode).toContain("важи от 01.12.2026");
  });

  it("applies from the first millisecond of 01.12.2026 Sofia time", async () => {
    at("2026-11-30T22:00:00.000Z");
    const result = await submit({ ...christmasOnly(), fulfillmentDate: "2026-12-05" });
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.pricing.discountCents).toBe(250);
  });

  it("still applies at 24.12.2026 23:59:59.999 Sofia time", async () => {
    at("2026-12-24T21:59:59.999Z");
    const result = await submit({ ...christmasOnly(), fulfillmentDate: "2026-12-24" });
    expect(result.status).toBe("success");
  });

  it("is refused from 25.12.2026 00:00 Sofia time", async () => {
    at("2026-12-24T22:00:00.000Z");
    const result = await submit({ ...christmasOnly(), fulfillmentDate: "2026-12-27" });
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.fieldErrors.promoCode).toContain("изтекъл");
  });

  it("is refused for a cart without Christmas products", async () => {
    at("2026-12-10T10:00:00Z");
    const result = await submit(
      payload({ items: [{ productId: ids.plainCookie, quantity: 5 }] }),
    );
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.fieldErrors.promoCode).toContain("Коледни декорирани бисквитки");
  });

  it("names an unknown code", async () => {
    at("2026-12-10T10:00:00Z");
    const result = await submit(payload({ promoCode: "ELI50" }));
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.message).toBe("Промокодът „ELI50“ не е валиден.");
  });
});

describe("delivery and date limits", () => {
  it("refuses courier delivery when one product cannot be shipped, naming it", async () => {
    at("2026-12-10T10:00:00Z");
    const result = await submit(
      payload({
        promoCode: "",
        items: [
          { productId: ids.cake, quantity: 1 },
          { productId: ids.box, quantity: 1 },
        ],
        fulfillmentMethod: "ECONT_OFFICE",
        shipping: { recipientName: "Мария", officeCode: "1234", officeName: "Плевен", cityName: "Плевен" },
      }),
    );
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.fieldErrors.fulfillmentMethod).toBe(
      "„Шоколадова торта“ не може да се изпраща с куриер.",
    );
  });

  it("refuses a date in the past", async () => {
    at("2026-12-10T10:00:00Z");
    const result = await submit(payload({ fulfillmentDate: "2026-12-09" }));
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.fieldErrors.fulfillmentDate).toContain("в миналото");
  });

  it("refuses a product that was hidden after it went into the cart", async () => {
    at("2026-12-10T10:00:00Z");
    await db
      .update(schema.products)
      .set({ availability: "HIDDEN" })
      .where(eq(schema.products.id, ids.plainCookie));
    const result = await submit(payload({ promoCode: "" }));
    await db
      .update(schema.products)
      .set({ availability: "ACTIVE" })
      .where(eq(schema.products.id, ids.plainCookie));
    expect(result.status).toBe("error");
    if (result.status !== "error") return;
    expect(result.message).toContain("„Бисквита с име“ вече не се предлага");
  });
});

describe("history does not move", () => {
  it("a stored order keeps its sums after the product, category and promo change", async () => {
    at("2026-12-10T10:00:00Z");
    const result = await submit(payload({ items: [{ productId: ids.cookie, quantity: 2 }] }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;

    await db.update(schema.products).set({ basePriceCents: 9900, name: "Друго име" }).where(eq(schema.products.id, ids.cookie));
    await db.update(schema.categories).set({ name: "Преименувана" }).where(eq(schema.categories.id, ids.xmasCookies));
    await db.update(schema.promoCodes).set({ percent: 50 }).where(eq(schema.promoCodes.code, "ELI10"));

    const { getOrder } = await import("@/server/queries/orders");
    const { orderItemsView, orderPricingView } = await import("@/features/orders/view");
    const [row] = await db
      .select({ id: schema.orders.id })
      .from(schema.orders)
      .where(eq(schema.orders.orderNumber, result.orderNumber));
    const data = await getOrder(row.id);
    const items = orderItemsView(data!.order, data!.items);
    const pricing = orderPricingView(data!.order);

    expect(items[0]).toMatchObject({
      name: "Зимна приказка",
      categoryName: "Коледни декорирани бисквитки",
      unitPriceCents: 2500,
      lineTotalCents: 5000,
    });
    expect(pricing).toMatchObject({
      subtotalCents: 5000,
      discountCents: 500,
      totalCents: 4500,
      promo: { code: "ELI10", percent: 10, eligibleCents: 5000 },
    });

    // Restore for any later test.
    await db.update(schema.products).set({ basePriceCents: 2500, name: "Зимна приказка" }).where(eq(schema.products.id, ids.cookie));
    await db.update(schema.promoCodes).set({ percent: 10 }).where(eq(schema.promoCodes.code, "ELI10"));
  });

  it("an old single-product order still opens with its estimate and no promo", async () => {
    const { orderItemsView, orderPricingView } = await import("@/features/orders/view");
    const { buildCatalogSnapshot } = await import("@/features/orders/snapshot");
    const snapshot = buildCatalogSnapshot({
      product: {
        id: ids.cake,
        name: "Шоколадова торта",
        slug: "torta",
        categoryId: ids.cakes,
        categoryName: "Торти",
        portions: "12 порции",
        basePriceCents: 4000,
      },
      quantity: 2,
    });
    const [old] = await db
      .insert(schema.orders)
      .values({
        orderNumber: "CBE-2026-90001",
        year: 2026,
        seq: 90001,
        orderType: "CATALOG",
        customerName: "Стар клиент",
        customerPhone: "0888000000",
        customerPhoneE164: "+359888000000",
        customerEmail: "old@example.com",
        quantity: 2,
        productId: ids.cake,
        snapshot,
        estimatedPriceCents: 8000,
        priceIsEstimate: true,
        qrToken: "old-order-token-000000000000000000",
      })
      .returning();

    const { getOrder } = await import("@/server/queries/orders");
    const data = await getOrder(old.id);
    expect(data?.items).toEqual([]);
    expect(orderItemsView(data!.order, data!.items)).toEqual([
      expect.objectContaining({
        name: "Шоколадова торта",
        quantity: 2,
        unitPriceCents: 4000,
        lineTotalCents: 8000,
        portions: "12 порции",
      }),
    ]);
    expect(orderPricingView(data!.order)).toMatchObject({
      totalCents: 8000,
      discountCents: 0,
      isEstimate: true,
      promo: null,
    });
  });
});

describe("notifications use the stored figures", () => {
  it("owner and customer e-mails list every line and say the code was applied", async () => {
    at("2026-12-10T10:00:00Z");
    const { ownerOrderEmail, customerOrderEmail } = await import("@/lib/email/templates");
    const { buildCartSnapshot } = await import("@/features/orders/snapshot");
    const snapshot = buildCartSnapshot({
      items: [
        { productId: ids.cookie, name: "Зимна приказка", slug: "z", categoryId: ids.xmasCookies, categoryName: "Коледни декорирани бисквитки", portions: null, options: [], quantity: 2, unitPriceCents: 2500, lineTotalCents: 5000, promoEligible: true },
        { productId: ids.plainCookie, name: "Бисквита <b>с име</b>", slug: "b", categoryId: ids.plainCookies, categoryName: "Декорирани бисквити", portions: null, options: [], quantity: 4, unitPriceCents: 1000, lineTotalCents: 4000, promoEligible: false },
      ],
      pricing: {
        subtotalCents: 9000,
        discountCents: 500,
        feesCents: 0,
        totalCents: 8500,
        hasUnpricedItems: false,
        promo: { code: "ELI10", percent: 10, label: "10% за коледни продукти", eligibleCents: 5000 },
      },
    });
    const data = {
      orderNumber: "CBE-2026-00077",
      orderType: "CATALOG" as const,
      status: "NEW" as const,
      customerName: "Мария",
      customerPhone: "0888123456",
      customerEmail: "maria@example.com",
      preferredContact: "PHONE" as const,
      fulfillmentDate: "2026-12-20",
      fulfillmentMethod: "PICKUP" as const,
      occasion: "",
      quantity: 6,
      notes: "",
      snapshot,
      attachmentCount: 0,
      shippingSummary: null,
      businessName: "Cakes by ELI",
      adminUrl: "http://localhost:3000/admin/orders/x",
      disclaimer: "Поръчката се счита за потвърдена след потвърждение от Cakes by ELI.",
    };

    for (const mail of [ownerOrderEmail(data), customerOrderEmail(data)]) {
      expect(mail.text).toContain("Зимна приказка");
      expect(mail.text).toContain("Промокод: ELI10 — успешно приложен");
      expect(mail.text).toContain("Отстъпка с ELI10 (10% за коледни продукти): −5,00");
      expect(mail.text).toMatch(/Крайна сума: 85,00/);
      expect(mail.text).toMatch(/Междинна сума: 90,00/);
      expect(mail.html).toContain("Бисквита &lt;b&gt;с име&lt;/b&gt;");
      expect(mail.html).not.toContain("<b>с име</b>");
    }
  });

  it("does not claim a promo on an order without one", async () => {
    const { customerOrderEmail } = await import("@/lib/email/templates");
    const { buildCartSnapshot } = await import("@/features/orders/snapshot");
    const snapshot = buildCartSnapshot({
      items: [
        { productId: ids.cake, name: "Шоколадова торта", slug: "t", categoryId: ids.cakes, categoryName: "Торти", portions: null, options: [], quantity: 1, unitPriceCents: 4000, lineTotalCents: 4000, promoEligible: false },
      ],
      pricing: { subtotalCents: 4000, discountCents: 0, feesCents: 0, totalCents: 4000, hasUnpricedItems: false, promo: null },
    });
    const mail = customerOrderEmail({
      orderNumber: "CBE-2026-00078",
      orderType: "CATALOG",
      status: "NEW",
      customerName: "Мария",
      customerPhone: "0888123456",
      customerEmail: "maria@example.com",
      preferredContact: "PHONE",
      fulfillmentDate: null,
      fulfillmentMethod: "PICKUP",
      occasion: "",
      quantity: 1,
      notes: "",
      snapshot,
      attachmentCount: 0,
      shippingSummary: null,
      businessName: "Cakes by ELI",
      adminUrl: "x",
      disclaimer: "x",
    });
    expect(mail.text).not.toContain("Промокод");
    expect(mail.text).toMatch(/Крайна сума: 40,00/);
  });
});
