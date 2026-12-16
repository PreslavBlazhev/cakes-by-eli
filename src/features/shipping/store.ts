"use client";

import { useSyncExternalStore } from "react";

import { isEcontMethod } from "./types";
import type { EcontMethod } from "./types";

/**
 * The delivery the customer is looking at, carried from the product page
 * through the cart to the checkout. Only a town and a method — names, phones
 * and addresses are never stored in the browser.
 */
export type ShippingChoice = {
  cityId: number | null;
  cityName: string;
  postCode: string;
  method: EcontMethod | null;
};

const KEY = "cbe:shipping:v1";
const EVENT = "cbe:shipping-change";
const EMPTY: ShippingChoice = { cityId: null, cityName: "", postCode: "", method: null };

let cachedRaw: string | null | undefined;
let cached: ShippingChoice = EMPTY;

function parse(raw: string | null): ShippingChoice {
  if (!raw) return EMPTY;
  try {
    const value = JSON.parse(raw) as Partial<ShippingChoice>;
    const cityId = Number.isInteger(value.cityId) && value.cityId! > 0 ? value.cityId! : null;
    return {
      cityId,
      cityName: cityId && typeof value.cityName === "string" ? value.cityName : "",
      postCode: cityId && typeof value.postCode === "string" ? value.postCode : "",
      method: isEcontMethod(value.method) ? value.method : null,
    };
  } catch {
    return EMPTY;
  }
}

function read(): ShippingChoice {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return cached;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parse(raw);
  }
  return cached;
}

function subscribe(callback: () => void) {
  window.addEventListener(EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

export function useShippingChoice(): ShippingChoice {
  return useSyncExternalStore(subscribe, read, () => EMPTY);
}

export function setShippingChoice(patch: Partial<ShippingChoice>): void {
  const next = { ...read(), ...patch };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private mode: the choice still holds for this page view.
    cached = next;
  }
  window.dispatchEvent(new Event(EVENT));
}
