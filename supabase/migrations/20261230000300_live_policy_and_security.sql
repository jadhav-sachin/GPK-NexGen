BEGIN;

-- X01: Live Policy Versioning, Local Rules, Dynamic Schema Fields, and Re-evaluation Log
-- X02: Sanitized Security / Denied-Action Events
-- Strictly additive migration. Does not modify or drop any existing tables or rows.

CREATE TABLE IF NOT EXISTS public.policy_versions (
    version_hash text PRIMARY KEY CHECK (version_hash ~ '^[0-9a-f]{64}$'),
    version_label text NOT NULL UNIQUE CHECK (btrim(version_label) <> ''),
    is_active boolean NOT NULL DEFAULT false,
    department_count integer NOT NULL CHECK (department_count >= 0),
    category_count integer NOT NULL CHECK (category_count >= 0),
    local_rule_count integer NOT NULL CHECK (local_rule_count >= 0),
    field_count integer NOT NULL CHECK (field_count >= 0),
    activated_by text,
    activated_at timestamptz,
    note text,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE UNIQUE INDEX IF NOT EXISTS policy_versions_single_active_idx
    ON public.policy_versions (is_active)
    WHERE is_active = true;

CREATE TABLE IF NOT EXISTS public.policy_version_departments (
    version_hash text NOT NULL REFERENCES public.policy_versions(version_hash) ON DELETE RESTRICT,
    department_id text NOT NULL,
    department_name text NOT NULL,
    service_scope text NOT NULL,
    jurisdiction_type text NOT NULL,
    jurisdiction_mapping text NOT NULL,
    contact_email_demo text NOT NULL,
    contact_channel text NOT NULL,
    mock_webhook_id text NOT NULL,
    is_real_contact boolean NOT NULL,
    notes text NOT NULL,
    PRIMARY KEY (version_hash, department_id)
);

CREATE TABLE IF NOT EXISTS public.policy_version_categories (
    version_hash text NOT NULL REFERENCES public.policy_versions(version_hash) ON DELETE RESTRICT,
    category_id text NOT NULL,
    category text NOT NULL,
    subcategory text NOT NULL,
    responsible_department_id text NOT NULL,
    responsible_department text NOT NULL,
    default_assignee text NOT NULL,
    sla_days integer NOT NULL CHECK (sla_days > 0),
    sensitive boolean NOT NULL,
    identity_hiding boolean NOT NULL,
    default_priority text NOT NULL CHECK (default_priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    auto_resolution_allowed boolean NOT NULL,
    policy_note text NOT NULL,
    required_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
    evidence_mode text CHECK (evidence_mode IS NULL OR evidence_mode IN ('before_after', 'officer_note')),
    supervisor_escalation_hours integer NOT NULL DEFAULT 24 CHECK (supervisor_escalation_hours > 0),
    senior_escalation_hours integer NOT NULL DEFAULT 12 CHECK (senior_escalation_hours > 0),
    PRIMARY KEY (version_hash, category_id)
);

CREATE TABLE IF NOT EXISTS public.policy_version_local_rules (
    version_hash text NOT NULL REFERENCES public.policy_versions(version_hash) ON DELETE RESTRICT,
    category_id text NOT NULL,
    taluka text NOT NULL,
    department_id text NOT NULL,
    sla_days integer NOT NULL CHECK (sla_days > 0),
    require_review boolean NOT NULL,
    PRIMARY KEY (version_hash, category_id, taluka)
);

CREATE TABLE IF NOT EXISTS public.policy_version_fields (
    version_hash text NOT NULL REFERENCES public.policy_versions(version_hash) ON DELETE RESTRICT,
    field_id text NOT NULL,
    prompt text NOT NULL,
    type text NOT NULL CHECK (type IN ('text', 'integer', 'boolean', 'enum')),
    constraint_raw text,
    min_value integer,
    max_value integer,
    choices jsonb,
    PRIMARY KEY (version_hash, field_id)
);

-- Stores dynamic answers and policy-reevaluation metadata without mutating original grievance history.
CREATE TABLE IF NOT EXISTS public.grievance_dynamic_state (
    grievance_id uuid PRIMARY KEY REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    answers jsonb NOT NULL DEFAULT '{}'::jsonb,
    missing_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
    invalid_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
    evidence_mode text CHECK (evidence_mode IS NULL OR evidence_mode IN ('before_after', 'officer_note')),
    supervisor_escalation_hours integer NOT NULL DEFAULT 24 CHECK (supervisor_escalation_hours > 0),
    senior_escalation_hours integer NOT NULL DEFAULT 12 CHECK (senior_escalation_hours > 0),
    last_policy_version_hash text REFERENCES public.policy_versions(version_hash),
    last_policy_version_label text,
    override_applied boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

-- Append-only record of every live policy re-evaluation per (grievance_id, version_hash) for idempotency.
CREATE TABLE IF NOT EXISTS public.policy_reevaluations (
    reevaluation_id uuid PRIMARY KEY,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    version_hash text NOT NULL REFERENCES public.policy_versions(version_hash) ON DELETE RESTRICT,
    version_label text NOT NULL,
    previous_department_id text,
    effective_department_id text,
    previous_due_at timestamptz,
    effective_due_at timestamptz,
    requires_human_review boolean NOT NULL,
    missing_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
    invalid_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
    changed boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    UNIQUE (grievance_id, version_hash)
);

-- X02: Append-only sanitized security / denied-action events (never stores raw citizen identity or secrets).
CREATE TABLE IF NOT EXISTS public.security_events (
    event_id uuid PRIMARY KEY,
    request_id uuid NOT NULL,
    actor text NOT NULL CHECK (actor IN ('AI_SYSTEM', 'citizen', 'officer', 'admin')),
    action text NOT NULL CHECK (btrim(action) <> ''),
    tool text,
    outcome text NOT NULL CHECK (outcome IN ('DENIED', 'FLAGGED', 'RATE_LIMITED')),
    severity text NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    signals jsonb NOT NULL DEFAULT '[]'::jsonb,
    sanitized_reason text NOT NULL CHECK (btrim(sanitized_reason) <> ''),
    policy_version text,
    grievance_id uuid,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX IF NOT EXISTS security_events_created_idx ON public.security_events (created_at DESC);
CREATE INDEX IF NOT EXISTS security_events_outcome_idx ON public.security_events (outcome, created_at DESC);
CREATE INDEX IF NOT EXISTS policy_reevaluations_version_idx ON public.policy_reevaluations (version_hash, created_at DESC);

-- Append-only guarantees for immutable policy snapshots, re-evaluations, and security logs.
CREATE TRIGGER policy_reevaluations_append_only
    BEFORE UPDATE OR DELETE ON public.policy_reevaluations
    FOR EACH ROW EXECUTE FUNCTION public.forbid_row_mutation();

CREATE TRIGGER security_events_append_only
    BEFORE UPDATE OR DELETE ON public.security_events
    FOR EACH ROW EXECUTE FUNCTION public.forbid_row_mutation();

-- Deny-by-default for direct client/PostgREST access. Server uses dedicated DB credentials.
REVOKE ALL ON TABLE public.policy_versions FROM PUBLIC;
REVOKE ALL ON TABLE public.policy_version_departments FROM PUBLIC;
REVOKE ALL ON TABLE public.policy_version_categories FROM PUBLIC;
REVOKE ALL ON TABLE public.policy_version_local_rules FROM PUBLIC;
REVOKE ALL ON TABLE public.policy_version_fields FROM PUBLIC;
REVOKE ALL ON TABLE public.grievance_dynamic_state FROM PUBLIC;
REVOKE ALL ON TABLE public.policy_reevaluations FROM PUBLIC;
REVOKE ALL ON TABLE public.security_events FROM PUBLIC;

ALTER TABLE public.policy_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_version_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_version_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_version_local_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_version_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grievance_dynamic_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_reevaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;

COMMIT;
