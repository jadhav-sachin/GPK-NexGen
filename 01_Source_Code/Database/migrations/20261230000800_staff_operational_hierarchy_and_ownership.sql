BEGIN;

-- Staff operational hierarchy (DUTY_OFFICER, SUPERVISOR, SENIOR_OFFICER) and real escalation ownership.
-- Strictly additive migration. Preserves all existing profiles, grievances, and escalations.

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS operational_level text NOT NULL DEFAULT 'DUTY_OFFICER'
        CHECK (operational_level IN ('DUTY_OFFICER', 'SUPERVISOR', 'SENIOR_OFFICER')),
    ADD COLUMN IF NOT EXISTS display_name text;

CREATE INDEX IF NOT EXISTS profiles_department_level_active_idx
    ON public.profiles (department_id, operational_level, active)
    WHERE role = 'officer';

ALTER TABLE public.grievances
    ADD COLUMN IF NOT EXISTS assigned_officer_id uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS grievances_assigned_officer_idx
    ON public.grievances (assigned_officer_id, status)
    WHERE assigned_officer_id IS NOT NULL;

ALTER TABLE public.grievance_escalations
    ADD COLUMN IF NOT EXISTS current_owner_user_id uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL;

ALTER TABLE public.grievance_escalation_events
    ADD COLUMN IF NOT EXISTS owner_user_id uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL;

COMMIT;
