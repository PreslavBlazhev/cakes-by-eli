/**
 * Types for the Econt Delivery API (ee.econt.com / demo.econt.com).
 *
 * Only the fields this application actually sends or reads are modelled; the
 * API returns considerably more and unknown keys are simply ignored.
 */

export type EcontCountry = {
  id?: number;
  code2?: string;
  code3?: string;
  name?: string;
  nameEn?: string;
  isEU?: boolean;
};

export type EcontCity = {
  id: number;
  country?: EcontCountry;
  postCode?: string;
  name: string;
  nameEn?: string;
  regionName?: string | null;
  expressCityDeliveries?: boolean | null;
};

export type EcontAddress = {
  id?: number;
  city: { id?: number; country?: EcontCountry; postCode?: string; name?: string };
  fullAddress?: string | null;
  quarter?: string | null;
  street?: string | null;
  num?: string | null;
  other?: string | null;
  zip?: string | null;
};

export type EcontOffice = {
  id: number;
  code: string;
  name: string;
  nameEn?: string;
  isMPS?: boolean;
  isAPS?: boolean;
  phones?: string[];
  address?: EcontAddress;
  normalBusinessHoursFrom?: number | null;
  normalBusinessHoursTo?: number | null;
};

export type EcontClient = {
  name: string;
  phones: string[];
  email?: string;
};

/** Fields of `ShippingLabel` that this application sets. */
export type EcontLabelRequest = {
  senderClient: EcontClient;
  senderAgent?: EcontClient;
  senderAddress?: EcontAddress;
  senderOfficeCode?: string;

  receiverClient: EcontClient;
  receiverAddress?: EcontAddress;
  receiverOfficeCode?: string;

  packCount: number;
  shipmentType: EcontShipmentType;
  weight: number;
  shipmentDescription: string;

  orderNumber?: string;
  sizeUnder60cm?: boolean;
  shipmentDimensionsL?: number;
  shipmentDimensionsW?: number;
  shipmentDimensionsH?: number;
  keepUpright?: boolean;
  holidayDeliveryDay?: string;
  instructions?: EcontInstruction[];

  /** „Преглед“ and „Преглед и тест“ — see acceptanceProblems(). */
  payAfterAccept?: boolean;
  payAfterTest?: boolean;

  paymentSenderMethod?: "cash" | "credit";
  paymentReceiverMethod?: "cash" | "credit";

  services?: {
    declaredValueAmount?: number;
    declaredValueCurrency?: string;
    cdAmount?: number;
    cdType?: "get" | "give";
    cdCurrency?: string;
    smsNotification?: boolean;
  };
};

/** `ReturnInstructionParams` — only what this application sets. */
export type EcontReturnInstruction = {
  rejectAction: "return_to_sender" | "return_to_office" | "return_to_address";
  rejectReturnClient?: EcontClient;
  rejectReturnAgent?: EcontClient;
  rejectReturnOfficeCode?: string;
  rejectReturnAddress?: EcontAddress;
  rejectOriginalParcelPaySide?: "sender" | "receiver";
  rejectReturnParcelPaySide?: "sender" | "receiver";
  executeIfRejectedWithoutReview?: boolean;
  executeIfNotTaken?: number;
};

export type EcontInstruction = {
  type: "take" | "give" | "return";
  title: string;
  description?: string;
  returnInstructionParams?: EcontReturnInstruction;
};

/** What Econt confirmed for an issued waybill. */
export type AppliedServices = {
  sms: boolean;
  review: boolean;
  /** Sent as text; Econt has no field that confirms it. */
  noPalletizeRequested: boolean;
  payer: "receiver" | "sender";
  rejectOriginalPaySide: string | null;
  rejectReturnPaySide: string | null;
  rejectWithoutReview: boolean;
  returnIfNotTakenDays: number | null;
  returnTo: "sender" | "office" | "address";
  services: { type: string; description: string; priceCents: number | null }[];
  warnings: string[];
};

export type EcontShipmentType =
  | "PACK"
  | "DOCUMENT"
  | "PALLET"
  | "CARGO"
  | "BIG_LETTER"
  | "SMALL_LETTER";

export type EcontLabelResponse = {
  label?: {
    shipmentNumber?: string | null;
    pdfURL?: string | null;
    totalPrice?: number | null;
    currency?: string | null;
    expectedDeliveryDate?: number | null;
    senderDueAmount?: number | null;
    receiverDueAmount?: number | null;
    services?: {
      type?: string;
      description?: string;
      price?: number;
      currency?: string;
    }[];
    trackingEvents?: unknown[];
    shipmentDescription?: string | null;
    discountPercent?: number | null;
    rejectOriginalParcelPaySide?: string | null;
    rejectReturnParcelPaySide?: string | null;
    warnings?: string | null;
  } | null;
  payAfterAcceptIgnored?: string | null;
  delayedDeliveryWarning?: string | null;
  delayedRequestWarning?: string | null;
  blockingPaymentURL?: string | null;
  courierRequestID?: number | null;
};

export type EcontApiError = {
  type?: string;
  message?: string;
  fields?: string[];
  innerErrors?: EcontApiError[];
};

export type EcontShipmentStatus = {
  shipmentNumber?: string;
  status?: string;
  shortDeliveryStatus?: string | null;
  shortDeliveryStatusEn?: string | null;
  expectedDeliveryDate?: number | null;
  receiverOfficeCode?: string | null;
  totalPrice?: number | null;
  currency?: string | null;
  senderDueAmount?: number | null;
  receiverDueAmount?: number | null;
  cdCollectedAmount?: number | null;
  cdCollectedCurrency?: string | null;
  cdCollectedTime?: number | string | null;
  cdPaidAmount?: number | null;
  cdPaidCurrency?: string | null;
  cdPaidTime?: number | string | null;
  deliveryAttemptCount?: number | null;
  lastProcessedInstruction?: string | null;
  rejectOriginalParcelPaySide?: string | null;
  rejectReturnParcelPaySide?: string | null;
  pdfURL?: string | null;
  nextShipments?:
    | { shipmentNumber?: string | number | null; reason?: string | null; pdfURL?: string | null }[]
    | null;
  trackingEvents?: {
    officeCode?: string | null;
    cityName?: string | null;
    destinationDetails?: string;
    destinationType?: string;
    time?: number;
    officeName?: string;
    isReceipt?: boolean;
  }[];
};

export type EcontEnvironment = "demo" | "production";
