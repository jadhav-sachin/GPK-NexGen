BEGIN;

-- Additive columns supporting mandatory citizen profile completion.
-- Preserves all existing profiles and constraints.

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS address text,
    ADD COLUMN IF NOT EXISTS district text,
    ADD COLUMN IF NOT EXISTS state text,
    ADD COLUMN IF NOT EXISTS pin_code text;

COMMIT;
