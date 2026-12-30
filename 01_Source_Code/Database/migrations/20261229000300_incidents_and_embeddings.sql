BEGIN;

-- T10 incident fusion and live grievance embeddings (R06).
-- Preserves individual grievances, timelines, and notifications; never silently merges records.

CREATE TABLE public.grievance_embeddings (
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    model text NOT NULL CHECK (btrim(model) <> ''),
    dimensions integer NOT NULL CHECK (dimensions > 0),
    embedding_version text NOT NULL CHECK (btrim(embedding_version) <> ''),
    content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
    embedding vector(768) NOT NULL,
    indexed_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (grievance_id, model),
    CHECK (vector_dims(embedding) = dimensions)
);

CREATE INDEX grievance_embeddings_model_dims_idx
    ON public.grievance_embeddings (model, dimensions);

CREATE TABLE public.incidents (
    incident_id uuid PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('DUPLICATE_CLUSTER', 'RECURRING_INCIDENT')),
    status text NOT NULL CHECK (status IN ('CANDIDATE', 'CONFIRMED', 'REJECTED')),
    category_id text REFERENCES nivaran_source.categories(category_id),
    department_id text REFERENCES nivaran_source.departments(department_id),
    broad_location text NOT NULL CHECK (btrim(broad_location) <> ''),
    display_location text NOT NULL CHECK (btrim(display_location) <> ''),
    evidence_summary text NOT NULL CHECK (btrim(evidence_summary) <> ''),
    window_days double precision NOT NULL CHECK (window_days > 0),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.incident_members (
    incident_id uuid NOT NULL REFERENCES public.incidents(incident_id) ON DELETE RESTRICT,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    state text NOT NULL CHECK (state IN ('CANDIDATE', 'CONFIRMED', 'REJECTED')),
    relation text NOT NULL CHECK (relation IN ('DUPLICATE_CANDIDATE', 'RECURRING_INSTANCE')),
    score double precision CHECK (score IS NULL OR (score >= -1 AND score <= 1)),
    evidence jsonb NOT NULL,
    reviewer_id uuid REFERENCES public.profiles(user_id),
    decision_reason text,
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (incident_id, grievance_id),
    CHECK (
        state = 'CANDIDATE' OR (reviewer_id IS NOT NULL AND decision_reason IS NOT NULL AND reviewed_at IS NOT NULL)
    )
);

-- Enforce at most one confirmed active incident group per grievance.
CREATE UNIQUE INDEX incident_members_one_confirmed_per_grievance_idx
    ON public.incident_members (grievance_id)
    WHERE state = 'CONFIRMED';

CREATE INDEX incidents_status_updated_idx
    ON public.incidents (status, updated_at DESC, incident_id DESC);

CREATE INDEX incidents_match_lookup_idx
    ON public.incidents (category_id, broad_location, kind, status, updated_at DESC);

CREATE INDEX incident_members_grievance_idx
    ON public.incident_members (grievance_id, state);

-- Deny-by-default for direct client/PostgREST access. Server uses dedicated DB credentials.
REVOKE ALL ON TABLE public.grievance_embeddings FROM PUBLIC;
REVOKE ALL ON TABLE public.incidents FROM PUBLIC;
REVOKE ALL ON TABLE public.incident_members FROM PUBLIC;

ALTER TABLE public.grievance_embeddings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incident_members ENABLE ROW LEVEL SECURITY;

COMMIT;
