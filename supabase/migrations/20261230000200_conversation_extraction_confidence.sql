BEGIN;

-- Additive forward migration (REQUIRES M2/LEAD APPROVAL before applying to remote/shared DB).
-- Stores server-only validated extraction confidence from Gemini structured output so
-- confirmed drafts carry real uncalibrated confidence into agent_runs.checkpoint without
-- changing the frozen public `draft` API contract.
-- Missing, invalid, fallback, or human-edited drafts store NULL and fail closed to HUMAN_REVIEW.

ALTER TABLE public.conversations
    ADD COLUMN IF NOT EXISTS extraction_confidence double precision
        CHECK (
            extraction_confidence IS NULL OR (extraction_confidence >= 0 AND extraction_confidence <= 1)
        );

COMMIT;
