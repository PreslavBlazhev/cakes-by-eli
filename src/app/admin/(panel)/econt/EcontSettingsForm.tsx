"use client";

import { useState } from "react";

import { ActionForm, SubmitButton } from "@/components/admin/ActionForm";
import { Card } from "@/components/admin/ui";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/form";
import { CityPicker } from "@/features/order/DeliveryPicker";
import { PROPOSED_RETURN_NOTICE } from "@/lib/econt/settings";
import type { EcontSettings } from "@/lib/econt/settings";
import { saveEcontSettings } from "@/server/admin/econt-settings";

type Errors = Record<string, string>;

export function EcontSettingsForm({
  settings,
  environment,
  envSender,
}: {
  settings: EcontSettings;
  environment: "demo" | "production";
  /** The address from the server settings, shown while nothing overrides it. */
  envSender: string;
}) {
  const [senderFrom, setSenderFrom] = useState(settings.senderFrom);
  const [returnTo, setReturnTo] = useState(settings.returnTo);
  const [rejectPays, setRejectPays] = useState(settings.rejectReceiverPays);
  const [notice, setNotice] = useState(settings.returnNotice);

  return (
    <ActionForm action={saveEcontSettings} className="space-y-4">
      {({ pending, fieldErrors }) => (
        <>
          <Card title="Подател">
            <div className="grid gap-3 sm:grid-cols-3">
              <Text name="senderName" label="Име или фирма" value={settings.senderName} errors={fieldErrors} />
              <Text name="senderPhone" label="Телефон" value={settings.senderPhone} errors={fieldErrors} />
              <Text
                name="senderAgentName"
                label="Лице за контакт"
                hint="При подател фирма."
                value={settings.senderAgentName}
                errors={fieldErrors}
              />
            </div>
            <p className="mt-2 text-[0.82rem] text-ink-soft">
              Празно поле означава стойността от сървърните настройки.
            </p>
            <div className="mt-4 sm:max-w-sm">
              <Field label="Изпращане от" htmlFor="senderFrom">
                <Select
                  id="senderFrom"
                  name="senderFrom"
                  value={senderFrom}
                  onChange={(e) => setSenderFrom(e.target.value as typeof senderFrom)}
                >
                  <option value="">
                    Сървърните настройки{envSender ? ` (${envSender})` : ""}
                  </option>
                  <option value="office">Офис на Еконт</option>
                  <option value="address">Адрес (куриер взема пратката)</option>
                </Select>
              </Field>
            </div>
            <Place prefix="sender" kind={senderFrom} value={settings.sender} errors={fieldErrors} />
          </Card>

          <Card title="Начини на доставка" description="Кои предлага магазинът.">
            <div className="space-y-2.5">
              <Checkbox name="methodOffice" defaultChecked={settings.methodOffice} label="До офис на Еконт" />
              <Checkbox name="methodAddress" defaultChecked={settings.methodAddress} label="До адрес" />
              <Checkbox name="methodAps" defaultChecked={settings.methodAps} label="До Еконтомат" />
              <Checkbox
                name="apsWithoutReview"
                defaultChecked={settings.apsWithoutReview}
                label="Разреши Еконтомат без преглед и без условия при отказ"
                description="Еконт не поддържа тези две услуги за Еконтомат. Докато това е изключено, а прегледът или условията при отказ са включени, Еконтомат не се предлага."
              />
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <Field label="Кой плаща доставката" htmlFor="deliveryPayer">
                <Select id="deliveryPayer" name="deliveryPayer" defaultValue={settings.deliveryPayer}>
                  <option value="receiver">Клиентът, при получаване</option>
                  <option value="sender">Магазинът</option>
                </Select>
              </Field>
            </div>
            <div className="mt-4 space-y-2.5">
              <Checkbox
                name="quoteWithCod"
                defaultChecked={settings.quoteWithCod}
                label="Цената в сайта включва таксата за наложен платеж"
                description="Изключете, ако клиентите плащат предварително. Тогава показаната цена е без тази такса."
              />
              <Checkbox
                name="allowOrderWithoutQuote"
                defaultChecked={settings.allowOrderWithoutQuote}
                label="Приемай поръчки и когато липсват данни за изчисляване"
                description="Клиентът вижда, че цената за доставка ще бъде потвърдена. Ако е изключено, такава поръчка с Еконт не се приема."
              />
            </div>
          </Card>

          <Card title="Услуги по пратката">
            <div className="space-y-2.5">
              <Checkbox
                name="smsNotification"
                defaultChecked={settings.smsNotification}
                label="SMS известие от Еконт"
                description="Платена услуга на Еконт, включва се в цената. Нужен е мобилен номер на получателя."
              />
              <Checkbox
                name="allowReview"
                defaultChecked={settings.allowReview}
                label="Разреши преглед на пратката"
                description="Само преглед преди плащане, без тест."
              />
              <Checkbox
                name="noPalletize"
                defaultChecked={settings.noPalletize}
                label="Не палетизирай"
                description="Еконт няма отделна настройка за това. Изпраща се като указание и се изписва в описанието на товарителницата, но Еконт не го потвърждава."
              />
            </div>
          </Card>

          <Card title="Отказ и връщане">
            <div className="space-y-2.5">
              <Checkbox
                name="rejectReceiverPays"
                checked={rejectPays}
                onChange={(e) => setRejectPays(e.target.checked)}
                label="При допустим отказ на пратка получателят заплаща доставката в двете посоки"
                description="Подава се към Еконт като указание. Не гарантира, че сумата ще бъде събрана, ако клиентът не я плати."
              />
              {rejectPays ? (
                <div className="space-y-2.5 border-l border-line pl-4">
                  <Checkbox
                    name="rejectConfirmed"
                    defaultChecked={settings.rejectConfirmed}
                    label="Условията са потвърдени с Еконт за моя договор"
                    description={
                      environment === "production"
                        ? "Докато не е отметнато, това указание не се подава в реалната среда."
                        : "Нужно е преди преминаване към реалната среда. В тестовата указанието се подава."
                    }
                  />
                  <Checkbox
                    name="rejectWithoutReview"
                    defaultChecked={settings.rejectWithoutReview}
                    label="Прилагай и при отказ без преглед"
                  />
                </div>
              ) : null}
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <Field
                label="Върни непотърсена пратка след (дни)"
                hint="Празно означава стандартния срок на Еконт."
                error={fieldErrors.returnIfNotTakenDays}
                htmlFor="returnIfNotTakenDays"
              >
                <Input
                  id="returnIfNotTakenDays"
                  name="returnIfNotTakenDays"
                  type="number"
                  min={1}
                  max={30}
                  defaultValue={settings.returnIfNotTakenDays ?? ""}
                />
              </Field>
              <Field label="Връщане до" htmlFor="returnTo">
                <Select
                  id="returnTo"
                  name="returnTo"
                  value={returnTo}
                  onChange={(e) => setReturnTo(e.target.value as typeof returnTo)}
                >
                  <option value="sender">Подателя</option>
                  <option value="office">Друг офис на Еконт</option>
                  <option value="address">Друг адрес</option>
                </Select>
              </Field>
            </div>
            <Place
              prefix="return"
              kind={returnTo === "sender" ? "" : returnTo}
              value={settings.returnPlace}
              errors={fieldErrors}
            />

            <div className="mt-6 border-t border-line pt-5">
              <Field
                label="Съобщение към клиента при поръчка"
                hint="Уточнете текста с юрист или с Еконт, преди да го покажете."
                error={fieldErrors.returnNotice}
                htmlFor="returnNotice"
              >
                <Textarea
                  id="returnNotice"
                  name="returnNotice"
                  value={notice}
                  maxLength={800}
                  onChange={(e) => setNotice(e.target.value)}
                />
              </Field>
              {!notice ? (
                <button
                  type="button"
                  onClick={() => setNotice(PROPOSED_RETURN_NOTICE)}
                  className="mt-2 min-h-10 text-[0.84rem] font-semibold underline underline-offset-4"
                >
                  Постави предложения текст
                </button>
              ) : null}
              <div className="mt-3">
                <Checkbox
                  name="returnNoticeApproved"
                  defaultChecked={settings.returnNoticeApproved}
                  label="Текстът е одобрен, показвай го при поръчка"
                />
              </div>
            </div>
          </Card>

          <div className="sticky bottom-0 -mx-4 flex justify-end border-t border-line bg-paper/95 px-4 py-3 backdrop-blur lg:-mx-6 lg:px-6">
            <SubmitButton pending={pending}>Запази настройките</SubmitButton>
          </div>
        </>
      )}
    </ActionForm>
  );
}

