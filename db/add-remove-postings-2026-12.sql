-- BankJobz: lets hiring managers remove postings from their dashboard (Dec 2026).
-- Paste into the Neon SQL Editor and click Run. Safe to run more than once.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;

-- Check: should return one row, removed_at
SELECT column_name FROM information_schema.columns WHERE table_name = 'jobs' AND column_name = 'removed_at';
