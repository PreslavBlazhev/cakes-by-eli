import { describe, expect, it } from "vitest";

import { netLineCents } from "@/features/cart/pricing";
import {
  MAX_PARCELS,
  missingShippingData,
  planParcels,
  splitCents,
} from "@/features/shipping/packing";
import type { ShippingLine } from "@/features/shipping/packing";

const line = (patch: Partial<ShippingLine> = {}): ShippingLine => ({
  productId: "a",
  name: "Кутия",
  quantity: 1,
  goodsCents: 1000,
  weightKg: 1,
  packExtraKg: 0.2,
  lengthCm: 30,
  widthCm: 20,
  heightCm: 10,
  packageCount: 1,
  separately: false,
  combinable: true,
  ...patch,
});

function parcels(lines: ShippingLine[]) {
  const plan = planParcels(lines);
  if (!plan.ok) throw new Error(plan.code);
  return plan.parcels;
}

describe("planning parcels", () => {
  it("adds the packaging weight and keeps the packed size", () => {
    expect(parcels([line()])).toEqual([
      expect.objectContaining({
        weightKg: 1.2,
        lengthCm: 30,
        widthCm: 20,
        heightCm: 10,
        packCount: 1,
        goodsCents: 1000,
      }),
    ]);
  });

  it("puts several units in one parcel that holds their full volume", () => {
    const [parcel, ...rest] = parcels([line({ quantity: 4, goodsCents: 4000 })]);
    expect(rest).toHaveLength(0);
    expect(parcel.weightKg).toBe(4.8);
    expect(parcel.lengthCm * parcel.widthCm * parcel.heightCm).toBeGreaterThanOrEqual(
      4 * 30 * 20 * 10,
    );
    expect(parcel.contents).toEqual([{ productId: "a", name: "Кутия", quantity: 4 }]);
  });

  it("combines different products", () => {
    const result = parcels([line(), line({ productId: "b", name: "Торта", weightKg: 2 })]);
    expect(result).toHaveLength(1);
    expect(result[0].weightKg).toBe(3.4);
    expect(result[0].contents).toHaveLength(2);
  });

  it("gives every unit of a separate product its own parcel, with exact goods value", () => {
    const result = parcels([line({ quantity: 3, separately: true, goodsCents: 1000 })]);
    expect(result.map((p) => p.goodsCents)).toEqual([334, 333, 333]);
    expect(result.map((p) => p.index)).toEqual([0, 1, 2]);
  });

  it("keeps a non-combinable product apart from the others", () => {
    const result = parcels([
      line({ productId: "x", combinable: false }),
      line(),
      line({ productId: "b" }),
    ]);
    expect(result).toHaveLength(2);
    expect(result[0].contents.map((c) => c.productId)).toEqual(["a", "b"]);
    expect(result[1].contents.map((c) => c.productId)).toEqual(["x"]);
  });

  it("counts the packages of a product made of several", () => {
    const [parcel] = parcels([line({ packageCount: 2, quantity: 2 })]);
    expect(parcel.packCount).toBe(4);
  });

  it("splits what is heavier than one Econt parcel", () => {
    const result = parcels([
      line({ weightKg: 20, packExtraKg: 0, quantity: 5, goodsCents: 5000 }),
    ]);
    expect(result.map((p) => p.weightKg)).toEqual([40, 40, 20]);
    expect(result.reduce((sum, p) => sum + p.goodsCents, 0)).toBe(5000);
  });

  it("refuses a unit over the limit and too many parcels", () => {
    expect(planParcels([line({ weightKg: 51 })])).toMatchObject({
      ok: false,
      code: "TOO_HEAVY",
    });
    expect(
      planParcels([line({ separately: true, quantity: MAX_PARCELS + 1 })]),
    ).toMatchObject({ ok: false, code: "TOO_MANY_PARCELS" });
  });

  it("names the products without weight or size instead of estimating", () => {
    expect(
      planParcels([
        line(),
        line({ productId: "b", name: "Торта", weightKg: null, heightCm: 0 }),
      ]),
    ).toEqual({
      ok: false,
      code: "INCOMPLETE_PRODUCT",
      incomplete: [{ productId: "b", name: "Торта", missing: ["weight", "size"] }],
    });
    expect(missingShippingData(line({ weightKg: -1 }))).toEqual(["weight"]);
  });
});

describe("money per parcel", () => {
  it("splits cents without losing any", () => {
    expect(splitCents(100, 3)).toEqual([34, 33, 33]);
    expect(splitCents(0, 2)).toEqual([0, 0]);
  });

  it("spreads the promo discount so the lines add up to the total", () => {
    const priced = [
      { lineTotalCents: 333, promoEligible: true },
      { lineTotalCents: 1000, promoEligible: false },
      { lineTotalCents: 334, promoEligible: true },
      { lineTotalCents: null, promoEligible: true },
    ] as never;
    const net = netLineCents(priced, { eligibleCents: 667, discountCents: 67 });
    expect(net[1]).toBe(1000);
    expect(net[3]).toBeNull();
    expect((net[0] ?? 0) + (net[2] ?? 0)).toBe(600);
  });
});
