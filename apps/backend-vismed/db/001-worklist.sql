CREATE TABLE worklist_orders (
  id uuid PRIMARY KEY,
  data jsonb NOT NULL,
  status text GENERATED ALWAYS AS (data ->> 'status') STORED NOT NULL
    CHECK (status IN ('PENDING', 'SCHEDULED', 'COMPLETED', 'CANCELLED')),
  study_instance_uid text GENERATED ALWAYS AS (data ->> 'studyInstanceUid') STORED,
  active_accession text GENERATED ALWAYS AS (
    CASE WHEN data ->> 'status' = 'SCHEDULED' THEN lower(data ->> 'accessionNumber')
         WHEN data #>> '{pending,action}' = 'schedule' THEN lower(data #>> '{pending,next,accessionNumber}') END
  ) STORED,
  UNIQUE (active_accession),
  CHECK (status <> 'SCHEDULED' OR (study_instance_uid IS NOT NULL AND active_accession IS NOT NULL))
);

CREATE UNIQUE INDEX worklist_orders_study_uid ON worklist_orders (study_instance_uid)
  WHERE study_instance_uid IS NOT NULL AND status = 'SCHEDULED';

CREATE TABLE procedure_mappings (
  procedure_code text PRIMARY KEY,
  data jsonb NOT NULL
);

CREATE TABLE audit_logs (
  order_id uuid NOT NULL REFERENCES worklist_orders (id),
  position integer NOT NULL CHECK (position >= 0),
  occurred_at timestamptz NOT NULL,
  changes jsonb NOT NULL,
  PRIMARY KEY (order_id, position)
);

CREATE TABLE worklist_observations (
  protocol text NOT NULL CHECK (protocol IN ('C-ECHO', 'C-FIND')),
  target text NOT NULL,
  data jsonb NOT NULL,
  PRIMARY KEY (protocol, target)
);

CREATE TABLE users (
  id uuid PRIMARY KEY,
  username text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE study_stable_events (
  study_id text NOT NULL,
  study_uid text NOT NULL,
  accession_number text,
  outcome text CHECK (outcome IN ('COMPLETED', 'IGNORED')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_id uuid,
  finished_at timestamptz,
  PRIMARY KEY (study_id, study_uid)
);

CREATE INDEX study_stable_events_ready ON study_stable_events (available_at) WHERE outcome IS NULL;
