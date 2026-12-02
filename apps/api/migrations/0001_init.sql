PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS agencies (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  service_type TEXT NOT NULL DEFAULT 'Law Enforcement',
  state TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS centers (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  state TEXT NOT NULL,
  staff_exit_code_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  role TEXT NOT NULL CHECK (role IN ('agency', 'proctor', 'clinician', 'admin')),
  clinician_type TEXT CHECK (clinician_type IS NULL OR clinician_type IN ('psychiatrist', 'psychologist')),
  name TEXT NOT NULL,
  agency_id TEXT REFERENCES agencies(id) ON DELETE RESTRICT,
  center_id TEXT REFERENCES centers(id) ON DELETE RESTRICT,
  license_number TEXT,
  licensing_body TEXT,
  licence_verified_at TEXT,
  licence_verified_by TEXT,
  account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('invited', 'pending_licence', 'active', 'suspended')),
  mfa_secret_enc TEXT,
  mfa_enabled INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_agency ON users(agency_id);
CREATE INDEX IF NOT EXISTS idx_users_center ON users(center_id);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(account_status);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mfa_verified INTEGER NOT NULL DEFAULT 0,
  ip_hash TEXT NOT NULL,
  user_agent TEXT NOT NULL,
  last_active_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS invite_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invite_tokens_user ON invite_tokens(user_id);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reset_tokens_user ON password_reset_tokens(user_id);

CREATE TABLE IF NOT EXISTS mfa_recovery_codes (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mfa_recovery_user ON mfa_recovery_codes(user_id);

CREATE TABLE IF NOT EXISTS officers (
  id TEXT PRIMARY KEY NOT NULL,
  agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE RESTRICT,
  full_name TEXT NOT NULL,
  service_number TEXT NOT NULL,
  rank TEXT NOT NULL,
  assignment_track TEXT NOT NULL DEFAULT 'field' CHECK (assignment_track IN ('field', 'desk')),
  firearm_authorized INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_officers_agency_service ON officers(agency_id, service_number);
CREATE INDEX IF NOT EXISTS idx_officers_agency_name ON officers(agency_id, full_name);

CREATE TABLE IF NOT EXISTS workstations (
  id TEXT PRIMARY KEY NOT NULL,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  label TEXT NOT NULL,
  registration_token_hash TEXT UNIQUE,
  registered_by_user_id TEXT REFERENCES users(id),
  registered_at TEXT,
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_workstations_center_label ON workstations(center_id, label);
CREATE INDEX IF NOT EXISTS idx_workstations_center ON workstations(center_id);

CREATE TABLE IF NOT EXISTS consent_versions (
  version TEXT PRIMARY KEY NOT NULL,
  body_text TEXT NOT NULL,
  effective_from TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assessments (
  id TEXT PRIMARY KEY NOT NULL,
  officer_id TEXT NOT NULL REFERENCES officers(id) ON DELETE RESTRICT,
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  workstation_id TEXT REFERENCES workstations(id),
  assigned_clinician_id TEXT REFERENCES users(id),
  assessment_type TEXT NOT NULL DEFAULT 'initial' CHECK (assessment_type IN ('initial', 'renewal', 'post_incident')),
  language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'pcm', 'yo', 'ha', 'ig')),
  scheduled_for TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'checked_in', 'in_progress', 'submitted', 'reviewed')),
  pin_hash TEXT,
  pin_expires_at TEXT,
  checked_in_at TEXT,
  consent_version TEXT REFERENCES consent_versions(version),
  consented_at TEXT,
  started_at TEXT,
  submitted_at TEXT,
  photo_key TEXT,
  session_video_key TEXT,
  session_video_mime TEXT,
  session_video_duration_sec INTEGER,
  session_timeline_json TEXT,
  unlock_hash TEXT,
  alert_code TEXT,
  alert_text TEXT,
  alert_created_at TEXT,
  alert_resolved_by TEXT REFERENCES users(id),
  alert_resolved_notes TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_assessments_officer_status ON assessments(officer_id, status);
CREATE INDEX IF NOT EXISTS idx_assessments_center_sched ON assessments(center_id, status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_assessments_status_sub ON assessments(status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_assessments_clinician ON assessments(assigned_clinician_id, status);
CREATE INDEX IF NOT EXISTS idx_assessments_workstation ON assessments(workstation_id);

CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY NOT NULL,
  slot_code TEXT NOT NULL UNIQUE,
  domain TEXT NOT NULL,
  question_type TEXT NOT NULL DEFAULT 'choice' CHECK (question_type IN ('choice', 'text')),
  direction TEXT NOT NULL CHECK (direction IN ('positive', 'negative')),
  is_critical INTEGER NOT NULL DEFAULT 0,
  critical_answer TEXT CHECK (critical_answer IS NULL OR critical_answer IN ('Yes', 'Sometimes', 'No')),
  pair_group TEXT,
  translations_json TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS answers (
  id TEXT PRIMARY KEY NOT NULL,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id),
  answer TEXT NOT NULL,
  offset_sec INTEGER,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_answers_assessment_question ON answers(assessment_id, question_id);

CREATE TABLE IF NOT EXISTS voice_prompts (
  id INTEGER PRIMARY KEY NOT NULL,
  translations_json TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS voice_recordings (
  id TEXT PRIMARY KEY NOT NULL,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  prompt_id INTEGER NOT NULL REFERENCES voice_prompts(id),
  r2_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  duration_sec INTEGER,
  offset_sec INTEGER,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_voice_assessment_prompt ON voice_recordings(assessment_id, prompt_id);

CREATE TABLE IF NOT EXISTS determinations (
  id TEXT PRIMARY KEY NOT NULL,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE RESTRICT,
  clinician_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  result TEXT NOT NULL CHECK (result IN ('fit', 'fit_monitoring', 'needs_review', 'unfit')),
  referral_pathway TEXT,
  notes TEXT NOT NULL,
  functional_limitations TEXT,
  override_justification TEXT,
  attested_at TEXT,
  is_final INTEGER NOT NULL DEFAULT 1,
  signed_at TEXT NOT NULL,
  certificate_number TEXT UNIQUE,
  certificate_r2_key TEXT,
  valid_until TEXT,
  signature_b64 TEXT,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES users(id),
  revoked_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_det_assessment ON determinations(assessment_id, signed_at);
CREATE INDEX IF NOT EXISTS idx_det_cert ON determinations(certificate_number);
CREATE INDEX IF NOT EXISTS idx_det_valid ON determinations(valid_until);

CREATE TABLE IF NOT EXISTS audit_logs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  actor_user_id TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  ip_hash TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_resource ON audit_logs(resource_type, resource_id);

CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only: UPDATE forbidden');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs is append-only: DELETE forbidden');
END;

CREATE TABLE IF NOT EXISTS system_errors (
  id TEXT PRIMARY KEY NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('api', 'web')),
  level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
  message TEXT NOT NULL,
  stack_scrubbed TEXT,
  route TEXT,
  request_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_errors_created ON system_errors(created_at);

CREATE TABLE IF NOT EXISTS system_events (
  id TEXT PRIMARY KEY NOT NULL,
  event_name TEXT NOT NULL,
  duration_ms INTEGER,
  status_code INTEGER,
  tags_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_events_created ON system_events(created_at);
