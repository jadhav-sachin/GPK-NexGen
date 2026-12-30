BEGIN;

-- X05: Silent Citizens Missing-Reply Reminders and Urgent Human Flags
-- Strictly additive migration. Silence never counts as agreement or closure.

CREATE TABLE IF NOT EXISTS public.silent_citizen_reminders (
    reminder_id uuid PRIMARY KEY,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    citizen_id uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE RESTRICT,
    resolution_version integer CHECK (resolution_version IS NULL OR resolution_version > 0),
    silent_hours double precision NOT NULL CHECK (silent_hours >= 0),
    urgent_human_flag boolean NOT NULL DEFAULT false,
    silence_never_implies_agreement boolean NOT NULL DEFAULT true CHECK (silence_never_implies_agreement = true),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    acknowledged_at timestamptz,
    UNIQUE (grievance_id, resolution_version)
);

CREATE INDEX IF NOT EXISTS silent_citizen_reminders_citizen_idx
    ON public.silent_citizen_reminders (citizen_id, created_at DESC);

CREATE INDEX IF NOT EXISTS silent_citizen_reminders_urgent_idx
    ON public.silent_citizen_reminders (urgent_human_flag, created_at DESC);

REVOKE ALL ON TABLE public.silent_citizen_reminders FROM PUBLIC;
ALTER TABLE public.silent_citizen_reminders ENABLE ROW LEVEL SECURITY;

COMMIT;
