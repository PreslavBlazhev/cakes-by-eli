import { COMPANY_LINE } from "@/lib/company";
import { formatDate, formatPrice, formatPriceOrPending } from "@/lib/format";
import {
  FULFILLMENT_LABELS,
  ORDER_STATUS_LABELS,
  ORDER_TYPE_LABELS,
  PREFERRED_CONTACT_LABELS,
} from "@/lib/labels";
import type { FulfillmentMethod, OrderStatus } from "@/lib/labels";
import type { OrderSnapshot } from "@/features/orders/snapshot";
import { snapshotTitle } from "@/features/orders/snapshot";
import {
  deliveryLabel,
  discountLabel,
  snapshotItemsView,
  snapshotPricingView,
  totalLabel,
  totalWithDelivery,
} from "@/features/orders/view";

/**
 * Plain, readable e-mail templates.
 *
 * Every value is escaped before it reaches the HTML body — an order note is
 * customer-controlled text and must never become markup in the owner's inbox.
 */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export type OrderEmailData = {
  orderNumber: string;
  orderType: "CATALOG" | "CUSTOM";
  status: OrderStatus;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  preferredContact: keyof typeof PREFERRED_CONTACT_LABELS;
  fulfillmentDate: string | null;
  fulfillmentMethod: keyof typeof FULFILLMENT_LABELS;
  occasion: string;
  quantity: number;
  notes: string;
  snapshot: OrderSnapshot | null;
  attachmentCount: number;
  shippingSummary: string | null;
  businessName: string;
  adminUrl: string;
  disclaimer: string;
};

const WRAP_OPEN = `<div style="margin:0;padding:24px;background:#fbf6ef;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#2f211d;">
<table role="presentation" cellpadding="0" cellspacing="0" style="max-width:620px;margin:0 auto;background:#fffdf9;border:1px solid #eadfd3;border-radius:18px;overflow:hidden;">`;

const WRAP_CLOSE = `</table></div>`;

function header(title: string, subtitle: string): string {
  return `<tr><td style="padding:26px 30px;background:#2f211d;color:#fffdf9;">
    <div style="font-size:12px;letter-spacing:.16em;text-transform:uppercase;opacity:.72;">${escapeHtml(subtitle)}</div>
    <div style="font-size:24px;margin-top:6px;font-family:Georgia,serif;">${escapeHtml(title)}</div>
  </td></tr>`;
}

function row(label: string, value: string): string {
  if (!value) return "";
  return `<tr>
    <td style="padding:7px 0;color:#6f5b53;font-size:13px;width:170px;vertical-align:top;">${escapeHtml(label)}</td>
    <td style="padding:7px 0;font-size:14px;font-weight:600;vertical-align:top;">${escapeHtml(value)}</td>
  </tr>`;
}

function section(title: string, inner: string): string {
  if (!inner.trim()) return "";
  return `<tr><td style="padding:22px 30px 4px;">
    <div style="font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#8f4e5d;font-weight:700;">${escapeHtml(title)}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin-top:8px;">${inner}</table>
  </td></tr>`;
}

function configurationRows(snapshot: OrderSnapshot | null): string {
  if (!snapshot) return "";
  return snapshot.lines.map((line) => row(line.group, line.value)).join("");
}

function configurationText(snapshot: OrderSnapshot | null): string {
  if (!snapshot) return "";
  return snapshot.lines.map((line) => `  ${line.group}: ${line.value}`).join("\n");
}

/* ------------------------------------------------------------------ *
 * Cart orders: every line, then the sums (the same figures as the admin
 * panel and the customer's confirmation screen — all read from the order).
 * ------------------------------------------------------------------ */

function isCartOrder(snapshot: OrderSnapshot | null): boolean {
  return Boolean(snapshot?.items?.length);
}

function itemDetails(item: ReturnType<typeof snapshotItemsView>[number]): string {
  return [
    item.categoryName,
    item.portions,
    ...item.options.map((option) => `${option.label}: ${option.value}`),
  ]
    .filter(Boolean)
    .join(" · ");
}

