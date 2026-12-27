BEGIN;

-- Operational grievance lifecycle, deterministic policy snapshots, work orders,
-- immutable resolution versions, feedback, human review queue, outbox notifications,
-- append-only audit logs, and transactional idempotency keys.

CREATE TABLE public.grievances (
    grievance_id uuid PRIMARY KEY,
    reference text NOT NULL UNIQUE CHECK (btrim(reference) <> ''),
    citizen_id uuid NOT NULL REFERENCES public.profiles(user_id),
    category_id text REFERENCES nivaran_source.categories(category_id),
    department_id text REFERENCES nivaran_source.departments(department_id),
    assignee text,
    broad_location text,
    description text NOT NULL CHECK (btrim(description) <> ''),
    summary text,
    sentiment text,
    confidence double precision CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
    priority text NOT NULL CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    policy_version text CHECK (policy_version IS NULL OR policy_version ~ '^[0-9a-f]{64}$'),
    policy_snapshot jsonb,
    sensitive boolean NOT NULL DEFAULT false,
    identity_hiding boolean NOT NULL DEFAULT false,
    status text NOT NULL CHECK (
        status IN (
            'SUBMITTED', 'ASSESSING', 'HUMAN_REVIEW', 'ASSIGNED',
            'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REOPENED'
        )
    ),
    due_at timestamptz,
    reopened_at timestamptz,
    current_resolution_version integer CHECK (current_resolution_version IS NULL OR current_resolution_version > 0),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    submitted_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

-- Enforce referential integrity for restricted identity records introduced in T04.
ALTER TABLE public.grievance_identity
    ADD CONSTRAINT grievance_identity_grievance_fk
    FOREIGN KEY (grievance_id) REFERENCES public.grievances(grievance_id)
    ON DELETE RESTRICT;

CREATE TABLE public.grievance_events (
    event_id uuid PRIMARY KEY,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id),
    actor_kind text NOT NULL CHECK (actor_kind IN ('system', 'human')),
    actor_id text NOT NULL CHECK (btrim(actor_id) <> ''),
    previous_status text CHECK (
        previous_status IS NULL OR previous_status IN (
            'SUBMITTED', 'ASSESSING', 'HUMAN_REVIEW', 'ASSIGNED',
            'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REOPENED'
        )
    ),
    status text NOT NULL CHECK (
        status IN (
            'SUBMITTED', 'ASSESSING', 'HUMAN_REVIEW', 'ASSIGNED',
            'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REOPENED'
        )
    ),
    reason text,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.work_orders (
    work_order_id uuid PRIMARY KEY,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id),
    action text NOT NULL CHECK (action IN ('ROUTING', 'RESOLUTION', 'ESCALATION')),
    simulated boolean NOT NULL DEFAULT true CHECK (simulated = true),
    dispatch_channel text NOT NULL CHECK (btrim(dispatch_channel) <> ''),
    status text NOT NULL CHECK (status IN ('PENDING', 'SENT', 'COMPLETED', 'FAILED')),
    receipt_id uuid,
    receipt_outcome text,
    receipt_at timestamptz,
    idempotency_key uuid NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    CHECK (
        status <> 'COMPLETED' OR (receipt_id IS NOT NULL AND receipt_outcome IS NOT NULL AND receipt_at IS NOT NULL)
    )
);

CREATE TABLE public.grievance_resolutions (
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id),
    resolution_version integer NOT NULL CHECK (resolution_version > 0),
    actor_kind text NOT NULL CHECK (actor_kind IN ('system', 'human')),
    actor_id text NOT NULL CHECK (btrim(actor_id) <> ''),
    work_order_id uuid REFERENCES public.work_orders(work_order_id),
    receipt_id uuid,
    evidence text NOT NULL CHECK (btrim(evidence) <> ''),
    resolution_text text NOT NULL CHECK (btrim(resolution_text) <> ''),
    policy_version text NOT NULL CHECK (policy_version ~ '^[0-9a-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (grievance_id, resolution_version)
);

CREATE TABLE public.feedback (
    feedback_id uuid PRIMARY KEY,
    grievance_id uuid NOT NULL,
    citizen_id uuid NOT NULL REFERENCES public.profiles(user_id),
    resolution_version integer NOT NULL CHECK (resolution_version > 0),
    decision text NOT NULL CHECK (decision IN ('CONFIRM', 'DISPUTE')),
    comment text,
    idempotency_key uuid NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    FOREIGN KEY (grievance_id, resolution_version)
        REFERENCES public.grievance_resolutions(grievance_id, resolution_version),
    -- Allows CONFIRM then later DISPUTE on the same resolution version while preventing duplicate decisions.
    UNIQUE (grievance_id, resolution_version, decision)
);

