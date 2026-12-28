-- BankJobz schema (Postgres / Neon). Safe to run repeatedly.
-- Billing model: $99 per job posting per month. Each employer-posted job has its own Stripe subscription.

CREATE TABLE IF NOT EXISTS employers (
  id                  BIGSERIAL PRIMARY KEY,
  company             TEXT NOT NULL,
  email               TEXT NOT NULL UNIQUE,
  institution_type    TEXT NOT NULL DEFAULT 'bank'
                        CHECK (institution_type IN ('bank','credit-union','fintech','other')),
  api_token           TEXT UNIQUE,      -- posting key, issued after the first paid posting
  stripe_customer_id  TEXT UNIQUE,
  login_token_hash    TEXT,             -- emailed sign-in link (sha256 of the token), single use
  login_token_expires TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
  id                     BIGSERIAL PRIMARY KEY,
  employer_id            BIGINT REFERENCES employers(id) ON DELETE CASCADE,  -- NULL for sourced listings
  title                  TEXT NOT NULL,
  company                TEXT NOT NULL,
  institution_type       TEXT NOT NULL DEFAULT 'bank',
  location               TEXT NOT NULL,
  work_mode              TEXT NOT NULL DEFAULT 'onsite' CHECK (work_mode IN ('onsite','hybrid','remote')),
  employment_type        TEXT NOT NULL DEFAULT 'full-time'
                           CHECK (employment_type IN ('full-time','part-time','contract','internship')),
  category               TEXT NOT NULL,  -- allowed values: see jobs_category_check below
  salary_min             INTEGER,
  salary_max             INTEGER,
  summary                TEXT NOT NULL,
  description            TEXT,
  apply_url              TEXT,          -- external apply link (sourced jobs) or employer's own ATS
  source_name            TEXT,          -- where a sourced listing was found
  source_url             TEXT UNIQUE,   -- dedupe key for sourced listings
  is_featured            BOOLEAN NOT NULL DEFAULT false,
  status                 TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('pending','open','closed')),
  -- billing for employer-posted jobs
  stripe_subscription_id TEXT UNIQUE,
  paid_through           TIMESTAMPTZ,
  cancel_at_period_end   BOOLEAN NOT NULL DEFAULT false,
  last_checked_at        TIMESTAMPTZ,   -- dead-link checker for sourced listings
  posted_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at             TIMESTAMPTZ NOT NULL DEFAULT now() + interval '60 days'
);

CREATE INDEX IF NOT EXISTS jobs_open_idx ON jobs (status, posted_at DESC);
CREATE INDEX IF NOT EXISTS jobs_category_idx ON jobs (category);
CREATE INDEX IF NOT EXISTS jobs_employer_idx ON jobs (employer_id);

