import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/site/PageHeader";
import { CartView } from "@/features/cart/CartView";
import { econtIsConfigured } from "@/lib/econt/client";
import { getSettings } from "@/server/queries/settings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Количка",
  robots: { index: false, follow: true },
  alternates: { canonical: "/cart" },
};

export default async function CartPage() {
  const settings = await getSettings();
  const disclaimer =
    settings.orderDisclaimer ||
    `Поръчката се счита за потвърдена след потвърждение от ${settings.businessName}.`;

  return (
    <>
      <PageHeader
        crumbs={[
          { href: "/", label: "Начало" },
          { href: "/cart", label: "Количка" },
        ]}
        label="Количка"
        title={
          <>
            Вашата
            <br />
            <em className="display-italic">количка.</em>
          </>
        }
        intro="Прегледайте продуктите, променете количествата и приложете промокод. Всичко се изпраща като една поръчка."
      />
      <div className="pb-24">
        <Suspense fallback={null}>
          <CartView disclaimer={disclaimer} econtEnabled={econtIsConfigured()} />
        </Suspense>
      </div>
    </>
  );
}
