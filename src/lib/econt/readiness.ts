import { econtSenderGaps, env, isProduction } from "@/lib/env";
import { econtBaseUrlProblem, econtEnvironment, econtIsConfigured } from "./client";
import { getOffices } from "./nomenclatures";
import type { SenderConfig } from "./settings";

export type EcontReadiness = { ready: boolean; problems: string[] };

/**
 * Whether customers may be shown Econt's prices. The demo account answers with
 * invented tariffs, so on the live site it counts as not configured.
 */
export function canQuoteCustomers(sender: SenderConfig): boolean {
  return (
    econtIsConfigured() &&
    econtBaseUrlProblem() === null &&
    econtSenderGaps(sender).length === 0 &&
    !(isProduction && econtEnvironment() === "demo")
  );
}

/**
 * Whether a waybill can be issued right now, and if not, exactly why.
 *
 * Goes one step further than the static configuration warnings: a sender
 * office code must exist in Econt's current office list, otherwise Econt
 * rejects the label only after the owner has filled in the whole form.
 */
export async function econtReadiness(
  sender: SenderConfig = env,
): Promise<EcontReadiness> {
  const problems: string[] = [];

  if (!econtIsConfigured()) {
    problems.push(
      "ECONT_USERNAME / ECONT_API_PASSWORD липсват — товарителници не могат да се създават.",
    );
  }
  const baseUrl = econtBaseUrlProblem();
  if (baseUrl) problems.push(baseUrl);
  problems.push(...econtSenderGaps(sender));

  const officeCode = sender.ECONT_SENDER_OFFICE_CODE;
  if (officeCode && econtIsConfigured() && !baseUrl) {
    try {
      const offices = await getOffices();
      if (!offices.some((office) => office.code === officeCode)) {
        problems.push(
          `Офисът на подателя (ECONT_SENDER_OFFICE_CODE) „${officeCode}“ не е намерен сред офисите на Еконт.`,
        );
      }
    } catch {
      problems.push(
        "Офисът на подателя не може да бъде проверен — Еконт не отговаря. Опитайте отново след малко.",
      );
    }
  }

  return { ready: problems.length === 0, problems };
}