CREATE TABLE IF NOT EXISTS applications (
  id           BIGSERIAL PRIMARY KEY,
  job_id       BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  email        TEXT NOT NULL,
  phone        TEXT,
  linkedin_url TEXT,
  resume_url   TEXT,
  resume_key   TEXT,                    -- uploaded file in Netlify Blobs
  resume_name  TEXT,
  resume_type  TEXT,
  resume_size  INTEGER,
  cover_note   TEXT,
  status       TEXT NOT NULL DEFAULT 'new'
                 CHECK (status IN ('new','reviewing','interview','offer','hired','rejected')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (job_id, email)
);

CREATE INDEX IF NOT EXISTS applications_job_idx ON applications (job_id);

CREATE TABLE IF NOT EXISTS alert_subscriptions (
  id           BIGSERIAL PRIMARY KEY,
  email        TEXT NOT NULL UNIQUE,
  categories   TEXT[] NOT NULL DEFAULT '{}',   -- empty means every specialty
  token        TEXT NOT NULL UNIQUE,           -- confirm / unsubscribe links
  confirmed    BOOLEAN NOT NULL DEFAULT false,
  last_sent_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Upgrades for databases created by earlier versions of this file
ALTER TABLE employers    ADD COLUMN IF NOT EXISTS login_token_hash TEXT;
ALTER TABLE employers    ADD COLUMN IF NOT EXISTS login_token_expires TIMESTAMPTZ;
ALTER TABLE jobs         ADD COLUMN IF NOT EXISTS employment_type TEXT NOT NULL DEFAULT 'full-time';
ALTER TABLE jobs         ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ;
ALTER TABLE jobs         ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE applications ADD COLUMN IF NOT EXISTS resume_key TEXT;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS resume_name TEXT;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS resume_type TEXT;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS resume_size INTEGER;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'new';

-- Departments (Nov 2026): the board covers every bank and credit union job, not only tech.
-- Maps the original tech-only categories onto the new departments. Safe to re-run.
ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_category_check;
UPDATE jobs SET category = CASE category WHEN 'data-engineering' THEN 'data-analytics' WHEN 'analytics' THEN 'data-analytics' WHEN 'architecture' THEN 'data-analytics' WHEN 'software' THEN 'technology' WHEN 'security' THEN 'technology' WHEN 'risk-tech' THEN 'risk-compliance' ELSE category END WHERE category IN ('data-engineering','analytics','architecture','software','security','risk-tech');
ALTER TABLE jobs ADD CONSTRAINT jobs_category_check CHECK (category IN ('branch-retail','lending-credit','commercial-banking','operations','risk-compliance','finance-accounting','wealth-trust','technology','data-analytics','leadership-admin'));
UPDATE alert_subscriptions
   SET categories = ARRAY(SELECT DISTINCT CASE c WHEN 'data-engineering' THEN 'data-analytics' WHEN 'analytics' THEN 'data-analytics' WHEN 'architecture' THEN 'data-analytics' WHEN 'software' THEN 'technology' WHEN 'security' THEN 'technology' WHEN 'risk-tech' THEN 'risk-compliance' ELSE c END FROM unnest(categories) AS c)
 WHERE categories && ARRAY['data-engineering','analytics','architecture','software','security','risk-tech']::text[];

-- Candidate profiles (Nov 2026): one profile, résumé on file, quick apply, ranked matches.
CREATE TABLE IF NOT EXISTS candidates (
  id                  BIGSERIAL PRIMARY KEY,
  name                TEXT NOT NULL DEFAULT '',
  email               TEXT NOT NULL UNIQUE,
  phone               TEXT,
  linkedin_url        TEXT,
  location            TEXT,
  work_mode_pref      TEXT NOT NULL DEFAULT 'any' CHECK (work_mode_pref IN ('any','onsite','hybrid','remote')),
  categories          TEXT[] NOT NULL DEFAULT '{}',   -- departments they'd work in
  summary             TEXT,                           -- experience in their own words
  api_token           TEXT UNIQUE,                    -- ck_… bearer token
  login_token_hash    TEXT,                           -- emailed sign-in link (sha256), single use
  login_token_expires TIMESTAMPTZ,
  resume_key          TEXT,                           -- file in Netlify Blobs
  resume_name         TEXT,
  resume_type         TEXT,
  resume_size         INTEGER,
  resume_text         TEXT,                           -- extracted at upload, used for matching
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE applications ADD COLUMN IF NOT EXISTS candidate_id BIGINT REFERENCES candidates(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS applications_candidate_idx ON applications (candidate_id);

-- Banking-native filters (Nov 2026): core banking systems and licenses/certifications,
-- on jobs (what the role involves) and candidates (what they've run and what they hold).
ALTER TABLE jobs       ADD COLUMN IF NOT EXISTS core_systems TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE jobs       ADD COLUMN IF NOT EXISTS licenses     TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS core_systems TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS licenses     TEXT[] NOT NULL DEFAULT '{}';

-- Talent pool (Nov 2026): candidates can opt in to an anonymous, browsable pool.
-- blocked_employers is a comma-separated list of institution names the candidate hides from.
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS pool_visible     BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS blocked_employers TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS invites (
  id           BIGSERIAL PRIMARY KEY,
  employer_id  BIGINT NOT NULL REFERENCES employers(id) ON DELETE CASCADE,
  candidate_id BIGINT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id       BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  note         TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (employer_id, candidate_id, job_id)
);
CREATE INDEX IF NOT EXISTS invites_candidate_idx ON invites (candidate_id);

-- Institution directory (Nov 2026): every active US bank (FDIC) and credit union (NCUA),
-- synced from their public data by the admin console. Powers /banks/* pages.
CREATE TABLE IF NOT EXISTS institutions (
  id               BIGSERIAL PRIMARY KEY,
  slug             TEXT NOT NULL UNIQUE,            -- first-metro-bank-moulton-al
  name             TEXT NOT NULL,
  normalized_name  TEXT NOT NULL,                   -- for matching jobs.company
  institution_type TEXT NOT NULL CHECK (institution_type IN ('bank','credit-union')),
  regulator_id     TEXT NOT NULL,                   -- FDIC cert number or NCUA charter number
  city             TEXT,
  state            TEXT,                            -- 2-letter
  asset_thousands  BIGINT,                          -- total assets in thousands of dollars
  branches         INTEGER,
  employees        INTEGER,                         -- NCUA rows may carry members here instead; see members
  members          INTEGER,                         -- credit unions: member count
  website          TEXT,
  active           BOOLEAN NOT NULL DEFAULT true,
  data_as_of       TEXT,                            -- reporting period from the source
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (institution_type, regulator_id)
);
CREATE INDEX IF NOT EXISTS institutions_state_idx ON institutions (state, asset_thousands DESC);
CREATE INDEX IF NOT EXISTS institutions_norm_idx ON institutions (normalized_name);

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS institution_id BIGINT REFERENCES institutions(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS jobs_institution_idx ON jobs (institution_id);

-- Employer accounts (Nov 2026): hiring managers create an account (and confirm their email)
-- before posting, with their own name and title on it. Accounts that already paid count as confirmed.
ALTER TABLE employers ADD COLUMN IF NOT EXISTS contact_name  TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS contact_title TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS phone         TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS verified_at   TIMESTAMPTZ;
UPDATE employers SET verified_at = created_at WHERE verified_at IS NULL AND api_token IS NOT NULL;

-- Employer sign-in (Nov 2026): password + second factor (email code or authenticator app),
-- revocable sessions, trusted devices, recovery codes and lockout. Replaces emailed sign-in links.
ALTER TABLE employers ADD COLUMN IF NOT EXISTS password_hash         TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS password_changed_at   TIMESTAMPTZ;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS mfa_method            TEXT NOT NULL DEFAULT 'email';
ALTER TABLE employers ADD COLUMN IF NOT EXISTS totp_secret           TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS totp_pending_secret   TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS totp_last_step        BIGINT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS recovery_codes        TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE employers ADD COLUMN IF NOT EXISTS failed_logins         INTEGER NOT NULL DEFAULT 0;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS locked_until          TIMESTAMPTZ;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS notify_each_applicant BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE employers DROP CONSTRAINT IF EXISTS employers_mfa_method_check;
ALTER TABLE employers ADD CONSTRAINT employers_mfa_method_check CHECK (mfa_method IN ('email', 'totp'));

CREATE TABLE IF NOT EXISTS employer_sessions (
  id           BIGSERIAL PRIMARY KEY,
  employer_id  BIGINT NOT NULL REFERENCES employers(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  user_agent   TEXT,
  ip           TEXT,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS employer_sessions_employer_idx ON employer_sessions (employer_id);

CREATE TABLE IF NOT EXISTS employer_devices (
  id          BIGSERIAL PRIMARY KEY,
  employer_id BIGINT NOT NULL REFERENCES employers(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS employer_devices_employer_idx ON employer_devices (employer_id);

CREATE TABLE IF NOT EXISTS auth_challenges (
  id           BIGSERIAL PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  employer_id  BIGINT REFERENCES employers(id) ON DELETE CASCADE,
  purpose      TEXT NOT NULL,          -- verify | login | reset
  method       TEXT NOT NULL,          -- email | totp
  code_hash    TEXT,
  attempts     INTEGER NOT NULL DEFAULT 0,
  sends        INTEGER NOT NULL DEFAULT 0,
  last_sent_at TIMESTAMPTZ,
  expires_at   TIMESTAMPTZ NOT NULL,
  consumed_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Challenges remember which sign-in throttle they count against, and (for sign-ups) the
-- details to apply only once the emailed code proves the inbox. Decoy challenges, used when an
-- email has no account, have no employer_id but behave identically.
ALTER TABLE auth_challenges ADD COLUMN IF NOT EXISTS throttle_key TEXT;
ALTER TABLE auth_challenges ADD COLUMN IF NOT EXISTS pending      JSONB;

-- Failed passwords and codes, counted per email (hashed) whether or not an account exists,
-- so lockouts can't be used to discover accounts. Updated atomically.
CREATE TABLE IF NOT EXISTS auth_throttle (
  key          TEXT PRIMARY KEY,
  failures     INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Hiring dashboard (Nov 2026): job page views, private applicant notes and ratings.
ALTER TABLE jobs         ADD COLUMN IF NOT EXISTS views  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS notes  TEXT;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS rating SMALLINT;
ALTER TABLE applications DROP CONSTRAINT IF EXISTS applications_rating_check;
ALTER TABLE applications ADD CONSTRAINT applications_rating_check CHECK (rating IS NULL OR rating BETWEEN 1 AND 5);

-- AI writing assistant (Nov 2026): per-user daily usage log, for rate limiting.
CREATE TABLE IF NOT EXISTS ai_usage (
  id         BIGSERIAL PRIMARY KEY,
  who        TEXT NOT NULL,     -- employer:<id>, candidate:<id>, or ip:<address>
  kind       TEXT NOT NULL,     -- posting | apply-assist
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_usage_who_idx ON ai_usage (who, created_at);

-- Saved jobs (Nov 2026): candidates bookmark listings to come back to from their profile.
CREATE TABLE IF NOT EXISTS saved_jobs (
  id           BIGSERIAL PRIMARY KEY,
  candidate_id BIGINT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id       BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (candidate_id, job_id)
);
CREATE INDEX IF NOT EXISTS saved_jobs_candidate_idx ON saved_jobs (candidate_id);

-- Emailed codes also carry a one-click link (stored hashed) that works even while code limits are hit.
ALTER TABLE auth_challenges ADD COLUMN IF NOT EXISTS link_hash TEXT;
CREATE INDEX IF NOT EXISTS auth_challenges_link_idx ON auth_challenges (link_hash) WHERE link_hash IS NOT NULL;
-- One salt per account for unconfirmed sign-up passwords, so sign-in always does the same work.
ALTER TABLE employers ADD COLUMN IF NOT EXISTS pending_salt TEXT;

-- Plan billing: one Stripe subscription per institution. Its quantity is the number of active
-- postings; one graduated price makes 1–5 cost $99, 6–10 $159.99, and each posting over 10 a set
-- amount more. plan_paid_quantity is the most postings already paid for in the current period, so
-- closing and reopening within a month never charges twice; closing only lowers the next bill.
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_subscription_id TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_item_id         TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_status          TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_quantity        INTEGER;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_paid_quantity   INTEGER;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_period_start    TIMESTAMPTZ;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_paid_through    TIMESTAMPTZ;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_cancel_at_period_end BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS billing_lock_at      TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS employers_plan_sub_idx ON employers (plan_subscription_id) WHERE plan_subscription_id IS NOT NULL;
-- Who took a posting down: employer | plan | expired | admin. Only admin take-downs can't be reopened.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS closed_by TEXT;

-- Early careers: roles suited to new college graduates. Employers tick a box; sourced listings are
-- tagged from their title (the same rule as isEntryLevel in netlify/lib/shared.mjs). Internships
-- (employment_type = 'internship') are always early-career.
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS entry_level BOOLEAN NOT NULL DEFAULT false;
UPDATE jobs SET entry_level = true
WHERE employer_id IS NULL AND entry_level = false
  AND (employment_type = 'internship'
       OR (title ~* '(\mintern(ship)?s?\M|trainee|apprentice|entry[- ]level|new grad|graduate|junior|\mjr\M|rotational|teller|universal banker|member service|customer service|personal banker|deposit servicer|loan servicing|hire ahead|staff accountant|\massociate\M|\m(analyst|specialist|representative|banker|clerk|processor|technician) i\M)'
           AND title !~* '(senior|\msr\M|lead|manager|director|vice president|\mvp\M|\mavp\M|head of|principal|chief|controller|officer|\mii\M|\miii\M)'));

-- Contact form messages: kept so nothing is lost if an email fails, and listed in the admin console.
-- net_tag / mail_tag are hashes of the sender's network and address, used only for rate limiting.
CREATE TABLE IF NOT EXISTS contact_messages (
  id           BIGSERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  email        TEXT NOT NULL,
  organization TEXT,
  topic        TEXT NOT NULL,
  message      TEXT NOT NULL,
  net_tag      TEXT NOT NULL,
  mail_tag     TEXT NOT NULL,
  emailed      BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contact_messages_net_idx ON contact_messages (net_tag, created_at);
CREATE INDEX IF NOT EXISTS contact_messages_mail_idx ON contact_messages (mail_tag, created_at);
CREATE INDEX IF NOT EXISTS contact_messages_created_idx ON contact_messages (created_at DESC);

-- Yearly plans, pay-by-invoice and free trials (Nov 2026). plan_interval is the plan's billing period
-- (month or year), plan_collection is how Stripe collects (card or emailed invoice), plan_price_id is the
-- Stripe price the plan is on, and plan_trial_end is set while a free trial runs.
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_price_id          TEXT;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_interval          TEXT NOT NULL DEFAULT 'month';
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_collection        TEXT NOT NULL DEFAULT 'charge_automatically';
ALTER TABLE employers ADD COLUMN IF NOT EXISTS plan_trial_end         TIMESTAMPTZ;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS trial_used_at          TIMESTAMPTZ;
ALTER TABLE employers ADD COLUMN IF NOT EXISTS trial_reminded_at      TIMESTAMPTZ;

-- Claim your listings (Nov 2026): a bank or credit union takes over the listings we gathered from its
-- careers site. A work email on the institution's own web domain is approved at once, and anything else
-- waits for the site owner. One approved claim per institution.
ALTER TABLE employers ADD COLUMN IF NOT EXISTS institution_id BIGINT REFERENCES institutions(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS institution_claims (
  id             BIGSERIAL PRIMARY KEY,
  institution_id BIGINT NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  employer_id    BIGINT NOT NULL REFERENCES employers(id) ON DELETE CASCADE,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  method         TEXT NOT NULL CHECK (method IN ('domain', 'review')),
  job_ids        BIGINT[] NOT NULL DEFAULT '{}',
  note           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS institution_claims_approved_idx ON institution_claims (institution_id) WHERE status = 'approved';
CREATE UNIQUE INDEX IF NOT EXISTS institution_claims_open_idx ON institution_claims (institution_id, employer_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS institution_claims_status_idx ON institution_claims (status, created_at);

-- NMLS verification (Nov 2026): a candidate's NMLS ID, checked by hand against the public NMLS
-- Consumer Access record (automated lookups aren't allowed by its terms).
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS nmls_id         TEXT;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS nmls_status     TEXT NOT NULL DEFAULT 'none';
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS nmls_checked_at TIMESTAMPTZ;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS nmls_note       TEXT;
ALTER TABLE candidates DROP CONSTRAINT IF EXISTS candidates_nmls_status_check;
ALTER TABLE candidates ADD CONSTRAINT candidates_nmls_status_check CHECK (nmls_status IN ('none', 'pending', 'verified', 'rejected'));
CREATE INDEX IF NOT EXISTS candidates_nmls_pending_idx ON candidates (nmls_status) WHERE nmls_status = 'pending';

-- Site statistics (Nov 2026): first-party page views, no cookies. visitor is a hash of the network
-- address and browser with a salt that changes daily and is deleted after two days, so it counts unique
-- visitors per day without storing the address or following anyone across days. Location is the
-- approximate city and state from Netlify's geolocation. Rows are deleted after 13 months.
CREATE TABLE IF NOT EXISTS page_hits (
  id           BIGSERIAL PRIMARY KEY,
  at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  day          DATE NOT NULL DEFAULT (now() AT TIME ZONE 'America/Chicago')::date,
  path         TEXT NOT NULL,
  job_id       BIGINT,
  landing      BOOLEAN NOT NULL DEFAULT false,
  ref_host     TEXT,
  utm_source   TEXT,
  utm_medium   TEXT,
  utm_campaign TEXT,
  country      TEXT,
  region       TEXT,
  city         TEXT,
  device       TEXT,
  browser      TEXT,
  visitor      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS page_hits_day_idx ON page_hits (day);
CREATE INDEX IF NOT EXISTS page_hits_visitor_idx ON page_hits (day, visitor);
CREATE TABLE IF NOT EXISTS traffic_salts (
  day  DATE PRIMARY KEY,
  salt TEXT NOT NULL
);
-- Where an account came from: the referring site or campaign of the visit it signed up in, and the
-- approximate city and state.
ALTER TABLE employers  ADD COLUMN IF NOT EXISTS signup_source JSONB;
ALTER TABLE candidates ADD COLUMN IF NOT EXISTS signup_source JSONB;

-- Rate limits (security review, Nov 2026): fixed-window counters keyed by hashes of an email,
-- a network or an account id, never the address itself. Pruned daily.
CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  hits         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS rate_limits_window_idx ON rate_limits (window_start);

-- Job alerts: a confirmed subscriber's new choices wait here until they click the emailed link,
-- so nobody can change someone else's alerts just by knowing their email.
ALTER TABLE alert_subscriptions ADD COLUMN IF NOT EXISTS pending_categories TEXT[];

-- Employers can remove postings from their dashboard (Dec 2026). A draft that never went live is deleted
-- outright. A closed posting is only hidden (removed_at), so its applicants stay in the Applicants tab.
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

-- Daily job importer (2026-12): listings read from banks' own job boards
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

-- Onboarding (2026-12): offer letters, Checkr background checks, checklist, welcome email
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

