"use client";

import { useState } from "react";

import { Checkbox, Field, Input } from "@/components/ui/form";
import type { ProductFormValues } from "./ProductForm";

const METHODS = [
  ["ECONT_OFFICE", "До офис на Еконт"],
  ["ECONT_ADDRESS", "До адрес"],
  ["ECONT_APS", "До Еконтомат"],
] as const;

const decimal = (value: string) => Number(value.replace(",", ".")) || 0;

/** What Econt needs to price the product: packed size, weight and rules. */
export function ProductShippingFields({
  values,
  fieldErrors,
}: {
  values: ProductFormValues;
  fieldErrors: Record<string, string>;
}) {
  const [packed, setPacked] = useState({
    shipWeightKg: values.shipWeightKg,
    packExtraWeightKg: values.packExtraWeightKg,
    shipLengthCm: values.shipLengthCm,
    shipWidthCm: values.shipWidthCm,
    shipHeightCm: values.shipHeightCm,
  });
  const [separately, setSeparately] = useState(values.shipSeparately);
  const total = decimal(packed.shipWeightKg) + decimal(packed.packExtraWeightKg);
  const missing = [
    decimal(packed.shipWeightKg) > 0 ? null : "тегло",
    [packed.shipLengthCm, packed.shipWidthCm, packed.shipHeightCm].every((v) => decimal(v) > 0)
      ? null
      : "размери на опаковката",
  ].filter(Boolean);

  const number = (name: keyof typeof packed, label: string, placeholder?: string) => (
    <Field label={label} htmlFor={`p-${name}`} error={fieldErrors[name]}>
      <Input
        id={`p-${name}`}
        name={name}
        inputMode="decimal"
        value={packed[name]}
        placeholder={placeholder}
        invalid={Boolean(fieldErrors[name])}
        onChange={(event) => setPacked({ ...packed, [name]: event.target.value })}
      />
    </Field>
  );

  return (
    <div className="mt-5 space-y-6 border-t border-line pt-5">
      {missing.length > 0 ? (
        <p className="border-l-2 border-warning bg-warning-soft px-4 py-3 text-[0.86rem] text-warning">
          Непълни настройки за доставка: {missing.join(" и ")}. Докато липсват,
          клиентите не виждат цена за доставка за този продукт.
        </p>
      ) : null}

      <div>
        <h3 className="text-[0.92rem] font-bold">Тегло</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {number("shipWeightKg", "Тегло на продукта (кг)")}
          {number("packExtraWeightKg", "Допълнително тегло на опаковката (кг)")}
        </div>
        {total > 0 ? (
          <p className="mt-2 text-[0.82rem] text-ink-soft">
            Към Еконт се подава {total.toFixed(2)} кг за брой.
          </p>
        ) : null}
      </div>

      <div>
        <h3 className="text-[0.92rem] font-bold">Размери след опаковане</h3>
        <p className="mt-1 text-[0.82rem] text-ink-soft">
          Външните размери на една готова за изпращане опаковка. По тях Еконт
          изчислява цената.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          {number("shipLengthCm", "Дължина (см)")}
          {number("shipWidthCm", "Ширина (см)")}
          {number("shipHeightCm", "Височина (см)")}
          <Field
            label="Брой пакети"
            htmlFor="p-ship-packs"
            error={fieldErrors.packageCount}
          >
            <Input
              id="p-ship-packs"
              name="packageCount"
              type="number"
              min={1}
              max={50}
              defaultValue={values.packageCount}
            />
          </Field>
        </div>
      </div>

      <div>
        <h3 className="text-[0.92rem] font-bold">Размери на самия продукт</h3>
        <p className="mt-1 text-[0.82rem] text-ink-soft">
          По желание, само за справка.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          {(
            [
              ["itemLengthCm", "Дължина (см)"],
              ["itemWidthCm", "Ширина (см)"],
              ["itemHeightCm", "Височина (см)"],
            ] as const
          ).map(([name, label]) => (
            <Field key={name} label={label} htmlFor={`p-${name}`} error={fieldErrors[name]}>
              <Input
                id={`p-${name}`}
                name={name}
                inputMode="decimal"
                defaultValue={values[name]}
              />
            </Field>
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        <h3 className="text-[0.92rem] font-bold">Опаковане</h3>
        <Checkbox
          name="shipSeparately"
          checked={separately}
          onChange={(event) => setSeparately(event.target.checked)}
          label="Всеки брой пътува в отделна пратка"
          description="Доставката се изчислява и заплаща за всяка пратка поотделно."
        />
        <Checkbox
          name="shipCombinable"
          defaultChecked={values.shipCombinable}
          label="Може да се комбинира с други продукти в една пратка"
          description={
            separately ? "Няма ефект, докато продуктът пътува отделно." : undefined
          }
        />
      </div>

      <div className="space-y-2.5">
        <h3 className="text-[0.92rem] font-bold">Позволени начини на доставка</h3>
        {METHODS.map(([method, label]) => (
          <Checkbox
            key={method}
            name="shipMethods"
            value={method}
            defaultChecked={values.shipMethods.includes(method)}
            label={label}
          />
        ))}
        {fieldErrors.shipMethods ? (
          <p className="text-[0.8rem] font-semibold text-danger">{fieldErrors.shipMethods}</p>
        ) : null}
      </div>
    </div>
  );
}
