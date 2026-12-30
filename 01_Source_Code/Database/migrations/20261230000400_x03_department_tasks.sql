BEGIN;

-- X03: Department Tasks, Dependencies, and Hand-off Loop Detection

CREATE TABLE public.department_tasks (
    task_id uuid PRIMARY KEY,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    title text NOT NULL CHECK (btrim(title) <> ''),
    department_id text NOT NULL REFERENCES nivaran_source.departments(department_id),
    owner text,
    due_at timestamptz,
    status text NOT NULL CHECK (
        status IN ('OPEN', 'BLOCKED', 'IN_PROGRESS', 'COMPLETED', 'LOOP_INTERVENTION')
    ),
    required boolean NOT NULL DEFAULT true,
    loop_detected boolean NOT NULL DEFAULT false,
    loop_senior_alerted boolean NOT NULL DEFAULT false,
    progress_note text,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.department_task_dependencies (
    task_id uuid NOT NULL REFERENCES public.department_tasks(task_id) ON DELETE CASCADE,
    depends_on_task_id uuid NOT NULL REFERENCES public.department_tasks(task_id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, depends_on_task_id),
    CHECK (task_id <> depends_on_task_id)
);

CREATE TABLE public.department_task_transfers (
    transfer_id uuid PRIMARY KEY,
    task_id uuid NOT NULL REFERENCES public.department_tasks(task_id) ON DELETE CASCADE,
    from_department_id text NOT NULL REFERENCES nivaran_source.departments(department_id),
    to_department_id text NOT NULL REFERENCES nivaran_source.departments(department_id),
    reason text NOT NULL CHECK (btrim(reason) <> ''),
    progress_note text,
    progress_hash text NOT NULL CHECK (progress_hash ~ '^[0-9a-f]{64}$'),
    actor_role text NOT NULL CHECK (actor_role IN ('officer', 'admin', 'AI_SYSTEM')),
    actor_id text NOT NULL CHECK (btrim(actor_id) <> ''),
    loop_detected boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX department_tasks_grievance_idx
    ON public.department_tasks (grievance_id, created_at ASC);

CREATE INDEX department_tasks_department_status_idx
    ON public.department_tasks (department_id, status);

CREATE INDEX department_task_deps_depends_on_idx
    ON public.department_task_dependencies (depends_on_task_id);

CREATE INDEX department_task_transfers_task_idx
    ON public.department_task_transfers (task_id, created_at ASC);

REVOKE ALL ON TABLE public.department_tasks FROM PUBLIC;
REVOKE ALL ON TABLE public.department_task_dependencies FROM PUBLIC;
REVOKE ALL ON TABLE public.department_task_transfers FROM PUBLIC;
ALTER TABLE public.department_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_task_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_task_transfers ENABLE ROW LEVEL SECURITY;

COMMIT;
