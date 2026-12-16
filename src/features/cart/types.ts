import type {
  CartTotals,
  FulfillmentKind,
  PromoResult,
} from "./pricing";

/** One cart line as the server priced it just now — safe to send to the browser. */
export type QuoteLine = {
  productId: string;
  name: string;
  slug: string;
  categoryName: string;
  categorySlug: string;
  imagePath: string | null;
  portions: string | null;
  /** Other settings chosen for this line; catalogue products have none yet. */
  options: { label: string; value: string }[];
  quantity: number;
  unitPriceCents: number | null;
  lineTotalCents: number | null;
  promoEligible: boolean;
  pickupAllowed: boolean;
  shippingAllowed: boolean;
};

export type CartQuote = {
  lines: QuoteLine[];
  /** Products in the browser's cart that can no longer be ordered. */
  unavailable: { productId: string; name: string | null }[];
  promo: PromoResult | null;
  totals: CartTotals;
  fulfillment: {
    methods: FulfillmentKind[];
    blockers: Partial<Record<FulfillmentKind, string[]>>;
    /** Why the shop itself does not offer a method it has switched on. */
    notes: Partial<Record<FulfillmentKind, string>>;
  };
};
