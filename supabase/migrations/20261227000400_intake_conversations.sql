BEGIN;

-- Conversational intake state kept strictly separate from operational grievances.
-- No grievance row is written until explicit citizen confirmation delegates to T06.

CREATE TABLE public.conversations (
    conversation_id uuid PRIMARY KEY,
    citizen_id uuid NOT NULL REFERENCES public.profiles(user_id),
    language text NOT NULL CHECK (language IN ('en', 'hi', 'mr')),
    draft jsonb NOT NULL,
    draft_version integer NOT NULL DEFAULT 1 CHECK (draft_version > 0),
    status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CONFIRMED')),
    grievance_id uuid REFERENCES public.grievances(grievance_id),
    run_id uuid,
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    CHECK (status <> 'CONFIRMED' OR (grievance_id IS NOT NULL AND run_id IS NOT NULL))
);

CREATE TABLE public.messages (
    message_id uuid PRIMARY KEY,
    conversation_id uuid NOT NULL REFERENCES public.conversations(conversation_id),
    role text NOT NULL CHECK (role IN ('citizen', 'assistant')),
    source text NOT NULL CHECK (source IN ('text', 'transcript', 'assistant')),
    content text NOT NULL CHECK (btrim(content) <> ''),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE INDEX ON public.conversations (citizen_id, created_at DESC);
CREATE INDEX ON public.messages (conversation_id, created_at ASC);

REVOKE ALL ON TABLE public.conversations FROM PUBLIC;
REVOKE ALL ON TABLE public.messages FROM PUBLIC;

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

COMMIT;