function itemPrice(item: ReturnType<typeof snapshotItemsView>[number]): string {
  if (item.unitPriceCents === null) return "цена след уточнение";
  return `${item.quantity} × ${formatPrice(item.unitPriceCents)} = ${formatPrice(item.lineTotalCents)}`;
}

function itemsRows(snapshot: OrderSnapshot | null): string {
  return snapshotItemsView(snapshot)
    .map(
      (item) => `<tr>
    <td style="padding:9px 0;border-bottom:1px solid #eadfd3;vertical-align:top;">
      <div style="font-size:14px;font-weight:700;">${escapeHtml(item.name)}${item.quantity > 1 ? ` × ${item.quantity}` : ""}</div>
      ${itemDetails(item) ? `<div style="font-size:12px;color:#6f5b53;margin-top:2px;">${escapeHtml(itemDetails(item))}</div>` : ""}
    </td>
    <td style="padding:9px 0 9px 12px;border-bottom:1px solid #eadfd3;font-size:13px;text-align:right;vertical-align:top;white-space:nowrap;">${escapeHtml(itemPrice(item))}</td>
  </tr>`,
    )
    .join("");
}

function itemsText(snapshot: OrderSnapshot | null): string {
  return snapshotItemsView(snapshot)
    .map((item) => {
      const details = itemDetails(item);
      return `  • ${item.name}${details ? ` (${details})` : ""} — ${itemPrice(item)}`;
    })
    .join("\n");
}

function totalsLines(snapshot: OrderSnapshot | null): [string, string][] {
  const pricing = snapshotPricingView(snapshot);
  const lines: [string, string][] = [];
  if (pricing.subtotalCents !== null) {
    lines.push(["Междинна сума", formatPriceOrPending(pricing.subtotalCents)]);
  }
  if (pricing.promo) {
    lines.push(["Промокод", `${pricing.promo.code} — успешно приложен`]);
    lines.push([discountLabel(pricing.promo), `−${formatPrice(pricing.discountCents)}`]);
  }
  if (pricing.feesCents > 0) {
    lines.push(["Доставка и такси", formatPriceOrPending(pricing.feesCents)]);
  }
  lines.push([totalLabel(pricing), formatPriceOrPending(pricing.totalCents)]);
  if (pricing.delivery) {
    lines.push([
      deliveryLabel(pricing.delivery),
      formatPrice(pricing.delivery.priceCents) ?? "ще бъде потвърдена",
    ]);
    const withDelivery = totalWithDelivery(pricing);
    if (withDelivery !== null) {
      lines.push(["Общо с доставката", formatPriceOrPending(withDelivery)]);
    }
  }
  if (pricing.hasUnpricedItems) {
    lines.push(["Забележка", "Продуктите без цена се остойностяват след уточнение."]);
  }
  return lines;
}

function totalsRows(snapshot: OrderSnapshot | null): string {
  return totalsLines(snapshot)
    .map(([label, value]) => row(label, value))
    .join("");
}

function totalsText(snapshot: OrderSnapshot | null): string {
  return totalsLines(snapshot)
    .map(([label, value]) => `  ${label}: ${value}`)
    .join("\n");
}

/* ------------------------------------------------------------------ *
 * Owner notification
 * ------------------------------------------------------------------ */

