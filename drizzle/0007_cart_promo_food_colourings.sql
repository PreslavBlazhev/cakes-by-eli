-- 29.11.2026 — cart orders, the ELI10 promo code and food colourings as a
-- product characteristic instead of allergen 15.
--
-- Every statement is written so that running this file a second time changes
-- nothing: IF NOT EXISTS on structure, guarded UPDATEs on data and
-- ON CONFLICT on the seeded promo row.

/* ------------------------------------------------ Food colourings flag */

ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "has_food_colourings" boolean DEFAULT false NOT NULL;--> statement-breakpoint

-- The record behind „Хранителни оцветители одобрени за употреба в ЕС“ is the
-- stable code `food_colourings` (src/lib/allergens.ts, commit 0cf576d); the
-- full label is matched too in case a row ever stored the text. The product
-- gets the new flag, and only that one value leaves the allergen array — the
-- other allergens keep their order.
UPDATE "products"
SET
  "has_food_colourings" = true,
  "allergens" = ARRAY(
    SELECT a.value
    FROM unnest("products"."allergens") WITH ORDINALITY AS a(value, position)
    WHERE btrim(a.value) NOT IN ('food_colourings', 'Хранителни оцветители одобрени за употреба в ЕС')
    ORDER BY a.position
  ),
  "updated_at" = now()
WHERE EXISTS (
  SELECT 1 FROM unnest("products"."allergens") AS a(value)
  WHERE btrim(a.value) IN ('food_colourings', 'Хранителни оцветители одобрени за употреба в ЕС')
);--> statement-breakpoint

/* ------------------------------------------------------ Order totals */

ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "subtotal_cents" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "discount_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "total_cents" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "promo_code" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "promo_percent" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "promo_eligible_cents" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "has_unpriced_items" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "idempotency_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "orders_idempotency_key" ON "orders" USING btree ("idempotency_key");--> statement-breakpoint

/* ------------------------------------------------------- Order items */

CREATE TABLE IF NOT EXISTS "order_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "position" integer DEFAULT 0 NOT NULL,
  "product_id" uuid,
  "product_name" text NOT NULL,
  "product_slug" text DEFAULT '' NOT NULL,
  "category_id" uuid,
  "category_name" text DEFAULT '' NOT NULL,
  "image_path" text,
  "portions" text,
  "options" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "quantity" integer NOT NULL,
  "unit_price_cents" integer,
  "line_total_cents" integer,
  "promo_eligible" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "order_items_order_idx" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_items_product_idx" ON "order_items" USING btree ("product_id");--> statement-breakpoint

/* ------------------------------------------------------- Promo codes */

CREATE TABLE IF NOT EXISTS "promo_codes" (
  "code" text PRIMARY KEY NOT NULL,
  "percent" integer NOT NULL,
  "label" text DEFAULT '' NOT NULL,
  "starts_at" timestamp with time zone NOT NULL,
  "ends_at" timestamp with time zone NOT NULL,
  "category_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

-- ELI10: 10 % from 01.12.2026 00:00 to (but not including) 25.12.2026 00:00,
-- Europe/Sofia. Sofia is on EET (UTC+2) for the whole period, hence 22:00 UTC
-- of the day before. The eligible categories are the two Christmas categories,
-- resolved by their exact slugs or exact full names (the live site: /menu/dekorirani-biskvitki is
-- „Коледни декорирани бисквитки“, /menu/koledni-sladki-i-praznichni-kutii is
-- „Коледни сладки и празнични кутии“) and stored by id, so renaming either
-- later does not change eligibility. A list that was already resolved is never
-- overwritten; an empty one is filled again (see also scripts/seed.ts).
INSERT INTO "promo_codes" ("code", "percent", "label", "starts_at", "ends_at", "category_ids")
VALUES (
  'ELI10',
  10,
  '10% за коледни продукти',
  '2026-11-30T22:00:00Z',
  '2026-12-24T22:00:00Z',
  ARRAY(
    SELECT "id" FROM "categories"
    WHERE "slug" IN ('dekorirani-biskvitki', 'koledni-sladki-i-praznichni-kutii')
       OR "name" IN ('Коледни декорирани бисквитки', 'Коледни сладки и празнични кутии')
    ORDER BY "slug"
  )
)
ON CONFLICT ("code") DO UPDATE
SET
  "category_ids" = EXCLUDED."category_ids",
  "updated_at" = now()
WHERE cardinality("promo_codes"."category_ids") = 0
  AND cardinality(EXCLUDED."category_ids") > 0;
