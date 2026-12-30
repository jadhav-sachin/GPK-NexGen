BEGIN;

-- X04: Field Verification and Anti-Spoofing
-- X06: Recurring Hotspots, Root Cause Hypotheses, and Preventive Inspection Recommendations
-- Strictly additive migration. Preserves all existing tables and rows.

CREATE TABLE IF NOT EXISTS public.field_verifications (
    verification_id uuid PRIMARY KEY,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    policy_version text,
    evidence_mode text CHECK (evidence_mode IS NULL OR evidence_mode IN ('before_after', 'officer_note')),
    verdict text NOT NULL CHECK (verdict IN ('PLAUSIBLE_REPAIR', 'NEEDS_MORE_EVIDENCE', 'DOUBTFUL')),
    confidence double precision CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
    provider text NOT NULL CHECK (provider IN ('GEMINI_MULTIMODAL', 'DETERMINISTIC_IMAGE', 'HYBRID')),
    ai_can_certify_completion boolean NOT NULL DEFAULT false CHECK (ai_can_certify_completion = false),
    requires_human_review boolean NOT NULL DEFAULT true,
    review_status text NOT NULL DEFAULT 'PENDING_REVIEW'
        CHECK (review_status IN ('PENDING_REVIEW', 'ACCEPTED', 'MORE_EVIDENCE_REQUESTED')),
    reviewed_by uuid REFERENCES public.profiles(user_id),
    review_reason text,
    reviewed_at timestamptz,
    matched_evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
    suspicious_observations jsonb NOT NULL DEFAULT '[]'::jsonb,
    apparent_changes jsonb NOT NULL DEFAULT '[]'::jsonb,
    remaining_uncertainty jsonb NOT NULL DEFAULT '[]'::jsonb,
    officer_note text NOT NULL CHECK (btrim(officer_note) <> ''),
    observed_at timestamptz,
    locality_hint text,
    submitted_by uuid NOT NULL REFERENCES public.profiles(user_id),
    submitted_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    idempotency_key text NOT NULL,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    UNIQUE (grievance_id, submitted_by, idempotency_key)
);

CREATE INDEX IF NOT EXISTS field_verifications_grievance_idx
    ON public.field_verifications (grievance_id, submitted_at DESC);

CREATE TABLE IF NOT EXISTS public.field_evidence_photos (
    photo_id uuid PRIMARY KEY,
    verification_id uuid NOT NULL REFERENCES public.field_verifications(verification_id) ON DELETE RESTRICT,
    grievance_id uuid NOT NULL REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    role text NOT NULL CHECK (role IN ('BEFORE', 'AFTER')),
    mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
    byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 2097152),
    width integer CHECK (width IS NULL OR width > 0),
    height integer CHECK (height IS NULL OR height > 0),
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    dhash text CHECK (dhash IS NULL OR dhash ~ '^[0-9a-f]{16}$'),
    captured_at timestamptz,
    latitude double precision CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
    longitude double precision CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
    locality_hint text,
    reuse_detected boolean NOT NULL DEFAULT false,
    crop_or_similarity_detected boolean NOT NULL DEFAULT false,
    similarity_score double precision CHECK (similarity_score IS NULL OR (similarity_score >= 0 AND similarity_score <= 1)),
    matched_grievance_id uuid REFERENCES public.grievances(grievance_id) ON DELETE RESTRICT,
    data_base64 text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX IF NOT EXISTS field_evidence_photos_sha256_idx
    ON public.field_evidence_photos (sha256);

CREATE INDEX IF NOT EXISTS field_evidence_photos_dhash_idx
    ON public.field_evidence_photos (dhash)
    WHERE dhash IS NOT NULL;

CREATE INDEX IF NOT EXISTS field_evidence_photos_verification_idx
    ON public.field_evidence_photos (verification_id, role);

CREATE TABLE IF NOT EXISTS public.recurring_hotspots (
    hotspot_id uuid PRIMARY KEY,
    category_id text REFERENCES nivaran_source.categories(category_id),
    department_id text REFERENCES nivaran_source.departments(department_id),
    normalized_location text NOT NULL CHECK (btrim(normalized_location) <> ''),
    broad_location text NOT NULL CHECK (btrim(broad_location) <> ''),
    pattern_type text NOT NULL CHECK (pattern_type IN ('RECURRING_HOTSPOT', 'SIMULTANEOUS_DUPLICATE_CLUSTER', 'MIXED')),
    recurrence_count integer NOT NULL DEFAULT 0 CHECK (recurrence_count >= 0),
    duplicate_cluster_count integer NOT NULL DEFAULT 0 CHECK (duplicate_cluster_count >= 0),
    distinct_incident_count integer NOT NULL DEFAULT 0 CHECK (distinct_incident_count >= 0),
    span_days double precision NOT NULL DEFAULT 0 CHECK (span_days >= 0),
    citations jsonb NOT NULL DEFAULT '[]'::jsonb,
    distinction_explanation text NOT NULL,
    root_cause_hypotheses jsonb NOT NULL DEFAULT '[]'::jsonb,
    uncertainty_summary text NOT NULL,
    provider text NOT NULL CHECK (provider IN ('GEMINI', 'DETERMINISTIC')),
    analyzed_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    UNIQUE (category_id, normalized_location)
);

CREATE INDEX IF NOT EXISTS recurring_hotspots_analyzed_idx
    ON public.recurring_hotspots (analyzed_at DESC, hotspot_id DESC);

CREATE TABLE IF NOT EXISTS public.hotspot_recommendations (
    recommendation_id uuid PRIMARY KEY,
    hotspot_id uuid NOT NULL REFERENCES public.recurring_hotspots(hotspot_id) ON DELETE RESTRICT,
    title text NOT NULL CHECK (btrim(title) <> ''),
    inspection_scope text NOT NULL,
    rationale text NOT NULL,
    status text NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'APPROVED', 'DISMISSED')),
    reviewed_by uuid REFERENCES public.profiles(user_id),
    review_reason text,
    reviewed_at timestamptz,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX IF NOT EXISTS hotspot_recommendations_hotspot_idx
    ON public.hotspot_recommendations (hotspot_id, created_at ASC);

-- Deny-by-default for direct client/PostgREST access. Server uses dedicated DB credentials.
REVOKE ALL ON TABLE public.field_verifications FROM PUBLIC;
REVOKE ALL ON TABLE public.field_evidence_photos FROM PUBLIC;
REVOKE ALL ON TABLE public.recurring_hotspots FROM PUBLIC;
REVOKE ALL ON TABLE public.hotspot_recommendations FROM PUBLIC;

ALTER TABLE public.field_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_evidence_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_hotspots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hotspot_recommendations ENABLE ROW LEVEL SECURITY;

COMMIT;
