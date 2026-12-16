/**
 * Turns cart lines into the parcels that will actually travel — pure, no I/O.
 *
 * Delivery is priced per parcel, never by adding up per-product prices. Units
 * that may share a parcel go into one box; a unit that must travel alone gets
 * its own; a pile heavier than one Econt parcel is split. Nothing is guessed:
 * a product without a weight or a packed size is reported, not estimated.
 */

/** Econt: „pack — Parcel (up to 50kg)“. Heavier becomes palletised cargo. */
export const MAX_PARCEL_KG = 50;
/** More than this in one order is arranged with the customer by phone. */
export const MAX_PARCELS = 10;

export type ShippingLine = {
  productId: string;
  name: string;
  quantity: number;
  /** Line total after discounts; null when the price is agreed later. */
  goodsCents: number | null;
  weightKg: number | null;
  packExtraKg: number | null;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
  /** Packages one unit is delivered in. */
  packageCount: number;
  separately: boolean;
  combinable: boolean;
};

export type PlannedParcel = {
  index: number;
  weightKg: number;
  /** Outer size of the whole shipment. */
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  packCount: number;
  goodsCents: number;
  contents: { productId: string; name: string; quantity: number }[];
};

export type MissingField = "weight" | "size";

export type ParcelPlan =
  | { ok: true; parcels: PlannedParcel[] }
  | {
      ok: false;
      code: "INCOMPLETE_PRODUCT";
      incomplete: { productId: string; name: string; missing: MissingField[] }[];
    }
  | { ok: false; code: "TOO_MANY_PARCELS" | "TOO_HEAVY"; name?: string };

const positive = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

const round2 = (value: number) => Math.round(value * 100) / 100;

/** What an Econt price needs and this product does not have yet. */
export function missingShippingData(product: {
  weightKg: number | null;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
}): MissingField[] {
  const missing: MissingField[] = [];
  if (!positive(product.weightKg)) missing.push("weight");
  if (
    !positive(product.lengthCm) ||
    !positive(product.widthCm) ||
    !positive(product.heightCm)
  ) {
    missing.push("size");
  }
  return missing;
}

/** The same check on a product as stored, where weights are decimal strings. */
export function missingProductData(product: {
  shipWeightKg: string | null;
  shipLengthCm: number | null;
  shipWidthCm: number | null;
  shipHeightCm: number | null;
}): MissingField[] {
  return missingShippingData({
    weightKg: product.shipWeightKg === null ? null : Number(product.shipWeightKg),
    lengthCm: product.shipLengthCm,
    widthCm: product.shipWidthCm,
    heightCm: product.shipHeightCm,
  });
}

/** Splits cents into `parts` whole amounts that add up exactly. */
export function splitCents(total: number, parts: number): number[] {
  const base = Math.floor(total / parts);
  const rest = total - base * parts;
  return Array.from({ length: parts }, (_, i) => base + (i < rest ? 1 : 0));
}

type Box = { l: number; w: number; h: number };

/**
 * The smallest box that holds both, placing the new one beside, behind or on
 * top. Desserts stay upright: a height never becomes a length.
 */
function join(a: Box, b: Box): Box {
  const options: Box[] = [];
  for (const [l, w] of [
    [b.l, b.w],
    [b.w, b.l],
  ]) {
    options.push(
      { l: a.l + l, w: Math.max(a.w, w), h: Math.max(a.h, b.h) },
      { l: Math.max(a.l, l), w: a.w + w, h: Math.max(a.h, b.h) },
      { l: Math.max(a.l, l), w: Math.max(a.w, w), h: a.h + b.h },
    );
  }
  const volume = (x: Box) => x.l * x.w * x.h;
  const longest = (x: Box) => Math.max(x.l, x.w, x.h);
  return options.reduce((best, x) =>
    volume(x) < volume(best) ||
    (volume(x) === volume(best) && longest(x) < longest(best))
      ? x
      : best,
  );
}

type Unit = {
  line: ShippingLine;
  box: Box;
  kg: number;
  goodsCents: number;
};

function buildParcel(index: number, units: Unit[]): PlannedParcel {
  const contents = new Map<string, PlannedParcel["contents"][number]>();
  let kg = 0;
  let goodsCents = 0;
  let outer: Box | null = null;
  let packages = 0;

  for (const unit of units) {
    const { line, box } = unit;
    kg += unit.kg;
    goodsCents += unit.goodsCents;
    const entry = contents.get(line.productId);
    if (entry) entry.quantity += 1;
    else
      contents.set(line.productId, {
        productId: line.productId,
        name: line.name,
        quantity: 1,
      });

    for (let i = 0; i < line.packageCount; i += 1) {
      outer = outer ? join(outer, box) : box;
      packages += 1;
    }
  }

  const size = outer!;
  // Products made of several packages keep them; everything else is put in
  // one box, so it is one package for the courier.
  const severalPackages = units.some((unit) => unit.line.packageCount > 1);

  return {
    index,
    weightKg: round2(kg),
    lengthCm: size.l,
    widthCm: size.w,
    heightCm: size.h,
    packCount: severalPackages ? packages : 1,
    goodsCents,
    contents: [...contents.values()],
  };
}

export function planParcels(lines: readonly ShippingLine[]): ParcelPlan {
  const incomplete = lines
    .map((line) => ({
      productId: line.productId,
      name: line.name,
      missing: missingShippingData(line),
    }))
    .filter((line) => line.missing.length > 0);
  if (incomplete.length > 0) {
    return { ok: false, code: "INCOMPLETE_PRODUCT", incomplete };
  }

  /** Units in one group may share a box. */
  const groups: Unit[][] = [];
  const shared: Unit[] = [];

  for (const line of lines) {
    const kg = line.weightKg! + Math.max(0, line.packExtraKg ?? 0);
    if (kg > MAX_PARCEL_KG) return { ok: false, code: "TOO_HEAVY", name: line.name };

    const goods = splitCents(line.goodsCents ?? 0, line.quantity);
    const units = goods.map<Unit>((goodsCents) => ({
      line,
      kg,
      goodsCents,
      box: { l: line.lengthCm!, w: line.widthCm!, h: line.heightCm! },
    }));

    if (line.separately) {
      if (groups.length + units.length > MAX_PARCELS) {
        return { ok: false, code: "TOO_MANY_PARCELS" };
      }
      for (const unit of units) groups.push([unit]);
    } else if (!line.combinable || line.packageCount > 1) {
      groups.push(units);
    } else {
      shared.push(...units);
    }
  }
  if (shared.length > 0) groups.unshift(shared);

  const boxes: Unit[][] = [];
  for (const group of groups) {
    let current: Unit[] = [];
    let kg = 0;
    for (const unit of group) {
      if (current.length > 0 && kg + unit.kg > MAX_PARCEL_KG) {
        boxes.push(current);
        current = [];
        kg = 0;
      }
      current.push(unit);
      kg += unit.kg;
    }
    if (current.length > 0) boxes.push(current);
  }

  if (boxes.length > MAX_PARCELS) return { ok: false, code: "TOO_MANY_PARCELS" };
  return { ok: true, parcels: boxes.map((units, i) => buildParcel(i, units)) };
}
