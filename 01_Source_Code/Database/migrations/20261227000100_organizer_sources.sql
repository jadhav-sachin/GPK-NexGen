BEGIN;

CREATE SCHEMA nivaran_source;
REVOKE ALL ON SCHEMA nivaran_source FROM PUBLIC;

-- One validated pack per database. A prospective replacement uses a fresh database.
CREATE TABLE nivaran_source.dataset_imports (
    source_filename text PRIMARY KEY,
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    import_version text NOT NULL CHECK (import_version ~ '^[0-9a-f]{64}$'),
    schema_version integer NOT NULL CHECK (schema_version > 0),
    row_count integer NOT NULL CHECK (row_count > 0),
    status text NOT NULL CHECK (status = 'IMPORTED'),
    imported_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE nivaran_source.departments (
    department_id text PRIMARY KEY,
    department_name text NOT NULL,
    service_scope text NOT NULL,
    jurisdiction_type text NOT NULL,
    jurisdiction_mapping text NOT NULL,
    contact_email_demo text NOT NULL,
    contact_channel text NOT NULL,
    mock_webhook_id text NOT NULL,
    is_real_contact boolean NOT NULL,
    notes text NOT NULL
);

CREATE TABLE nivaran_source.categories (
    category_id text PRIMARY KEY,
    category text NOT NULL,
    subcategory text NOT NULL,
    responsible_department_id text NOT NULL REFERENCES nivaran_source.departments,
    responsible_department text NOT NULL,
    default_assignee text NOT NULL,
    sla_days integer NOT NULL CHECK (sla_days > 0),
    sensitive boolean NOT NULL,
    identity_hiding boolean NOT NULL,
    default_priority text NOT NULL,
    auto_resolution_allowed boolean NOT NULL,
    policy_note text NOT NULL,
    policy_version text NOT NULL CHECK (policy_version ~ '^[0-9a-f]{64}$')
);

CREATE TABLE nivaran_source.historical_grievances (
    grievance_id text PRIMARY KEY,
    complaint_text text NOT NULL,
    category_id text NOT NULL REFERENCES nivaran_source.categories,
    category text NOT NULL,
    subcategory text NOT NULL,
    department_id text NOT NULL REFERENCES nivaran_source.departments,
    broad_location_taluka text NOT NULL,
    broad_location_locality text NOT NULL,
    submission_date date NOT NULL,
    resolution_date date,
    status text NOT NULL,
    resolution_text text,
    citizen_feedback text,
    priority text NOT NULL,
    sla_days integer NOT NULL CHECK (sla_days > 0),
    sensitive boolean NOT NULL,
    identity_hiding boolean NOT NULL,
    resolution_actor text,
    ai_auto_closed boolean NOT NULL,
    data_origin text NOT NULL,
    CHECK (resolution_date >= submission_date)
);

CREATE INDEX ON nivaran_source.categories (responsible_department_id);
CREATE INDEX ON nivaran_source.historical_grievances (category_id);
CREATE INDEX ON nivaran_source.historical_grievances (department_id);

ALTER TABLE nivaran_source.dataset_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE nivaran_source.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE nivaran_source.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE nivaran_source.historical_grievances ENABLE ROW LEVEL SECURITY;

COMMIT;
