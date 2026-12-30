BEGIN;

-- Phase 02: Additive feedback outcome, 1-5 service-quality rating, and structured
-- dissatisfaction reason columns. Preserves all existing feedback records.

ALTER TABLE public.feedback
    ADD COLUMN IF NOT EXISTS outcome text
        CHECK (outcome IS NULL OR outcome IN ('COMPLETELY_RESOLVED', 'PARTIALLY_RESOLVED', 'NOT_RESOLVED')),
    ADD COLUMN IF NOT EXISTS rating smallint
        CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
    ADD COLUMN IF NOT EXISTS dissatisfaction_reason text
        CHECK (
            dissatisfaction_reason IS NULL OR dissatisfaction_reason IN (
                'PROBLEM_STILL_EXISTS',
                'WORK_INCOMPLETE',
                'RECURRED',
                'WRONG_LOCATION',
                'INCORRECT_INFO',
                'EVIDENCE_MISMATCH',
                'OTHER'
            )
        ),
    ADD COLUMN IF NOT EXISTS dissatisfaction_note text;

COMMIT;
