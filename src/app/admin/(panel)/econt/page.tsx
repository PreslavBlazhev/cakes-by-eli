import Link from "next/link";
import { and, asc, eq, isNull } from "drizzle-orm";

import { QuickAction } from "@/components/admin/ActionForm";
import { Card, DefinitionList, PageHeader } from "@/components/admin/ui";
import { Badge } from "@/components/ui/primitives";
import { db } from "@/db/client";
import { products } from "@/db/schema";
import { missingProductData } from "@/features/shipping/packing";
import { econtEnvironment, econtIsConfigured } from "@/lib/econt/client";
import { canQuoteCustomers, econtReadiness } from "@/lib/econt/readiness";
import { senderFor } from "@/lib/econt/shipments";
import { refreshEcontNomenclatures } from "@/server/admin/econt";
import { testEcontConnection } from "@/server/admin/econt-settings";
import { getEcontSettings } from "@/server/queries/econt-settings";
import { EcontSettingsForm } from "./EcontSettingsForm";

export const dynamic = "force-dynamic";

export const metadata = { title: "Еконт" };

export default async function AdminEcontPage() {
  const settings = await getEcontSettings();
  const sender = senderFor(settings);
  const [readiness, shipped] = await Promise.all([
    econtReadiness(sender),
    db
      .select()
      .from(products)
      .where(and(eq(products.shippingAllowed, true), isNull(products.archivedAt)))
      .orderBy(asc(products.name)),
  ]);
  const incomplete = shipped
    .map((product) => ({ product, missing: missingProductData(product) }))
    .filter((entry) => entry.missing.length > 0);
  const environment = econtEnvironment();

  return (
    <>
      <PageHeader
        title="Еконт"
        description="Подател, начини на доставка и услуги, с които се създават товарителниците."
      />

      <div className="space-y-4">
        <Card
          title="Връзка с Еконт"
          actions={
            <QuickAction
              action={testEcontConnection}
              hiddenFields={{}}
              label="Провери връзката"
            />
          }
        >
          <DefinitionList
            items={[
              {
                label: "Среда",
                value: environment === "demo" ? "Тестова (демо)" : "Реална",
              },
              {
                label: "Потребител и API парола",
                value: econtIsConfigured() ? "Въведени на сървъра" : "Липсват",
              },
              {
                label: "Товарителници",
                value: readiness.ready ? "Могат да се създават" : "Не могат да се създават",
              },
              {
                label: "Цени за клиентите",
                value: canQuoteCustomers(sender)
                  ? "Изчисляват се"
                  : "Не се показват, клиентът вижда „ще бъде потвърдена“",
              },
            ]}
          />
          {readiness.problems.length > 0 ? (
            <ul className="mt-4 list-disc space-y-1 border-l-2 border-warning bg-warning-soft py-3 pl-9 pr-4 text-[0.86rem] text-warning">
              {readiness.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : null}
          {environment === "demo" ? (
            <p className="mt-4 text-[0.84rem] text-ink-soft">
              В тестовата среда цените и товарителниците не са истински. Реалната
              се включва на сървъра с ECONT_ENVIRONMENT=production и
              потребителя и API паролата от профила Ви в e-Econt.
            </p>
          ) : null}
          <div className="mt-4">
            <QuickAction
              action={refreshEcontNomenclatures}
              hiddenFields={{}}
              label="Обнови градовете и офисите"
            />
          </div>
        </Card>

        <Card
          title="Продукти с непълни данни"
          description="За тях доставката не може да се изчисли автоматично."
        >
          {incomplete.length === 0 ? (
            <p className="text-[0.88rem] text-ink-soft">
              {shipped.length === 0
                ? "Няма продукти, които се изпращат с Еконт."
                : "Всички продукти, които се изпращат с Еконт, имат тегло и размери."}
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {incomplete.map(({ product, missing }) => (
                <li
                  key={product.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                >
                  <Link
                    href={`/admin/products/${product.id}`}
                    className="font-bold text-rose-dark hover:underline"
                  >
                    {product.name}
                  </Link>
                  <span className="flex gap-1.5">
                    {missing.includes("weight") ? <Badge tone="warning">тегло</Badge> : null}
                    {missing.includes("size") ? <Badge tone="warning">размери</Badge> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <EcontSettingsForm
          settings={settings}
          environment={environment}
          envSender={
            sender.ECONT_SENDER_NAME && !settings.senderFrom
              ? [
                  sender.ECONT_SENDER_OFFICE_CODE
                    ? `офис ${sender.ECONT_SENDER_OFFICE_CODE}`
                    : [
                        sender.ECONT_SENDER_CITY_NAME,
                        sender.ECONT_SENDER_STREET,
                        sender.ECONT_SENDER_STREET_NUM,
                      ]
                        .filter(Boolean)
                        .join(", "),
                ].join("")
              : ""
          }
        />
      </div>
    </>
  );
}