export function ownerOrderEmail(data: OrderEmailData): {
  subject: string;
  html: string;
  text: string;
} {
  const title = snapshotTitle(data.snapshot);
  const cart = isCartOrder(data.snapshot);
  const subject = `Нова поръчка ${data.orderNumber} — ${data.customerName}`;

  const html = `${WRAP_OPEN}
${header(`${title}`, `Нова поръчка · ${data.orderNumber}`)}
${section(
  "Клиент",
  [
    row("Име", data.customerName),
    row("Телефон", data.customerPhone),
    row("Имейл", data.customerEmail),
    row("Предпочитан контакт", PREFERRED_CONTACT_LABELS[data.preferredContact]),
  ].join(""),
)}
${section(
  "Поръчка",
  [
    row("Номер", data.orderNumber),
    row("Тип", ORDER_TYPE_LABELS[data.orderType]),
    cart ? "" : row("Десерт", title),
    row(cart ? "Брой артикули" : "Количество", String(data.quantity)),
    row("Желана дата", data.fulfillmentDate ? formatDate(data.fulfillmentDate) : "не е посочена"),
    row("Повод", data.occasion),
    row("Получаване", FULFILLMENT_LABELS[data.fulfillmentMethod]),
    cart
      ? ""
      : row(
          "Ориентировъчна цена",
          formatPriceOrPending(data.snapshot?.estimatedPriceCents ?? null),
        ),
  ].join(""),
)}
${cart ? section("Продукти", itemsRows(data.snapshot)) : ""}
${cart ? section("Сума", totalsRows(data.snapshot)) : ""}
${section("Конфигурация", configurationRows(data.snapshot))}
${section("Доставка", data.shippingSummary ? row("Данни", data.shippingSummary) : "")}
${section("Бележки от клиента", data.notes ? row("Текст", data.notes) : "")}
${section(
  "Прикачени файлове",
  data.attachmentCount > 0
    ? row("Брой", `${data.attachmentCount} — видими в админ панела`)
    : "",
)}
<tr><td style="padding:24px 30px 30px;">
  <a href="${escapeHtml(data.adminUrl)}" style="display:inline-block;background:#8f4e5d;color:#fffdf9;text-decoration:none;padding:13px 22px;border-radius:999px;font-weight:700;font-size:14px;">Отвори поръчката в Admin Panel</a>
  <p style="margin:14px 0 0;font-size:12px;color:#9c8a82;">Връзката отваря административния панел и изисква вход с Вашия акаунт.</p>
</td></tr>
${WRAP_CLOSE}`;

  const text = [
    `Нова поръчка ${data.orderNumber}`,
    "",
    "КЛИЕНТ",
    `  Име: ${data.customerName}`,
    `  Телефон: ${data.customerPhone}`,
    `  Имейл: ${data.customerEmail}`,
    `  Предпочитан контакт: ${PREFERRED_CONTACT_LABELS[data.preferredContact]}`,
    "",
    "ПОРЪЧКА",
    `  Тип: ${ORDER_TYPE_LABELS[data.orderType]}`,
    cart ? null : `  Десерт: ${title}`,
    `  ${cart ? "Брой артикули" : "Количество"}: ${data.quantity}`,
    `  Желана дата: ${data.fulfillmentDate ? formatDate(data.fulfillmentDate) : "не е посочена"}`,
    data.occasion ? `  Повод: ${data.occasion}` : null,
    `  Получаване: ${FULFILLMENT_LABELS[data.fulfillmentMethod]}`,
    cart
      ? null
      : `  Ориентировъчна цена: ${formatPriceOrPending(data.snapshot?.estimatedPriceCents ?? null)}`,
    cart ? `\nПРОДУКТИ\n${itemsText(data.snapshot)}` : null,
    cart ? `\nСУМА\n${totalsText(data.snapshot)}` : null,
    "",
    data.snapshot?.lines.length ? "КОНФИГУРАЦИЯ" : null,
    data.snapshot?.lines.length ? configurationText(data.snapshot) : null,
    data.shippingSummary ? "" : null,
    data.shippingSummary ? `ДОСТАВКА\n  ${data.shippingSummary}` : null,
    data.notes ? `\nБЕЛЕЖКИ\n  ${data.notes}` : null,
    data.attachmentCount > 0
      ? `\nПрикачени файлове: ${data.attachmentCount} (в админ панела)`
      : null,
    "",
    `Отвори поръчката: ${data.adminUrl}`,
  ]
    .filter((line) => line !== null)
    .join("\n");

  return { subject, html, text };
}

/* ------------------------------------------------------------------ *
 * Customer acknowledgement
 * ------------------------------------------------------------------ */

