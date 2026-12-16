import { z } from "zod";

import type { EcontSenderEnv } from "@/lib/env";

/**
 * The owner's choices from „Настройки → Еконт“, kept in `econt_settings`.
 * Credentials are never here — they stay in the environment.
 *
 * An empty sender field falls back to its ECONT_SENDER_* variable, so an
 * installation configured through the environment keeps working unchanged.
 */

const text = (max: number) => z.string().trim().max(max).catch("").default("");
const flag = (value: boolean) => z.boolean().catch(value).default(value);
const cityId = z.number().int().positive().nullable().catch(null).default(null);

const place = {
  officeCode: text(20),
  cityId,
  cityName: text(80),
  postCode: text(12),
  quarter: text(120),
  street: text(120),
  streetNum: text(20),
  other: text(240),
};

/** Wording from the owner's brief; not shown until the owner approves it. */
export const PROPOSED_RETURN_NOTICE =
  "При отказ на пратката транспортните разходи за изпращане и връщане могат да бъдат за сметка на получателя съгласно приложимите условия за доставка и законодателството. Това не ограничава правата Ви при дефектни или неправилно доставени продукти.";

export const econtSettingsSchema = z.object({
  senderName: text(120),
  senderPhone: text(24),
  senderAgentName: text(80),
  /** "" = whatever the environment says. */
  senderFrom: z.enum(["", "office", "address"]).catch("").default(""),
  sender: z.object(place).prefault({}),

  returnTo: z.enum(["sender", "office", "address"]).catch("sender").default("sender"),
  returnPlace: z.object(place).prefault({}),

  methodOffice: flag(true),
  methodAddress: flag(true),
  methodAps: flag(true),

  smsNotification: flag(true),
  allowReview: flag(true),
  /** Econt ignores review and refusal instructions for parcel lockers. */
  apsWithoutReview: flag(false),
  noPalletize: flag(true),

  rejectReceiverPays: flag(true),
  /** The owner has confirmed the refusal terms with Econt for this account. */
  rejectConfirmed: flag(false),
  rejectWithoutReview: flag(false),
  returnIfNotTakenDays: z.number().int().min(1).max(30).nullable().catch(null).default(null),

  deliveryPayer: z.enum(["receiver", "sender"]).catch("receiver").default("receiver"),
  quoteWithCod: flag(true),
  allowOrderWithoutQuote: flag(true),

  returnNotice: text(800),
  returnNoticeApproved: flag(false),
});

export type EcontSettings = z.infer<typeof econtSettingsSchema>;

export function parseEcontSettings(value: unknown): EcontSettings {
  const parsed = econtSettingsSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : econtSettingsSchema.parse({});
}

export type SenderConfig = EcontSenderEnv;

/** The sender actually used: the admin panel first, then the environment. */
export function resolveSender(settings: EcontSettings, source: SenderConfig): SenderConfig {
  const common = {
    ECONT_SENDER_NAME: settings.senderName || source.ECONT_SENDER_NAME,
    ECONT_SENDER_PHONE: settings.senderPhone || source.ECONT_SENDER_PHONE,
    ECONT_SENDER_AGENT_NAME: settings.senderAgentName || source.ECONT_SENDER_AGENT_NAME,
  };
  if (settings.senderFrom === "office") {
    return {
      ...common,
      ECONT_SENDER_OFFICE_CODE: settings.sender.officeCode || undefined,
      ECONT_SENDER_CITY_ID: undefined,
      ECONT_SENDER_CITY_NAME: undefined,
      ECONT_SENDER_POST_CODE: undefined,
      ECONT_SENDER_QUARTER: undefined,
      ECONT_SENDER_STREET: undefined,
      ECONT_SENDER_STREET_NUM: undefined,
      ECONT_SENDER_OTHER: undefined,
    };
  }
  if (settings.senderFrom === "address") {
    const { sender } = settings;
    return {
      ...common,
      ECONT_SENDER_OFFICE_CODE: undefined,
      ECONT_SENDER_CITY_ID: sender.cityId ?? undefined,
      ECONT_SENDER_CITY_NAME: sender.cityName || undefined,
      ECONT_SENDER_POST_CODE: sender.postCode || undefined,
      ECONT_SENDER_QUARTER: sender.quarter || undefined,
      ECONT_SENDER_STREET: sender.street || undefined,
      ECONT_SENDER_STREET_NUM: sender.streetNum || undefined,
      ECONT_SENDER_OTHER: sender.other || undefined,
    };
  }
  return {
    ...common,
    ECONT_SENDER_CITY_ID: source.ECONT_SENDER_CITY_ID,
    ECONT_SENDER_CITY_NAME: source.ECONT_SENDER_CITY_NAME,
    ECONT_SENDER_POST_CODE: source.ECONT_SENDER_POST_CODE,
    ECONT_SENDER_QUARTER: source.ECONT_SENDER_QUARTER,
    ECONT_SENDER_STREET: source.ECONT_SENDER_STREET,
    ECONT_SENDER_STREET_NUM: source.ECONT_SENDER_STREET_NUM,
    ECONT_SENDER_OTHER: source.ECONT_SENDER_OTHER,
    ECONT_SENDER_OFFICE_CODE: source.ECONT_SENDER_OFFICE_CODE,
  };
}

