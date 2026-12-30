BEGIN;

-- X07: Reopening and Escalating Missed Deadlines

CREATE TABLE public.grievance_escalations (
    grievance_id uuid PRIMARY KEY REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    current_level text NOT NULL CHECK (
        current_level IN ('DUTY_OFFICER', 'SUPERVISOR', 'SENIOR_OFFICER')
    ),
    current_owner_role text NOT NULL CHECK (
        current_owner_role IN ('DUTY_OFFICER', 'SUPERVISOR', 'SENIOR_OFFICER')
    ),
    current_owner_label text NOT NULL CHECK (btrim(current_owner_label) <> ''),
    next_deadline_at timestamptz,
    dispute_reopen_count integer NOT NULL DEFAULT 0 CHECK (dispute_reopen_count >= 0 AND dispute_reopen_count <= 1),
    requires_human_intervention boolean NOT NULL DEFAULT false,
    human_intervention_reason text,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.grievance_escalation_events (
    event_id uuid PRIMARY KEY,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    level text NOT NULL CHECK (
        level IN ('DUTY_OFFICER', 'SUPERVISOR', 'SENIOR_OFFICER')
    ),
    trigger text NOT NULL CHECK (trigger IN ('DISPUTE', 'MISSED_DEADLINE', 'MANUAL_CHECK')),
    owner_role text NOT NULL CHECK (
        owner_role IN ('DUTY_OFFICER', 'SUPERVISOR', 'SENIOR_OFFICER')
    ),
    owner_label text NOT NULL CHECK (btrim(owner_label) <> ''),
    deadline_at timestamptz,
    work_order_id uuid REFERENCES public.work_orders(work_order_id),
    receipt_id uuid,
    simulated boolean NOT NULL DEFAULT true CHECK (simulated = true),
    reason text NOT NULL CHECK (btrim(reason) <> ''),
    dedupe_key text NOT NULL UNIQUE CHECK (btrim(dedupe_key) <> ''),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX grievance_escalation_events_grievance_idx
    ON public.grievance_escalation_events (grievance_id, created_at ASC);

CREATE INDEX grievance_escalations_deadline_idx
    ON public.grievance_escalations (next_deadline_at)
    WHERE requires_human_intervention = false;

REVOKE ALL ON TABLE public.grievance_escalations FROM PUBLIC;
REVOKE ALL ON TABLE public.grievance_escalation_events FROM PUBLIC;
ALTER TABLE public.grievance_escalations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grievance_escalation_events ENABLE ROW LEVEL SECURITY;

COMMIT;