export function customerOrderEmail(data: OrderEmailData): {
  subject: string;
  html: string;
  text: string;
} {
  const title = snapshotTitle(data.snapshot);
  const cart = isCartOrder(data.snapshot);
  const subject = `Получихме Вашето запитване — ${data.orderNumber}`;

  const html = `${WRAP_OPEN}
${header("Получихме Вашето запитване", data.businessName)}
<tr><td style="padding:22px 30px 0;">
  <p style="margin:0;font-size:15px;line-height:1.6;color:#6f5b53;">
    Здравейте, ${escapeHtml(data.customerName)}!<br>
    Благодарим Ви за запитването. Ще прегледаме детайлите и ще се свържем с Вас за потвърждение.
  </p>
</td></tr>
${section(
  "Обобщение",
  [
    row("Номер на поръчка", data.orderNumber),
    cart ? "" : row("Десерт", title),
    row(cart ? "Брой артикули" : "Количество", String(data.quantity)),
    row("Желана дата", data.fulfillmentDate ? formatDate(data.fulfillmentDate) : "не е посочена"),
    row("Повод", data.occasion),
    row("Получаване", FULFILLMENT_LABELS[data.fulfillmentMethod]),
  ].join(""),
)}
${cart ? section("Вашите продукти", itemsRows(data.snapshot)) : ""}
${cart ? section("Сума", totalsRows(data.snapshot)) : ""}
${section("Вашата конфигурация", configurationRows(data.snapshot))}
<tr><td style="padding:22px 30px 30px;">
  <div style="background:#f8ecec;border-radius:14px;padding:15px 18px;font-size:13px;color:#743d4a;line-height:1.55;">
    ${escapeHtml(data.disclaimer)}
  </div>
  <p style="margin:16px 0 0;font-size:13px;color:#9c8a82;line-height:1.6;">
    Ако нещо в обобщението не е точно, просто отговорете на този имейл.
  </p>
  <p style="margin:16px 0 0;font-size:12px;color:#9c8a82;line-height:1.6;">
    ${escapeHtml(data.businessName)} · ${escapeHtml(COMPANY_LINE)}
  </p>
</td></tr>
${WRAP_CLOSE}`;

  const text = [
    `Здравейте, ${data.customerName}!`,
    "",
    "Получихме Вашето запитване и ще се свържем с Вас за потвърждение.",
    "",
    `Номер на поръчка: ${data.orderNumber}`,
    cart ? null : `Десерт: ${title}`,
    `${cart ? "Брой артикули" : "Количество"}: ${data.quantity}`,
    `Желана дата: ${data.fulfillmentDate ? formatDate(data.fulfillmentDate) : "не е посочена"}`,
    data.occasion ? `Повод: ${data.occasion}` : null,
    `Получаване: ${FULFILLMENT_LABELS[data.fulfillmentMethod]}`,
    "",
    data.snapshot?.lines.length ? "ВАШАТА КОНФИГУРАЦИЯ" : null,
    data.snapshot?.lines.length ? configurationText(data.snapshot) : null,
    cart ? `ВАШИТЕ ПРОДУКТИ\n${itemsText(data.snapshot)}` : null,
    cart ? `\nСУМА\n${totalsText(data.snapshot)}` : null,
    "",
    data.disclaimer,
    "",
    data.businessName,
    COMPANY_LINE,
  ]
    .filter((line) => line !== null)
    .join("\n");

  return { subject, html, text };
}

/* ------------------------------------------------------------------ *
 * Status change — one e-mail per stage of the order
 * ------------------------------------------------------------------ */

export type StatusEmailData = {
  orderNumber: string;
  customerName: string;
  status: OrderStatus;
  businessName: string;
  note: string;
  title: string;
  fulfillmentMethod: FulfillmentMethod;
  fulfillmentDate: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  shopAddress?: string;
  shopMapsUrl?: string;
  shopPhone?: string;
};

type StatusCopy = {
  /** Subject line and e-mail heading. */
  headline: string;
  /** Paragraphs under the greeting. */
  paragraphs: string[];
};