CREATE TABLE public.human_reviews (
    review_id uuid PRIMARY KEY,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id),
    reason text NOT NULL CHECK (
        reason IN (
            'SENSITIVE', 'IDENTITY_HIDING', 'UNKNOWN_POLICY', 'UNCERTAIN',
            'CONFLICTING_EVIDENCE', 'UNKNOWN_JURISDICTION', 'FAILED_ACTION', 'DISPUTE'
        )
    ),
    status text NOT NULL CHECK (status IN ('OPEN', 'APPROVED', 'REJECTED_RECOMMENDATION')),
    reviewer_id uuid REFERENCES public.profiles(user_id),
    decision_reason text,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.notifications (
    notification_id uuid PRIMARY KEY,
    citizen_id uuid NOT NULL REFERENCES public.profiles(user_id),
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id),
    event_id uuid NOT NULL REFERENCES public.grievance_events(event_id),
    key text NOT NULL CHECK (
        key IN (
            'grievance.submitted', 'grievance.review', 'grievance.assigned',
            'grievance.inProgress', 'grievance.resolved', 'grievance.closed',
            'grievance.reopened', 'grievance.escalated'
        )
    ),
    channel text NOT NULL DEFAULT 'IN_APP' CHECK (channel = 'IN_APP'),
    resolution_version integer CHECK (resolution_version IS NULL OR resolution_version > 0),
    dedupe_key text NOT NULL UNIQUE,
    read_at timestamptz,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.audit_logs (
    event_id uuid PRIMARY KEY,
    request_id uuid NOT NULL,
    run_id uuid,
    target_id uuid NOT NULL,
    actor text NOT NULL CHECK (actor IN ('AI_SYSTEM', 'citizen', 'officer', 'admin')),
    actor_id text NOT NULL CHECK (btrim(actor_id) <> ''),
    action text NOT NULL CHECK (btrim(action) <> ''),
    model text,
    tool text,
    confidence double precision CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
    policy_version text CHECK (policy_version IS NULL OR policy_version ~ '^[0-9a-f]{64}$'),
    reason text CHECK (
        reason IS NULL OR reason IN (
            'SENSITIVE', 'IDENTITY_HIDING', 'UNKNOWN_POLICY', 'UNCERTAIN',
            'CONFLICTING_EVIDENCE', 'UNKNOWN_JURISDICTION', 'FAILED_ACTION', 'DISPUTE'
        )
    ),
    decision_summary text NOT NULL CHECK (btrim(decision_summary) <> ''),
    outcome text NOT NULL CHECK (outcome IN ('SUCCEEDED', 'DENIED', 'FAILED', 'REVIEW')),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.operation_idempotency (
    scope text NOT NULL,
    caller_id text NOT NULL,
    idempotency_key uuid NOT NULL,
    request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
    status_code integer NOT NULL,
    response_body jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (scope, caller_id, idempotency_key)
);

CREATE INDEX ON public.grievances (citizen_id, status, submitted_at DESC);
CREATE INDEX ON public.grievances (department_id, status, submitted_at DESC);
CREATE INDEX ON public.grievances (due_at) WHERE status NOT IN ('RESOLVED', 'CLOSED');
CREATE INDEX ON public.grievances (category_id, broad_location, submitted_at DESC);
CREATE INDEX ON public.grievance_events (grievance_id, created_at ASC);
CREATE INDEX ON public.work_orders (grievance_id, created_at DESC);
CREATE INDEX ON public.human_reviews (status, created_at DESC);
CREATE INDEX ON public.human_reviews (grievance_id, status);
CREATE INDEX ON public.notifications (citizen_id, created_at DESC);
CREATE INDEX ON public.audit_logs (target_id, created_at DESC);
CREATE INDEX ON public.audit_logs (created_at DESC);

-- Append-only guarantees for immutable history and audit trails.
CREATE OR REPLACE FUNCTION public.forbid_row_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'Table %.% is append-only', TG_TABLE_SCHEMA, TG_TABLE_NAME
        USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER grievance_events_append_only
    BEFORE UPDATE OR DELETE ON public.grievance_events
    FOR EACH ROW EXECUTE FUNCTION public.forbid_row_mutation();

CREATE TRIGGER grievance_resolutions_append_only
    BEFORE UPDATE OR DELETE ON public.grievance_resolutions
    FOR EACH ROW EXECUTE FUNCTION public.forbid_row_mutation();

CREATE TRIGGER feedback_append_only
    BEFORE UPDATE OR DELETE ON public.feedback
    FOR EACH ROW EXECUTE FUNCTION public.forbid_row_mutation();

CREATE TRIGGER audit_logs_append_only
    BEFORE UPDATE OR DELETE ON public.audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.forbid_row_mutation();

-- Deny-by-default for direct client/PostgREST access. Server uses dedicated DB credentials.
REVOKE ALL ON TABLE public.grievances FROM PUBLIC;
REVOKE ALL ON TABLE public.grievance_events FROM PUBLIC;
REVOKE ALL ON TABLE public.work_orders FROM PUBLIC;
REVOKE ALL ON TABLE public.grievance_resolutions FROM PUBLIC;
REVOKE ALL ON TABLE public.feedback FROM PUBLIC;
REVOKE ALL ON TABLE public.human_reviews FROM PUBLIC;
REVOKE ALL ON TABLE public.notifications FROM PUBLIC;
REVOKE ALL ON TABLE public.audit_logs FROM PUBLIC;
REVOKE ALL ON TABLE public.operation_idempotency FROM PUBLIC;

ALTER TABLE public.grievances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grievance_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grievance_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.human_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_idempotency ENABLE ROW LEVEL SECURITY;

COMMIT;
