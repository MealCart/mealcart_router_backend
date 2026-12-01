BEGIN;
ALTER TABLE public.mealcart_delivery_completions ADD COLUMN IF NOT EXISTS proof_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.mealcart_collection_completions ADD COLUMN IF NOT EXISTS proof_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMIT;
