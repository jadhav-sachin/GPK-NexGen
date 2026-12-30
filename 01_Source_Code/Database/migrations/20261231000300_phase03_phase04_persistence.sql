BEGIN;

-- Phase 03: Durable incident-level collective feedback snapshots keyed by
-- (incident_id, resolution_cycle_id). Prevents duplicate alerts/interventions
-- during concurrent feedback submissions or replayed events.

CREATE TABLE IF NOT EXISTS public.incident_feedback_snapshots (
    snapshot_id uuid PRIMARY KEY,
    incident_id uuid NOT NULL REFERENCES public.incidents(incident_id) ON DELETE CASCADE,
    resolution_cycle_id text NOT NULL CHECK (btrim(resolution_cycle_id) <> ''),
    eligible_grievances integer NOT NULL CHECK (eligible_grievances >= 0),
    eligible_citizens integer NOT NULL CHECK (eligible_citizens >= 0),
    responding_citizens integer NOT NULL CHECK (responding_citizens >= 0),
    completely_resolved_count integer NOT NULL CHECK (completely_resolved_count >= 0),
    partially_resolved_count integer NOT NULL CHECK (partially_resolved_count >= 0),
    unresolved_count integer NOT NULL CHECK (unresolved_count >= 0),
    failed_outcomes_count integer NOT NULL CHECK (failed_outcomes_count >= 0),
    failure_rate_pct numeric(5, 1) NOT NULL CHECK (failure_rate_pct >= 0 AND failure_rate_pct <= 100),
    participation_rate_pct numeric(5, 1) NOT NULL CHECK (participation_rate_pct >= 0 AND participation_rate_pct <= 100),
    average_rating numeric(3, 2) CHECK (average_rating IS NULL OR (average_rating >= 1 AND average_rating <= 5)),
    low_ratings_count integer NOT NULL CHECK (low_ratings_count >= 0),
    review_level text NOT NULL CHECK (
        review_level IN (
            'NONE',
            'INDIVIDUAL_DISPUTE',
            'INCIDENT_REASSESSMENT',
            'HIGH_PRIORITY_REVIEW',
            'SENIOR_INTERVENTION'
        )
    ),
    service_quality_alert boolean NOT NULL DEFAULT false,
    repeated_cycle_failure boolean NOT NULL DEFAULT false,
    common_reasons_json jsonb NOT NULL DEFAULT '[]'::jsonb,
    summary_text text NOT NULL CHECK (btrim(summary_text) <> ''),
    recommended_action text NOT NULL CHECK (btrim(recommended_action) <> ''),
    idempotency_signature text NOT NULL UNIQUE CHECK (btrim(idempotency_signature) <> ''),
    computed_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    UNIQUE (incident_id, resolution_cycle_id)
);

CREATE INDEX IF NOT EXISTS incident_feedback_snapshots_level_idx
    ON public.incident_feedback_snapshots (review_level, computed_at DESC);

-- Phase 04: Durable transactional email outbox preserving pending/retrying
-- deliveries across restarts with logical delivery idempotency.

CREATE TABLE IF NOT EXISTS public.email_outbox (
    delivery_key text PRIMARY KEY CHECK (btrim(delivery_key) <> ''),
    event_id text NOT NULL CHECK (btrim(event_id) <> ''),
    event_kind text NOT NULL CHECK (btrim(event_kind) <> ''),
    reference text NOT NULL CHECK (btrim(reference) <> ''),
    recipient_id text NOT NULL CHECK (btrim(recipient_id) <> ''),
    recipient_email text NOT NULL CHECK (btrim(recipient_email) <> ''),
    subject text NOT NULL,
    html_body text NOT NULL,
    text_body text NOT NULL,
    action_url text NOT NULL,
    privacy_redacted boolean NOT NULL DEFAULT false,
    status text NOT NULL CHECK (
        status IN ('PENDING', 'PROCESSING', 'SENT', 'RETRYING', 'FAILED', 'SIMULATED')
    ),
    attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    max_attempts integer NOT NULL DEFAULT 4 CHECK (max_attempts > 0),
    next_attempt_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    provider_message_id text,
    last_error text,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX IF NOT EXISTS email_outbox_pending_idx
    ON public.email_outbox (status, next_attempt_at ASC)
    WHERE status IN ('PENDING', 'RETRYING');

COMMIT;
