ALTER TABLE users
  ADD COLUMN role text NOT NULL DEFAULT 'PATIENT'
    CHECK (role IN ('ADMIN', 'RADIOGRAPHER', 'DOCTOR', 'PATIENT')),
  ADD COLUMN password_hash text,
  ADD COLUMN requested_patient_id text,
  ADD COLUMN activation_code_hash text,
  ADD COLUMN patient_id text,
  ADD COLUMN patient_issuer text NOT NULL DEFAULT '',
  ADD COLUMN activated_by uuid REFERENCES users (id),
  ADD COLUMN activated_at timestamptz,
  ALTER COLUMN active SET DEFAULT false;

UPDATE users SET active = false WHERE password_hash IS NULL;
CREATE UNIQUE INDEX users_linked_patient ON users (patient_id, patient_issuer) WHERE patient_id IS NOT NULL;
CREATE UNIQUE INDEX users_normalized_username ON users (lower(username));

CREATE TABLE auth_sessions (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_sessions_expiry ON auth_sessions (expires_at);

CREATE TABLE auth_limits (
  key text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_limits_expiry ON auth_limits (expires_at);
