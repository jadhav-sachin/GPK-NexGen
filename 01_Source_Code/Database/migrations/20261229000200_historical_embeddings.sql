BEGIN;

-- T07 historical grievance embeddings (pgvector) for semantic precedent retrieval (R05).
-- Source rows in nivaran_source.historical_grievances remain immutable.
-- Exact cosine search is used initially (800 source rows; D-ARCH-05).

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE public.historical_embeddings (
    grievance_id text NOT NULL REFERENCES nivaran_source.historical_grievances(grievance_id),
    model text NOT NULL CHECK (btrim(model) <> ''),
    dimensions integer NOT NULL CHECK (dimensions > 0),
    embedding_version text NOT NULL CHECK (btrim(embedding_version) <> ''),
    content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
    embedding vector(768) NOT NULL,
    indexed_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (grievance_id, model),
    CHECK (vector_dims(embedding) = dimensions)
);

CREATE INDEX historical_embeddings_model_dims_idx
    ON public.historical_embeddings (model, dimensions);

-- Deny-by-default for direct client/PostgREST access. Server uses dedicated DB credentials.
REVOKE ALL ON TABLE public.historical_embeddings FROM PUBLIC;
ALTER TABLE public.historical_embeddings ENABLE ROW LEVEL SECURITY;

COMMIT;
