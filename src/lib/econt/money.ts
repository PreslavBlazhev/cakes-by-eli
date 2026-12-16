/** The fixed rate at which Bulgaria adopted the euro. */
const BGN_PER_EUR = 1.95583;

/**
 * An amount from Econt in euro cents. Statuses write the currency as „€“,
 * labels as „EUR“. An unknown currency gives null — an unconverted figure
 * would look like a real price.
 */
export function eurCents(
  amount: number | null | undefined,
  currency: string | null | undefined,
): number | null {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return null;
  const code = (currency ?? "EUR").trim().toUpperCase().replace(/\.$/, "");
  if (code === "" || code === "EUR" || code === "€") return Math.round(amount * 100);
  if (code === "BGN" || code === "ЛВ") return Math.round((amount / BGN_PER_EUR) * 100);
  return null;
}
