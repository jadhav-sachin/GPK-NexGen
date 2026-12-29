BEGIN;

-- T08a durable orchestration state for bounded assignment workflows.
-- Append-only event/tool logs reuse public.forbid_row_mutation() from migration 000300.

CREATE TABLE public.agent_runs (
    run_id uuid PRIMARY KEY,
    grievance_id uuid REFERENCES public.grievances(grievance_id),
    conversation_id uuid REFERENCES public.conversations(conversation_id),
    workflow text NOT NULL CHECK (workflow IN ('ASSIGNMENT')),
    state text NOT NULL CHECK (state IN ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'REVIEW', 'RETRY')),
    checkpoint jsonb NOT NULL DEFAULT '{}'::jsonb,
    trace_id text,
    request_id uuid NOT NULL,
    policy_version text CHECK (policy_version IS NULL OR policy_version ~ '^[0-9a-f]{64}$'),
    idempotency_key uuid NOT NULL UNIQUE,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
    lease_owner text,
    lease_expires_at timestamptz,
    next_attempt_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    last_error_code text,
    started_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    finished_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    CHECK (grievance_id IS NOT NULL OR conversation_id IS NOT NULL)
);

-- Strictly one logical assignment run per confirmed grievance.
CREATE UNIQUE INDEX agent_runs_grievance_workflow_uidx
    ON public.agent_runs (grievance_id, workflow)
    WHERE grievance_id IS NOT NULL;

CREATE INDEX agent_runs_claimable_idx
    ON public.agent_runs (state, next_attempt_at ASC, started_at ASC)
    WHERE state IN ('PENDING', 'RETRY');

CREATE INDEX agent_runs_expired_lease_idx
    ON public.agent_runs (lease_expires_at ASC)
    WHERE state = 'RUNNING';

CREATE INDEX agent_runs_grievance_idx
    ON public.agent_runs (grievance_id);

CREATE TABLE public.agent_run_events (
    event_id uuid PRIMARY KEY,
    run_id uuid NOT NULL REFERENCES public.agent_runs(run_id),
    sequence integer NOT NULL CHECK (sequence > 0),
    step text NOT NULL CHECK (step IN ('INTAKE', 'RETRIEVAL', 'PROPOSAL', 'POLICY', 'EXECUTION', 'MONITORING')),
    state text NOT NULL CHECK (state IN ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'REVIEW', 'RETRY')),
    reason text CHECK (
        reason IS NULL OR reason IN (
            'SENSITIVE', 'IDENTITY_HIDING', 'UNKNOWN_POLICY', 'UNCERTAIN',
            'CONFLICTING_EVIDENCE', 'UNKNOWN_JURISDICTION', 'FAILED_ACTION', 'DISPUTE'
        )
    ),
    evidence_ids jsonb NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(evidence_ids) = 'array' AND jsonb_array_length(evidence_ids) <= 5),
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    UNIQUE (run_id, sequence)
);

CREATE TABLE public.tool_executions (
    execution_id uuid PRIMARY KEY,
    run_id uuid NOT NULL REFERENCES public.agent_runs(run_id),
    tool text NOT NULL CHECK (btrim(tool) <> ''),
    arguments jsonb NOT NULL DEFAULT '{}'::jsonb,
    result jsonb NOT NULL DEFAULT '{}'::jsonb,
    outcome text NOT NULL CHECK (outcome IN ('SUCCEEDED', 'DENIED', 'FAILED', 'REVIEW')),
    idempotency_key uuid NOT NULL UNIQUE,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX agent_run_events_run_seq_idx
    ON public.agent_run_events (run_id, sequence ASC);

CREATE INDEX tool_executions_run_created_idx
    ON public.tool_executions (run_id, created_at ASC);

CREATE TRIGGER agent_run_events_append_only
    BEFORE UPDATE OR DELETE ON public.agent_run_events
    FOR EACH ROW EXECUTE FUNCTION public.forbid_row_mutation();

CREATE TRIGGER tool_executions_append_only
    BEFORE UPDATE OR DELETE ON public.tool_executions
    FOR EACH ROW EXECUTE FUNCTION public.forbid_row_mutation();

-- Enforce FK for all newly confirmed conversations without breaking pre-T08a correlation IDs.
ALTER TABLE public.conversations
    ADD CONSTRAINT conversations_run_fk
    FOREIGN KEY (run_id) REFERENCES public.agent_runs(run_id)
    NOT VALID;

-- Deny-by-default for direct client/PostgREST access. Server uses dedicated DB credentials.
REVOKE ALL ON TABLE public.agent_runs FROM PUBLIC;
REVOKE ALL ON TABLE public.agent_run_events FROM PUBLIC;
REVOKE ALL ON TABLE public.tool_executions FROM PUBLIC;

ALTER TABLE public.agent_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_run_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tool_executions ENABLE ROW LEVEL SECURITY;

COMMIT;