const isDelivery = (method: FulfillmentMethod) => method !== "PICKUP";

/**
 * The customer-facing text for every stage. `NEW` has none: the customer
 * already got the "we received your request" e-mail when they ordered.
 */
export function statusCopy(data: StatusEmailData): StatusCopy | null {
  const date = data.fulfillmentDate ? formatDate(data.fulfillmentDate) : null;

  switch (data.status) {
    case "NEW":
      return null;

    case "REVIEWING":
      return {
        headline: "Преглеждаме Вашата поръчка",
        paragraphs: [
          "Започнахме да преглеждаме детайлите на Вашата поръчка.",
          "Ако нещо се нуждае от уточнение, ще се свържем с Вас. В противен случай скоро ще получите потвърждение.",
        ],
      };

    case "AWAITING_CUSTOMER":
      return {
        headline: "Нужно е уточнение от Вас",
        paragraphs: [
          "За да продължим с поръчката, имаме нужда от допълнителна информация от Вас.",
          "Ще Ви потърсим по удобния за Вас начин, а можете и просто да отговорите на този имейл. Поръчката ще продължи веднага щом се чуем.",
        ],
      };

    case "CONFIRMED":
      return {
        headline: "Поръчката Ви е потвърдена",
        paragraphs: [
          date
            ? `Потвърждаваме Вашата поръчка за ${date}.`
            : "Потвърждаваме Вашата поръчка.",
          "Ще Ви уведомим с отделен имейл, когато започнем изработката.",
        ],
      };

    case "IN_PRODUCTION":
      return {
        headline: "Поръчката Ви е в изработка",
        paragraphs: [
          "Започнахме да приготвяме Вашата поръчка — ръчно и с внимание към всеки детайл.",
          "Ще Ви пишем отново, щом е готова.",
        ],
      };

    case "READY":
      return isDelivery(data.fulfillmentMethod)
        ? {
            headline: "Поръчката Ви е готова",
            paragraphs: [
              "Вашата поръчка е готова и предстои да бъде изпратена с Еконт.",
              "Ще получите отделен имейл с номера на товарителницата, когато пратката тръгне.",
            ],
          }
        : {
            headline: "Поръчката Ви е готова за вземане",
            paragraphs: [
              data.shopAddress
                ? `Вашата поръчка е готова и Ви очаква в нашия магазин: ${data.shopAddress}.`
                : "Вашата поръчка е готова и Ви очаква в нашия магазин.",
              data.shopPhone
                ? `Ако имате въпроси за часа на вземане, обадете ни се на ${data.shopPhone}.`
                : "Ако имате въпроси за часа на вземане, просто отговорете на този имейл.",
            ],
          };

    case "SHIPPED":
      return {
        headline: "Поръчката Ви е изпратена",
        paragraphs: [
          data.trackingNumber
            ? `Вашата поръчка пътува към Вас с Еконт. Номерът на товарителницата е ${data.trackingNumber}.`
            : "Вашата поръчка пътува към Вас с Еконт.",
          "Еконт ще Ви уведоми, когато пратката пристигне.",
        ],
      };

    case "COMPLETED":
      return {
        headline: "Благодарим Ви!",
        paragraphs: [
          "Вашата поръчка е приключена. Благодарим Ви, че избрахте нас!",
          "Надяваме се, че сладкото изкушение е зарадвало Вас и близките Ви. Ще се радваме да ни споделите впечатленията си.",
        ],
      };

    case "CANCELLED":
      return {
        headline: "Поръчката Ви е отказана",
        paragraphs: [
          "За съжаление Вашата поръчка беше отказана.",
          "Ако имате въпроси, отговорете на този имейл или ни се обадете — с удоволствие ще помогнем.",
        ],
      };
  }
}

/** True when moving to `status` sends the customer an e-mail. */
export function statusNotifiesCustomer(status: OrderStatus): boolean {
  return status !== "NEW";
}

