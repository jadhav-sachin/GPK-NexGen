BEGIN;

-- T11 Priority, SLA risk, deduplicated escalation alerts, and chronic recurrence signals (R07, R08).
-- Uses existing public.grievances, public.work_orders (action = 'ESCALATION'),
-- public.grievance_events, public.notifications (key = 'grievance.escalated'),
-- public.audit_logs, and public.operation_idempotency without mutating existing deadlines.

CREATE TABLE public.sla_alerts (
    alert_id uuid PRIMARY KEY,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    kind text NOT NULL CHECK (kind IN ('AT_RISK', 'OVERDUE', 'RECURRENCE')),
    status text NOT NULL CHECK (status IN ('OPEN', 'ACKNOWLEDGED')),
    severity text NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    heuristic_score double precision CHECK (
        heuristic_score IS NULL OR (heuristic_score >= 0 AND heuristic_score <= 1)
    ),
    estimate_label text NOT NULL CHECK (
        estimate_label = 'HEURISTIC_ESTIMATE_NOT_CALIBRATED_PROBABILITY'
    ),
    risk_factors jsonb NOT NULL,
    dedupe_key text NOT NULL UNIQUE CHECK (btrim(dedupe_key) <> ''),
    escalation_work_order_id uuid REFERENCES public.work_orders(work_order_id),
    escalation_status text NOT NULL CHECK (
        escalation_status IN ('NOT_REQUIRED', 'PENDING', 'COMPLETED', 'FAILED')
    ),
    acknowledged_at timestamptz,
    acknowledged_by uuid REFERENCES public.profiles(user_id),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    CHECK (
        status <> 'ACKNOWLEDGED' OR (acknowledged_at IS NOT NULL AND acknowledged_by IS NOT NULL)
    )
);

CREATE INDEX sla_alerts_status_created_idx
    ON public.sla_alerts (status, created_at DESC, alert_id DESC);

CREATE INDEX sla_alerts_grievance_kind_idx
    ON public.sla_alerts (grievance_id, kind, created_at DESC);

CREATE INDEX sla_alerts_escalation_pending_idx
    ON public.sla_alerts (escalation_status, created_at ASC)
    WHERE escalation_status IN ('PENDING', 'FAILED');

-- Deny-by-default for direct client/PostgREST access. Server uses dedicated DB credentials.
REVOKE ALL ON TABLE public.sla_alerts FROM PUBLIC;
ALTER TABLE public.sla_alerts ENABLE ROW LEVEL SECURITY;

COMMIT;
