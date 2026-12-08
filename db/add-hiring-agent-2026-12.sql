-- BankJobz Hiring Agent (Dec 2026). Paste into the Neon SQL Editor and click Run. Safe to run more than once.
-- Includes the earlier December change (removing postings) in case it hasn't been run yet.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;

-- Hiring Agent (Dec 2026): reply tracking and the automated follow-ups, each sent at most once.
ALTER TABLE applications ADD COLUMN IF NOT EXISTS first_response_at   TIMESTAMPTZ;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS status_changed_at   TIMESTAMPTZ;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS hr_reminders        SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS candidate_nudged_at TIMESTAMPTZ;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS closed_notice_at    TIMESTAMPTZ;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS last_reply_at       TIMESTAMPTZ;
ALTER TABLE jobs         ADD COLUMN IF NOT EXISTS checkin_sent_at     TIMESTAMPTZ;
ALTER TABLE employers    ADD COLUMN IF NOT EXISTS agent_reminders     BOOLEAN NOT NULL DEFAULT true;
CREATE INDEX IF NOT EXISTS applications_waiting_idx ON applications (created_at) WHERE status = 'new' AND first_response_at IS NULL;
-- Applications that already moved past "new" count as answered, so nobody is reminded about them.
UPDATE applications SET first_response_at = created_at WHERE status <> 'new' AND first_response_at IS NULL;
-- Postings already live more than a week skip the one-week check-in.
UPDATE jobs SET checkin_sent_at = now() WHERE employer_id IS NOT NULL AND checkin_sent_at IS NULL AND posted_at < now() - interval '7 days';
-- Start the candidate follow-ups fresh: no closed-job notices for postings that closed before today,
-- and no reminders or nudges about applications already past the 10-day window.
UPDATE applications SET closed_notice_at = now() WHERE closed_notice_at IS NULL AND job_id IN (SELECT id FROM jobs WHERE status = 'closed');
UPDATE applications SET candidate_nudged_at = now(), hr_reminders = 2 WHERE status = 'new' AND first_response_at IS NULL AND candidate_nudged_at IS NULL AND created_at < now() - interval '10 days';

-- Check: should list 8 columns
SELECT table_name, column_name FROM information_schema.columns
WHERE (table_name = 'applications' AND column_name IN ('first_response_at','status_changed_at','hr_reminders','candidate_nudged_at','closed_notice_at','last_reply_at'))
   OR (table_name = 'jobs' AND column_name = 'checkin_sent_at') OR (table_name = 'employers' AND column_name = 'agent_reminders');
