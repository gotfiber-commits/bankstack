-- BankJobz: onboarding for hiring managers (offer letters, Checkr background checks, checklist,
-- welcome email, new-hire export), 2026-12. Paste into the Neon SQL Editor and Run. Safe to re-run.
ALTER TABLE employers ADD COLUMN IF NOT EXISTS checkr_account_id   TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS checkr_token        TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS checkr_credentialed BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS checkr_connected_at TIMESTAMPTZ;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS checkr_state        TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS checkr_state_at     TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS employers_checkr_account_idx ON employers (checkr_account_id) WHERE checkr_account_id IS NOT NULL;

-- One row per hire (an applicant at the Offer or Hired stage)
CREATE TABLE IF NOT EXISTS onboarding (
  application_id   BIGINT PRIMARY KEY REFERENCES applications(id) ON DELETE CASCADE,
  start_date       DATE,
  start_time       TEXT,
  report_location  TEXT,
  report_to        TEXT,
  what_to_bring    TEXT,
  department       TEXT,
  pay_rate         NUMERIC(12,2),
  pay_basis        TEXT CHECK (pay_basis IN ('year','hour')),
  checklist        JSONB NOT NULL DEFAULT '{}',
  welcome_sent_at  TIMESTAMPTZ,
  reminder_sent_at TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS offers (
  id               BIGSERIAL PRIMARY KEY,
  application_id   BIGINT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  token            TEXT NOT NULL UNIQUE,
  body             TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','accepted','declined','withdrawn','expired')),
  expires_at       TIMESTAMPTZ NOT NULL,
  sent_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  viewed_at        TIMESTAMPTZ,
  responded_at     TIMESTAMPTZ,
  signature_name   TEXT,
  signature_ip     TEXT,
  decline_reason   TEXT
);
CREATE INDEX IF NOT EXISTS offers_application_idx ON offers (application_id);

CREATE TABLE IF NOT EXISTS background_checks (
  id                    BIGSERIAL PRIMARY KEY,
  application_id        BIGINT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  employer_id           BIGINT NOT NULL REFERENCES employers(id) ON DELETE CASCADE,
  checkr_candidate_id   TEXT NOT NULL,
  checkr_invitation_id  TEXT UNIQUE,
  checkr_report_id      TEXT UNIQUE,
  package               TEXT NOT NULL,
  package_name          TEXT,
  status                TEXT NOT NULL DEFAULT 'invited',
  result                TEXT,
  invitation_url        TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at          TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS background_checks_application_idx ON background_checks (application_id);
CREATE INDEX IF NOT EXISTS background_checks_candidate_idx ON background_checks (checkr_candidate_id);

-- Checkr can send the same event more than once
CREATE TABLE IF NOT EXISTS checkr_events (
  id          TEXT PRIMARY KEY,
  type        TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Check: should list 4 tables and 6 employer columns
SELECT table_name AS added FROM information_schema.tables WHERE table_name IN ('onboarding','offers','background_checks','checkr_events')
UNION ALL SELECT 'employers.' || column_name FROM information_schema.columns WHERE table_name = 'employers' AND column_name LIKE 'checkr%';
