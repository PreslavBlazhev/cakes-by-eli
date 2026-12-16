import type { Metadata } from "next";

import { PageHeader } from "@/components/site/PageHeader";
import { CheckoutFlow } from "@/features/cart/CheckoutFlow";
import type { CheckoutData } from "@/features/cart/CheckoutFlow";
import { econtIsConfigured } from "@/lib/econt/client";
import { env } from "@/lib/env";
import { todayInSofia } from "@/lib/format";
import { getEcontSettings } from "@/server/queries/econt-settings";
import { getSettings, getUpcomingExceptions } from "@/server/queries/settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Завършване на поръчката",
  robots: { index: false, follow: false },
  alternates: { canonical: "/checkout" },
};

export default async function CheckoutPage() {
  const [settings, exceptions, econt] = await Promise.all([
    getSettings(),
    getUpcomingExceptions(),
    getEcontSettings(),
  ]);

  const data: CheckoutData = {
    blockedDates: exceptions
      .filter((e) => e.blocksOrders)
      .map((e) => ({
        date: e.date,
        reason:
          e.note || "За тази дата не се приемат поръчки. Моля, изберете друга.",
      })),
    minDate: todayInSofia(),
    disclaimer:
      settings.orderDisclaimer ||
      `Поръчката се счита за потвърдена след потвърждение от ${settings.businessName}.`,
    phone: settings.phone,
    businessName: settings.businessName,
    econtEnabled: econtIsConfigured(),
    sms: econt.smsNotification,
    review: econt.allowReview,
    returnNotice: econt.returnNoticeApproved ? econt.returnNotice || null : null,
    maxFiles: env.UPLOAD_MAX_FILES,
    maxFileMb: env.UPLOAD_MAX_FILE_MB,
  };

  return (
    <>
      <PageHeader
        crumbs={[
          { href: "/", label: "Начало" },
          { href: "/cart", label: "Количка" },
          { href: "/checkout", label: "Завършване" },
        ]}
        label="Завършване"
        title={
          <>
            Последна
            <br />
            <em className="display-italic">стъпка.</em>
          </>
        }
        intro="Попълнете данните си и начина на получаване. Всички продукти от количката се изпращат като една поръчка."
      />
      <div className="pb-24">
        <CheckoutFlow data={data} />
      </div>
    </>
  );
}
