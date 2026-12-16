import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";

import { PageHeader } from "@/components/admin/ui";
import { productFiltersQuery, readProductFilters } from "@/lib/product-filters";
import { ProductForm } from "../ProductForm";
import { Badge } from "@/components/ui/primitives";
import { extractFoodColourings, normalizeAllergens } from "@/lib/allergens";
import {
  getAdminProduct,
  listAllCategories,
  listDessertTypes,
} from "@/server/queries/catalog";
import { listImageLibrary } from "@/server/queries/gallery";

export const dynamic = "force-dynamic";

type Params = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ back?: string | string[] }>;
};

/** Back to the list with the search and category it was opened from. */
function backHref(back: string | string[] | undefined): string {
  const raw = Array.isArray(back) ? back[0] : back;
  if (!raw) return "/admin/products";
  const query = productFiltersQuery(
    readProductFilters(Object.fromEntries(new URLSearchParams(raw))),
  );
  return query ? `/admin/products?${query}` : "/admin/products";
}

export async function generateMetadata({ params }: Params) {
  const { id } = await params;
  const product = await getAdminProduct(id);
  return { title: product?.name ?? "Продукт" };
}

export default async function EditProductPage({ params, searchParams }: Params) {
  const { id } = await params;
  const back = backHref((await searchParams)?.back);

  const [product, categories, dessertTypes, imageLibrary] = await Promise.all([
    getAdminProduct(id),
    listAllCategories(),
    listDessertTypes(false),
    listImageLibrary(),
  ]);

  if (!product) notFound();

  return (
    <>
      <PageHeader
        breadcrumb={{ href: back, label: "Всички продукти" }}
        title={product.name}
        description={`/menu/${product.category.slug}/${product.slug}`}
        actions={
          <>
            {product.isDemo ? <Badge tone="warning">Демо съдържание</Badge> : null}
            <Link
              href={`/menu/${product.category.slug}/${product.slug}`}
              target="_blank"
              className="inline-flex min-h-10 items-center gap-2 rounded-[3px] border border-line bg-paper px-4 text-[0.86rem] font-semibold transition-colors hover:border-ink"
            >
              <ExternalLink size={14} aria-hidden="true" />
              Виж в сайта
            </Link>
          </>
        }
      />

      <ProductForm
        images={product.images.map((image) => ({
          id: image.id,
          path: image.path,
          alt: image.alt,
        }))}
        imageLibrary={imageLibrary}
        categories={categories.map((c) => ({ id: c.id, name: c.name }))}
        dessertTypes={dessertTypes.map((d) => ({ id: d.id, name: d.name }))}
        values={{
          id: product.id,
          categoryId: product.categoryId,
          dessertTypeId: product.dessertTypeId ?? "",
          name: product.name,
          slug: product.slug,
          shortDescription: product.shortDescription,
          description: product.description,
          price:
            product.basePriceCents === null
              ? ""
              : (product.basePriceCents / 100).toFixed(2),
          portions: product.portions ?? "",
          weightGrams: product.weightGrams ? String(product.weightGrams) : "",
          availability: product.availability,
          isFeatured: product.isFeatured,
          isCustomizable: product.isCustomizable,
          ingredients: product.ingredients,
          allergens: normalizeAllergens(product.allergens),
          allergenNote: product.allergenNote,
          // The old allergen-15 value counts too, until db:seed has moved it.
          hasFoodColourings:
            product.hasFoodColourings ||
            extractFoodColourings(product.allergens).hadFoodColourings,
          shippingAllowed: product.shippingAllowed,
          pickupAllowed: product.pickupAllowed,
          shipWeightKg: product.shipWeightKg ?? "",
          shipLengthCm: product.shipLengthCm ? String(product.shipLengthCm) : "",
          shipWidthCm: product.shipWidthCm ? String(product.shipWidthCm) : "",
          shipHeightCm: product.shipHeightCm ? String(product.shipHeightCm) : "",
          packageCount: String(product.packageCount),
          packExtraWeightKg: product.packExtraWeightKg ?? "",
          itemLengthCm: product.itemLengthCm ? String(product.itemLengthCm) : "",
          itemWidthCm: product.itemWidthCm ? String(product.itemWidthCm) : "",
          itemHeightCm: product.itemHeightCm ? String(product.itemHeightCm) : "",
          shipSeparately: product.shipSeparately,
          shipCombinable: product.shipCombinable,
          shipMethods: product.shipMethods,
          sortOrder: String(product.sortOrder),
        }}
      />
    </>
  );
}
