BEGIN;

-- Optional citizen contact/address attributes for dedicated My Profile page.
-- Strictly additive migration. Preserves all existing profiles and constraints.

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS phone text,
    ADD COLUMN IF NOT EXISTS locality text,
    ADD COLUMN IF NOT EXISTS city text;

COMMIT;
