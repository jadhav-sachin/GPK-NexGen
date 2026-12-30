BEGIN;

-- Trusted server-managed profiles. Role and department are never hydrated from client JWT claims.
CREATE TABLE public.profiles (
    user_id uuid PRIMARY KEY,
    role text NOT NULL CHECK (role IN ('citizen', 'officer', 'admin')),
    department_id text REFERENCES nivaran_source.departments(department_id),
    can_review_unassigned boolean NOT NULL DEFAULT false,
    can_access_protected_identity boolean NOT NULL DEFAULT false,
    active boolean NOT NULL DEFAULT true,
    preferred_language text NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'hi', 'mr')),
    provisioned_by text NOT NULL CHECK (btrim(provisioned_by) <> ''),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    CONSTRAINT profiles_role_scope_check CHECK (
        (role = 'citizen' AND department_id IS NULL AND can_review_unassigned = false AND can_access_protected_identity = false)
        OR (role = 'officer' AND department_id IS NOT NULL)
        OR (role = 'admin')
    )
);

-- Restricted identity storage kept separate from operational summaries, traces, and public aggregates.
CREATE TABLE public.grievance_identity (
    grievance_id uuid PRIMARY KEY,
    citizen_id uuid NOT NULL REFERENCES public.profiles(user_id),
    identity_hiding boolean NOT NULL DEFAULT false,
    contact_name text,
    contact_channel text,
    exact_location text,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX ON public.profiles (role, department_id);
CREATE INDEX ON public.grievance_identity (citizen_id);

-- Deny-by-default for direct client/PostgREST access. Server uses dedicated DB credentials.
REVOKE ALL ON TABLE public.profiles FROM PUBLIC;
REVOKE ALL ON TABLE public.grievance_identity FROM PUBLIC;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grievance_identity ENABLE ROW LEVEL SECURITY;

COMMIT;