function Text({
  name,
  label,
  hint,
  value,
  errors,
}: {
  name: string;
  label: string;
  hint?: string;
  value: string;
  errors: Errors;
}) {
  return (
    <Field label={label} hint={hint} error={errors[name]} htmlFor={name}>
      <Input id={name} name={name} defaultValue={value} invalid={Boolean(errors[name])} />
    </Field>
  );
}

/** Office or address fields. Hidden ones stay in the form, so nothing is lost. */
function Place({
  prefix,
  kind,
  value,
  errors,
}: {
  prefix: "sender" | "return";
  kind: "" | "office" | "address";
  value: EcontSettings["sender"];
  errors: Errors;
}) {
  const [city, setCity] = useState({
    cityId: value.cityId,
    cityName: value.cityName,
    postCode: value.postCode,
  });
  const text = (name: string, label: string, current: string, hint?: string) => (
    <Text name={`${prefix}${name}`} label={label} hint={hint} value={current} errors={errors} />
  );

  return (
    <>
      <div hidden={kind !== "office"} className="mt-4 sm:max-w-sm">
        {text("OfficeCode", "Код на офиса", value.officeCode)}
      </div>
      <div hidden={kind !== "address"} className="mt-4 space-y-3">
        <input type="hidden" name={`${prefix}CityId`} value={city.cityId ?? ""} />
        <input type="hidden" name={`${prefix}CityName`} value={city.cityName} />
        <input type="hidden" name={`${prefix}PostCode`} value={city.postCode} />
        <CityPicker
          id={`${prefix}-city`}
          value={city}
          error={errors[`${prefix}CityId`]}
          onSelect={(next) =>
            setCity({ cityId: next.id || null, cityName: next.name, postCode: next.postCode })
          }
        />
        <div className="grid gap-3 sm:grid-cols-2">
          {text("Street", "Улица", value.street, "Както е в списъка на Еконт, с „ул.“ или „бул.“.")}
          {text("StreetNum", "Номер", value.streetNum)}
          {text("Quarter", "Квартал", value.quarter)}
          {text("Other", "Допълнително", value.other)}
        </div>
      </div>
    </>
  );
}