function paragraphHtml(text: string): string {
  return `<p style="margin:12px 0 0;font-size:15px;line-height:1.6;color:#6f5b53;">${escapeHtml(text)}</p>`;
}

function buttonHtml(href: string, label: string): string {
  return `<tr><td style="padding:20px 30px 0;">
  <a href="${escapeHtml(href)}" style="display:inline-block;background:#8f4e5d;color:#fffdf9;text-decoration:none;padding:13px 22px;border-radius:999px;font-weight:700;font-size:14px;">${escapeHtml(label)}</a>
</td></tr>`;
}

export function statusChangeEmail(
  data: StatusEmailData,
): { subject: string; html: string; text: string } | null {
  const copy = statusCopy(data);
  if (!copy) return null;

  const subject = `${copy.headline} — ${data.orderNumber}`;
  const pickupReady = data.status === "READY" && !isDelivery(data.fulfillmentMethod);
  const button =
    data.status === "SHIPPED" && data.trackingUrl
      ? { href: data.trackingUrl, label: "Проследи пратката" }
      : pickupReady && data.shopMapsUrl
        ? { href: data.shopMapsUrl, label: "Виж на картата" }
        : null;

  const html = `${WRAP_OPEN}
${header(copy.headline, `${data.businessName} · ${data.orderNumber}`)}
<tr><td style="padding:22px 30px 0;">
  <p style="margin:0;font-size:15px;line-height:1.6;color:#6f5b53;">Здравейте, ${escapeHtml(data.customerName)}!</p>
  ${copy.paragraphs.map(paragraphHtml).join("\n  ")}
</td></tr>
${
  data.note
    ? `<tr><td style="padding:18px 30px 0;"><div style="background:#f8ecec;border-radius:14px;padding:15px 18px;font-size:13px;color:#743d4a;line-height:1.55;"><strong>Бележка от нас:</strong> ${escapeHtml(data.note)}</div></td></tr>`
    : ""
}
${button ? buttonHtml(button.href, button.label) : ""}
${section(
  "Детайли",
  [
    row("Номер на поръчка", data.orderNumber),
    row("Поръчка", data.title),
    row("Статус", ORDER_STATUS_LABELS[data.status]),
    row("Получаване", FULFILLMENT_LABELS[data.fulfillmentMethod]),
    data.fulfillmentDate ? row("Дата", formatDate(data.fulfillmentDate)) : "",
    data.trackingNumber && data.status === "SHIPPED"
      ? row("Товарителница Еконт", data.trackingNumber)
      : "",
  ].join(""),
)}
<tr><td style="padding:24px 30px 30px;">
  <p style="margin:0;font-size:13px;color:#9c8a82;line-height:1.6;">Имате въпрос? Просто отговорете на този имейл.</p>
  <p style="margin:12px 0 0;font-size:13px;color:#9c8a82;">${escapeHtml(data.businessName)}<br><span style="font-size:12px;">${escapeHtml(COMPANY_LINE)}</span></p>
</td></tr>
${WRAP_CLOSE}`;

  const text = [
    `Здравейте, ${data.customerName}!`,
    "",
    ...copy.paragraphs,
    data.note ? `\nБележка от нас: ${data.note}` : null,
    "",
    `Номер на поръчка: ${data.orderNumber}`,
    `Поръчка: ${data.title}`,
    `Статус: ${ORDER_STATUS_LABELS[data.status]}`,
    `Получаване: ${FULFILLMENT_LABELS[data.fulfillmentMethod]}`,
    data.fulfillmentDate ? `Дата: ${formatDate(data.fulfillmentDate)}` : null,
    data.trackingNumber && data.status === "SHIPPED"
      ? `Товарителница Еконт: ${data.trackingNumber}`
      : null,
    button ? `${button.label}: ${button.href}` : null,
    "",
    "Имате въпрос? Просто отговорете на този имейл.",
    "",
    data.businessName,
    COMPANY_LINE,
  ]
    .filter((line) => line !== null)
    .join("\n");

  return { subject, html, text };
}