export type DeliveryKind = "office" | "address" | "aps";

/** Services and instructions to ask Econt for. */
export type LabelOptions = {
  sms: boolean;
  review: boolean;
  noPalletize: boolean;
  payer: "receiver" | "sender";
  returns: {
    to: EcontSettings["returnTo"];
    place: EcontSettings["returnPlace"];
    /** Receiver pays both directions after a refusal. */
    receiverPays: boolean;
    withoutReview: boolean;
    notTakenDays: number | null;
  } | null;
};

/** Refusal terms apply on the live account only once confirmed with Econt. */
export function refusalTermsActive(
  settings: EcontSettings,
  environment: "demo" | "production",
): boolean {
  return (
    settings.rejectReceiverPays &&
    (environment === "demo" || settings.rejectConfirmed)
  );
}

/**
 * Null when the owner's settings cannot be honoured for this kind of delivery
 * — parcel lockers take neither review nor refusal instructions — and the
 * owner has not explicitly accepted that.
 */
export function labelOptions(
  settings: EcontSettings,
  kind: DeliveryKind,
  environment: "demo" | "production",
  payer: "receiver" | "sender" = settings.deliveryPayer,
): LabelOptions | null {
  const receiverPays = refusalTermsActive(settings, environment);
  const needsInstruction =
    receiverPays ||
    settings.returnTo !== "sender" ||
    settings.returnIfNotTakenDays !== null;

  if (kind === "aps") {
    if ((settings.allowReview || needsInstruction) && !settings.apsWithoutReview) return null;
    return {
      sms: settings.smsNotification,
      review: false,
      noPalletize: settings.noPalletize,
      payer,
      returns: null,
    };
  }

  return {
    sms: settings.smsNotification,
    review: settings.allowReview,
    noPalletize: settings.noPalletize,
    payer,
    returns: needsInstruction
      ? {
          to: settings.returnTo,
          place: settings.returnPlace,
          receiverPays,
          withoutReview: receiverPays && settings.rejectWithoutReview,
          notTakenDays: settings.returnIfNotTakenDays,
        }
      : null,
  };
}

export const APS_REVIEW_MESSAGE =
  "Еконтомат не поддържа преглед на пратката, затова не се предлага за тази поръчка.";

/** Which Econt methods the shop offers, and why a switched-on one is not. */
export function shopMethods(
  settings: EcontSettings,
  environment: "demo" | "production",
): {
  methods: ("ECONT_OFFICE" | "ECONT_ADDRESS" | "ECONT_APS")[];
  notes: Partial<Record<"ECONT_APS", string>>;
} {
  const methods: ("ECONT_OFFICE" | "ECONT_ADDRESS" | "ECONT_APS")[] = [];
  const notes: Partial<Record<"ECONT_APS", string>> = {};
  if (settings.methodOffice) methods.push("ECONT_OFFICE");
  if (settings.methodAddress) methods.push("ECONT_ADDRESS");
  if (settings.methodAps) {
    if (labelOptions(settings, "aps", environment)) methods.push("ECONT_APS");
    else notes.ECONT_APS = APS_REVIEW_MESSAGE;
  }
  return { methods, notes };
}
