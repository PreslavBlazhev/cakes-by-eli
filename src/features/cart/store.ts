"use client";

import { useSyncExternalStore } from "react";

import { MAX_CART_LINES, MAX_LINE_QUANTITY, sanitizeQuantity } from "./pricing";

/**
 * The cart lives in localStorage, so it survives a reload and closing the
 * browser. It holds only what was chosen — product ids and quantities, plus
 * the name, picture and price seen at the time, used to draw the cart before
 * the server's fresh quote arrives and to notice a price change. Nothing in
 * here is trusted when the order is sent.
 *
 * No personal data is kept: the checkout form fields stay in memory.
 */

const KEY = "cbe:cart:v1";
const EVENT = "cbe:cart-change";

export type StoredCartLine = {
  productId: string;
  quantity: number;
  name: string;
  slug: string;
  categorySlug: string;
  imagePath: string | null;
  portions: string | null;
  /** The unit price the customer last saw; null = price after agreement. */
  seenUnitPriceCents: number | null;
  addedAt: number;
};

export type CartState = {
  version: 1;
  lines: StoredCartLine[];
  promoCode: string;
};

const EMPTY: CartState = { version: 1, lines: [], promoCode: "" };

let cachedRaw: string | null | undefined;
let cachedState: CartState = EMPTY;

function parse(raw: string | null): CartState {
  if (!raw) return EMPTY;
  try {
    const value = JSON.parse(raw) as Partial<CartState>;
    if (value?.version !== 1 || !Array.isArray(value.lines)) return EMPTY;
    const lines: StoredCartLine[] = [];
    for (const line of value.lines) {
      const quantity = sanitizeQuantity(line?.quantity);
      if (!quantity || typeof line?.productId !== "string") continue;
      lines.push({
        productId: line.productId,
        quantity,
        name: typeof line.name === "string" ? line.name : "",
        slug: typeof line.slug === "string" ? line.slug : "",
        categorySlug:
          typeof line.categorySlug === "string" ? line.categorySlug : "",
        imagePath: typeof line.imagePath === "string" ? line.imagePath : null,
        portions: typeof line.portions === "string" ? line.portions : null,
        seenUnitPriceCents:
          typeof line.seenUnitPriceCents === "number"
            ? line.seenUnitPriceCents
            : null,
        addedAt: typeof line.addedAt === "number" ? line.addedAt : 0,
      });
    }
    return {
      version: 1,
      lines: lines.slice(0, MAX_CART_LINES),
      promoCode: typeof value.promoCode === "string" ? value.promoCode : "",
    };
  } catch {
    return EMPTY;
  }
}

export function readCart(): CartState {
  if (typeof window === "undefined") return EMPTY;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedState = parse(raw);
  }
  return cachedState;
}

function write(next: CartState) {
  if (typeof window === "undefined") return;
  try {
    if (next.lines.length === 0 && !next.promoCode) {
      window.localStorage.removeItem(KEY);
    } else {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    }
  } catch {
    // Private mode or a full quota: the cart still works for this page view.
    cachedRaw = JSON.stringify(next);
    cachedState = next;
  }
  window.dispatchEvent(new Event(EVENT));
}

function update(change: (state: CartState) => CartState) {
  write(change(readCart()));
}

function subscribe(callback: () => void) {
  window.addEventListener(EVENT, callback);
  // Another tab changed the cart.
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

/** The cart, live. Empty during server rendering and the first paint. */
export function useCart(): CartState {
  return useSyncExternalStore(subscribe, readCart, () => EMPTY);
}

export function cartItemCount(state: CartState): number {
  return state.lines.reduce((sum, line) => sum + line.quantity, 0);
}

export type AddToCartItem = Omit<StoredCartLine, "quantity" | "addedAt">;

/**
 * Same product with the same settings adds to the existing line; catalogue
 * products have no per-line settings yet, so the product id is the line key.
 */
export function addToCart(item: AddToCartItem, quantity = 1): void {
  const amount = sanitizeQuantity(quantity) ?? 1;
  update((state) => {
    const existing = state.lines.find((line) => line.productId === item.productId);
    if (existing) {
      return {
        ...state,
        lines: state.lines.map((line) =>
          line.productId === item.productId
            ? {
                ...line,
                ...item,
                quantity: Math.min(MAX_LINE_QUANTITY, line.quantity + amount),
              }
            : line,
        ),
      };
    }
    if (state.lines.length >= MAX_CART_LINES) return state;
    return {
      ...state,
      lines: [...state.lines, { ...item, quantity: amount, addedAt: Date.now() }],
    };
  });
}

export function setLineQuantity(productId: string, quantity: number): void {
  const amount = sanitizeQuantity(quantity);
  if (!amount) return;
  update((state) => ({
    ...state,
    lines: state.lines.map((line) =>
      line.productId === productId ? { ...line, quantity: amount } : line,
    ),
  }));
}

export function removeLine(productId: string): void {
  update((state) => ({
    ...state,
    lines: state.lines.filter((line) => line.productId !== productId),
  }));
}

export function removeLines(productIds: readonly string[]): void {
  if (productIds.length === 0) return;
  const drop = new Set(productIds);
  update((state) => ({
    ...state,
    lines: state.lines.filter((line) => !drop.has(line.productId)),
  }));
}

export function setPromoCode(code: string): void {
  update((state) => ({ ...state, promoCode: code.trim().slice(0, 40) }));
}

/**
 * Takes the names, pictures and prices from a fresh server quote, so the next
 * comparison is against what the customer has now been shown.
 */
export function acceptQuotedDetails(
  lines: readonly {
    productId: string;
    name: string;
    slug: string;
    categorySlug: string;
    imagePath: string | null;
    portions: string | null;
    unitPriceCents: number | null;
  }[],
): void {
  const byId = new Map(lines.map((line) => [line.productId, line]));
  update((state) => ({
    ...state,
    lines: state.lines.map((line) => {
      const fresh = byId.get(line.productId);
      if (!fresh) return line;
      return {
        ...line,
        name: fresh.name,
        slug: fresh.slug,
        categorySlug: fresh.categorySlug,
        imagePath: fresh.imagePath,
        portions: fresh.portions,
        seenUnitPriceCents: fresh.unitPriceCents,
      };
    }),
  }));
}

export function clearCart(): void {
  write(EMPTY);
}
