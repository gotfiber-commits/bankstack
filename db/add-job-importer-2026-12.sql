-- BankJobz: daily job importer, 2026-12. Paste into the Neon SQL Editor and Run. Safe to re-run.
-- Imported listings come straight from banks' and credit unions' own job boards and stay current by themselves.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS import_source TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS source_text   TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS summary_by_ai BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS summary_at    TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS jobs_import_source_idx ON jobs (import_source) WHERE import_source IS NOT NULL;
CREATE TABLE IF NOT EXISTS job_import_sources (
  key         TEXT PRIMARY KEY,
  company     TEXT NOT NULL,
  last_run_at TIMESTAMPTZ,
  last_ok_at  TIMESTAMPTZ,
  last_error  TEXT,
  found       INTEGER,
  listed      INTEGER,
  added       INTEGER,
  closed      INTEGER
);
-- Check: should list 4 columns and the new table
SELECT column_name FROM information_schema.columns WHERE table_name = 'jobs' AND column_name IN ('import_source','source_text','summary_by_ai','summary_at')
UNION ALL SELECT 'table job_import_sources' FROM information_schema.tables WHERE table_name = 'job_import_sources';
