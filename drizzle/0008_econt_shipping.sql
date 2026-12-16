-- 16.12.2026 — Econt shipping: per-product parcel data, calculated delivery
-- prices, Econt settings and protection against duplicate waybills.
--
-- Only adds. No existing product, order, price or shipment is changed, and
-- every statement can run a second time without effect.

-- Not used anywhere in this file: a new enum value cannot be used in the
-- transaction that adds it.
ALTER TYPE "fulfillment_method" ADD VALUE IF NOT EXISTS 'ECONT_APS';--> statement-breakpoint

/* ------------------------------------------------ Products: the parcel */

-- ship_weight_kg stays the product's weight and ship_*_cm the packed size, as
-- they were already used for shipments. The new columns add to them.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "pack_extra_weight_kg" numeric(6, 2);--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "item_length_cm" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "item_width_cm" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "item_height_cm" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "ship_separately" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "ship_combinable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "ship_methods" text[] DEFAULT '{ECONT_OFFICE,ECONT_ADDRESS,ECONT_APS}'::text[] NOT NULL;--> statement-breakpoint

/* ------------------------------------- Orders: the price Econt quoted */

-- Null on every older order and whenever Econt gave no price — never 0.
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "shipping_quote_cents" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "shipping_quote" jsonb;--> statement-breakpoint

/* ------------------------------------------------------- Shipments */

ALTER TABLE "econt_shipments" ADD COLUMN IF NOT EXISTS "parcel_index" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "econt_shipments" ADD COLUMN IF NOT EXISTS "applied_services" jsonb;--> statement-breakpoint
ALTER TABLE "econt_shipments" ADD COLUMN IF NOT EXISTS "status_code" text;--> statement-breakpoint
ALTER TABLE "econt_shipments" ADD COLUMN IF NOT EXISTS "status_details" jsonb;--> statement-breakpoint
ALTER TABLE "econt_shipments" ADD COLUMN IF NOT EXISTS "return_shipment_number" text;--> statement-breakpoint

/* ------------------------------------------------------ Econt settings */

CREATE TABLE IF NOT EXISTS "econt_settings" (
  "id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

/* ------------------------------------------------ One waybill at a time */

-- A row exists while a waybill is being issued, and stays (UNKNOWN) when the
-- answer was lost, because the waybill may exist at Econt.
CREATE TABLE IF NOT EXISTS "econt_label_locks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "parcel_index" integer DEFAULT 0 NOT NULL,
  "state" text DEFAULT 'CREATING' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "econt_label_locks" ADD CONSTRAINT "econt_label_locks_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "econt_label_locks_parcel_key" ON "econt_label_locks" USING btree ("order_id", "parcel_index");
