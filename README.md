# BankJobz

A job board for every kind of job at banks and credit unions: branch, lending, commercial, operations, risk and compliance, finance, wealth, technology, data and leadership. Employers subscribe to a monthly **hiring plan**: **$99 for up to 5 live postings, $159.99 for up to 10**, and a set amount (chosen in the admin console) for each posting over 10.

## What it does

**Job seekers**
- **Profiles & one-click apply**: a free candidate profile (passwordless email sign-in, same as employers), with departments, location, work preference and a résumé on file.
- **Ranked matches**: the résumé's text is extracted at upload (PDF/DOCX) and every open job is scored against it — banking-domain phrases by department, word overlap weighted by rarity, plus the candidate's own picks. Each match shows a 0–98 score, a tier and the reasons. No outside AI services; deterministic and explainable (`netlify/lib/match.mjs`).
- **Quick apply**: one click sends the saved profile and a copy of the résumé — on job pages and straight from the matches list. Replacing the résumé later never changes past applications.
- **My profile hub**: one section with tabs — Profile, Matches, Saved jobs, Applications. **☆ Save** on any job page or match bookmarks a role; the Applications tab lists everything they've applied to, whether the posting is still open, and any talent-pool invites.
- **Banking-native profile**: core systems they've run (SilverLake, Episys, Fiserv DNA…) and licenses they hold (NMLS, CRCM, CAMS…), auto-detected from the résumé when left blank. Core-system and license matches are the top-ranked reasons in matching.
- **NMLS verified**: candidates add their NMLS ID; the site owner checks it by hand on NMLS Consumer Access (its terms forbid automated lookups) against the candidate's name and marks it verified or not, and the candidate is emailed either way. Employers see the ID, its status and a link to the public record on every application and in the CSV export; talent-pool cards show only a "✓ NMLS verified" badge (the ID would identify them) and can be filtered to verified only. A new ID, or a name change on a verified one, goes back for review.
- **Talent pool (opt-in, anonymous)**: candidates can show an anonymous card — location, departments, systems, licenses, summary; never name, contact details or résumé — to employers with a live posting. A per-candidate block list hides them from named employers (their own bank, say). Employers invite them to a posting by email; identity is shared only if the candidate applies.
- Landing page, then **View current positions**: search, filter by specialty, institution type and on-site/hybrid/remote.
- Every job has a real, shareable URL (`/jobs/123`) with its own page title and link preview.
- Apply with name, email, phone, LinkedIn, a **résumé upload** (PDF or Word, up to 5 MB, checked to be a real document) and a note. They get a confirmation email.
- Sourced listings send them to the original posting.
- **Weekly job alerts** by specialty, with email confirmation and one-click unsubscribe.

**Employers**
- **Employer accounts with MFA**: hiring managers create a free account (name, title, institution, work email, password) and confirm their email with a 6-digit code. Every sign-in on a new device is **password + a second factor** — a 6-digit code by email, or from an authenticator app (Microsoft/Google Authenticator, 1Password) with 10 single-use recovery codes. "Trust this device for 30 days" skips the code on their own computer. Built-in protections: scrypt-hashed passwords, limits counted before every check (8 tries per network; email-wide ceilings of 40 passwords and 10 codes; 15-minute pause), with the owner emailed when a pause starts. Trusted devices and the one-click button in every code email keep working through a pause, so nobody can lock the owner out. Codes are limited to 5 tries and 10 minutes, hashed revocable sessions (30-day max, 14-day idle), security-notice emails on password/MFA changes, and forms that never reveal whether an email has an account. "Employer sign in" is always in the top nav.
- **Hiring dashboard** with tabs: **Overview** (live postings, applicants, last-7-days, job page views, monthly spend, a clickable hiring pipeline, recent applicants, and postings that need attention — unpaid, ending, or a week with no applicants); **Postings** (views, applicants, apply rate, edit, duplicate, cancel/keep renewing); **Applicants** (search, filter by posting and stage, sort by rating, 1–5 star ratings, private notes, résumé download, CSV export); **Talent pool**; **Account & security** (details, authenticator app setup by QR code, recovery codes, change password, every signed-in device with sign-out, forget trusted devices, applicant-email on/off).
- **Early careers**: two banners under the home page hero. *New grads* searches entry-level roles (`#new-grads`); *Internships* searches internships (`#internships`), shows the newest internship postings, and gives banks a *Post an internship* button that opens the post form set up as an internship. Employers tick "Good for new college graduates"; internships count automatically; sourced listings are tagged from their title (`isEntryLevel` in `netlify/lib/shared.mjs`, mirrored in `db/schema.sql` for listings already live). Entry-level job pages tell Google no experience is required.
- **Billing choices** on the first posting: **monthly or yearly** (ten months' price, two months free) and **card or invoice**. Card goes through Stripe Checkout; invoice starts the plan at once and Stripe emails an invoice (ACH, wire, card or check, due in `INVOICE_DAYS_DUE` days, 30 by default) to the billing email they give, with an optional PO number printed on it. An invoice still unpaid after its due date takes the postings down until it's paid. From the dashboard a plan can switch monthly → yearly (billed now, less credit for the unused month) and card ↔ invoice.
- **Claim your listings** (`/#claim-{institution slug}`): a bank whose openings we gathered claims them from its directory page or any of its listings. A work email on the institution's own web domain (from FDIC/NCUA data) is approved instantly; anything else (personal email, different domain, no website on file) is emailed to you to approve or reject in `/#admin`. Claimed listings become the bank's own Direct postings (their careers-site apply link is kept; clearing it collects applications in the dashboard instead) and go live on a **free trial** (`CLAIM_TRIAL_DAYS`, 30 by default) with no card. Stripe ends the trial on its own unless they add a card or switch to invoice billing; a reminder goes out a few days before. One trial and one approved claim per institution; claiming again later brings over listings gathered since. A claimed institution with nothing to move gets the trial on its first posting.
- **Pay-transparency check** on the post and edit forms: when the location is in a state with a pay-range posting law (CA, CO, DC, HI, IL, MA, MD, MN, NJ, NY, VT, WA; Cleveland; Delaware from Sept. 26, 2027), or the job is remote, and there's no full salary range, a note under the salary fields names the law and its employer-size threshold. With a range it confirms, and reminds where a state also wants benefits described. A heads-up, not a block; marked as general information, not legal advice. The list lives in `PAY_LAWS` in `public/app.js`.
- **Post a job**: the first posting starts the institution's hiring plan (or its free trial, after a claim); after that, postings go live instantly under the plan. A posting that moves the plan to a higher price asks first, then charges the prorated difference. Closing postings lowers the next bill (no mid-month refunds), and reopening or replacing within a paid month is free. Postings go live as Direct listings above sourced jobs. Optional banking specifics — the core system the role touches and licenses required — make the posting filterable and boost its match rank for the right candidates.
- **Talent pool** in the dashboard: browse opted-in candidates anonymously, filter by department, state, core system or license, and invite one to a posting with a note. Included with any live posting.
- Each posting is its own monthly subscription. **Cancel posting** stops renewal (it stays up through the paid month); **Keep renewing** undoes it.
- Email when a posting goes live and for **every new applicant** (reply goes straight to the candidate).
- **Dashboard**: postings with billing status, applicant counts, **edit posting**, applicants with **résumé download**, **stages** (New, Reviewing, Interview, Offer, Hired, Not a fit), filter by posting, and **Cards & invoices** (Stripe's billing portal).

**You (site owner)** — `/#admin`
- Monthly recurring revenue, paid postings live, unpaid starts, sourced listings, employers, applications this week, alert subscribers.
- Take down any listing (a paid one also has its billing cancelled), reopen sourced ones, **add sourced listings** by hand, run the link check on demand.
- **Contact messages**: the latest 50 from the Contact us form, each with a Reply link.
- **Claims to review** (approve / reject, with who's asking and the institution's website to check against) and **NMLS IDs to verify** (each with a link straight to its NMLS Consumer Access record), at the top of the console.
- **Institutions to pitch**: every institution with gathered listings nobody has claimed, with its listing count and claim link to paste into your outreach emails.
- Revenue counts yearly plans as a monthly figure (÷ 12); free trials are counted separately and aren't revenue.

**Contact us** — `/#contact` (in the header and every footer)
- Basic info for employers, job seekers and listing corrections, an **Email administrator@bankjobz.com** button (opens their mail app), and a form: name, email, institution (optional), topic, message.
- The form emails `CONTACT_TO` (default `administrator@bankjobz.com`) with the sender as Reply-To, so you answer with plain Reply. Nothing is emailed to the address typed in the form, so it can't be used to send mail to strangers. Every message is also saved, so nothing is lost if an email fails, and shows in `/#admin`. Up to 5 messages an hour per network and per sender address; a hidden honeypot field stops simple bots. Messages are deleted after a year.

**AI writing assistant** (optional — appears once `ANTHROPIC_API_KEY` is set)
- **Employers**: "Draft it" on the post and edit forms writes a complete posting from just a job title: About the role, What you'll do (8–12 duties), What you'll bring, Nice to have, and Working conditions where the role has them. It draws on how the role normally works at a bank or credit union (duties, controls, regulations, typical experience), uses "members" for credit unions, and never invents employer-only facts (pay, benefits, hours, systems). The draft streams into the form as it's written (about 10–20 seconds). The default model is `claude-haiku-5-5`; set `ANTHROPIC_MODEL=claude-sonnet-5-5` for richer drafts at a higher cost per draft.
- Job pages show the description with headings and bullet lists, and Google's job data gets the same structure.
- The draft streams into a preview right under "Draft it"; "Use this draft" puts it into the Summary and Full description fields. If Department disagrees with the title (it starts on a default), the draft follows the title.
- **Benefits checklist** on the post and edit forms: 22 common benefits (medical, dental, vision, life, disability, 401(k) and match, ESOP, pension, PTO, paid holidays, sick leave, parental leave, HSA, FSA, EAP, tuition, training and banking school, wellness, employee banking perks, incentive pay, flexible scheduling). Ticking one adds a standard line under a "Benefits" heading in the description; unticking removes it; "Tick the usual package" picks the common nine. The description is the only place benefits are stored, so the boxes always match what the posting says.
- **Candidates**: "Tailor my application" on any Direct job — a cover note and résumé-angle tips generated **only from what's actually in their résumé** (the prompt forbids inventing experience), prefilled and editable before one-click sending.
- Guardrails: per-person daily limit (`AI_DAILY_LIMIT`, default 20) logged in `ai_usage`; the whole feature hides when no key is set; drafts always pass through human hands. Costs run well under a cent per draft on Haiku-class models — set a spend cap in the Anthropic console.

**Institution directory** — `/banks`
- Every active US bank (FDIC) and credit union (NCUA) gets its own server-rendered page — assets, branches, charter numbers from public data — showing its open jobs on the board, with state pages and a browsable index. ~8,500 indexable pages targeting "jobs at {bank name}" searches, all in the sitemap.
- Loaded and refreshed from `/#admin` → "Load the institution directory" (pages through the FDIC and NCUA APIs; a few minutes). Postings link to their institution's page automatically by name.
- Data sources: `api.fdic.gov/banks/institutions` (the BankFind API — note it moved off banks.data.fdic.gov) and NCUA's credit-union locator API at mapping.ncua.gov (100 rows per page; roster only, so CU asset figures stay empty until a richer source is wired). If NCUA's response shape has drifted, the admin sync reports the error and the FDIC half still completes.

**Automatic**
- **Google for Jobs**: employer postings carry schema.org `JobPosting` data; `/sitemap.xml` and `/robots.txt` are generated (including every directory page). Sourced listings are marked noindex since they duplicate someone else's posting.
- **Daily**: closes expired listings, and sourced listings whose original posting is gone — a hard 404/410, or a page that still loads but says the job is no longer available (how aggregators and most ATSes behave).
- **Weekly (Mondays 8 a.m. Central)**: job alert emails.
- Spam protection: hidden honeypot field on every public form; duplicate applications are caught.

## Stack

Static front end + Netlify Functions (Node 20+), Neon Postgres, Stripe, Resend for email, Netlify Blobs for résumés.

```
public/                  index.html, app.js, app.css, seed-jobs.json (64 real listings)
netlify/functions/       jobs, apply, checkout, session, stripe-webhook, employer (+talent pool), auth,
                         alerts, candidate, candidate-auth, admin, job-page (/jobs/:id),
                         institution-page (/banks/*), sitemap, alerts-digest (weekly), daily-maintenance
netlify/lib/             shared (db, Stripe, validation), banking (core systems, licenses, résumé detection),
                         institutions (FDIC/NCUA sync), match, email, files (résumés), extract, tasks
db/schema.sql            every table; safe to re-run — it upgrades older databases in place
scripts/seed.mjs         creates the schema and loads the seed jobs
tests/                   e2e.mjs (355 API checks), browser.mjs (115 checks in real Chromium),
                         fake Stripe, fake FDIC/NCUA, local server
```

## Updating an existing database

Paste the whole of `db/schema.sql` into the Neon SQL Editor and click Run — it creates anything missing and upgrades older databases in place, without touching data. Safe to run as often as you like. (The dated files in `db/` are one-off patches already folded into it.)

## Launch checklist

1. **Neon**: create a project; copy the pooled connection string.
2. **Stripe** (test mode first):
   - No product or price to create by hand: after deploying, open `/#admin` → **Billing setup**, enter the monthly price for each posting over 10, and click **Create the plan in Stripe**. It makes a graduated monthly price ($99 up to 5, $159.99 up to 10, + your amount each after) and a matching yearly price at ten months' cost. (Already created the monthly one before yearly plans existed? Click **Create a new plan price** once, same amount, to add the yearly price.)
   - Settings → Billing → **Invoices**: under payment methods for invoices, turn on **ACH Direct Debit / US bank account**, **bank transfers** (wire/ACH credit) and **check** if you accept them, and make sure **"Email finalized invoices to customers"** is on. Under subscriptions, decide what happens to invoices left unpaid (the site already takes postings down once an invoice is past due).
   - Settings → Billing → **Subscriptions and emails**: turn on the **trial ending reminder** email if you like (the site sends its own reminder too).
   - Settings → Billing → **Customer portal**: turn it on for cards, invoices and cancelling. Leave **"Customers can switch plans" and "update quantities" off**, because the site sets the plan's quantity itself from the number of live postings.
   - Settings → Payments → **Payment methods**: turn off ones you don't want shown at card checkout (Klarna, Affirm, Cash App Pay…). Checkout shows whatever is enabled there.
3. **Resend**: add and verify your domain, create an API key. `EMAIL_FROM` must use that domain. Make sure the `administrator@bankjobz.com` mailbox exists, since the Contact us form sends there (or set `CONTACT_TO` to another address).
4. **Seed the database** from your computer:
   ```bash
   npm install
   cp .env.example .env    # fill it in
   export $(grep -v '^#' .env | xargs) && npm run db:seed
   ```
5. **Netlify**: push to GitHub, import the repo (no build command, publish dir `public`). Add every variable from `.env.example` under Site settings → Environment variables.
6. **Stripe webhook**: Developers → Webhooks → add `https://YOUR-SITE/api/stripe-webhook` with
   `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`.
   Put its signing secret in `STRIPE_WEBHOOK_SECRET` and redeploy.
7. **Try it with a test card** (`4242 4242 4242 4242`): post a job, apply to it from another browser with a PDF, check both inboxes, open `/#admin`.
8. **Go live**: switch Stripe to live keys, update `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, redeploy, then create the plan from `/#admin` → Billing setup in live mode. Submit `https://YOUR-SITE/sitemap.xml` in Google Search Console.
9. **Load the directory**: open `/#admin` and click "Load the institution directory". Resubmit the sitemap afterwards so Google finds the ~8,500 new institution pages.

## Security

- **Headers**: every page and API answer carries HSTS, a Content-Security-Policy, `nosniff`, no framing, a Permissions-Policy and COOP. Static files get them from `netlify.toml`, function responses from `PAGE_HEADERS` / `API_HEADERS` in `netlify/lib/shared.mjs` (Netlify doesn't add `netlify.toml` headers to functions). The two must match; the tests check.
- **The one inline script** in `public/index.html` is allowed by its SHA-256 hash. If you edit it, recompute the hash and update `BOOT_SCRIPT_HASH` and `netlify.toml` (the tests fail until you do):
  `node -e 'const s=require("fs").readFileSync("public/index.html","utf8").match(/<script>([\s\S]*?)<\/script>/)[1];console.log("sha256-"+require("crypto").createHash("sha256").update(s).digest("base64"))'`
- **Rate limits** (`netlify/lib/limits.mjs`) on everything that emails someone: sign-in and reset links, alert confirmations, applications, invites. Counters are keyed by hashes, never by address or IP, and pruned daily.
- **Secrets** live only in Netlify environment variables. `ADMIN_TOKEN` must be at least 32 random characters (`openssl rand -hex 32`).
- **HSTS preload** (optional, later): once every subdomain is on HTTPS for good, you can add `preload` to the HSTS header and submit the domain at hstspreload.org. It's hard to undo, so it's left off.

## Running locally

```bash
npm run dev               # Netlify CLI at http://localhost:8888 (functions, Blobs and env vars included)
npm run stripe:listen     # second terminal; prints a whsec_ secret for .env
```

## Tests

Both suites run the real function code against a real Postgres database, with a small fake of the Stripe API (the real Stripe library talks to it, and webhooks go through Stripe's real signature check).

```bash
# Postgres on localhost (e.g. docker run -p 5432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16)
export TEST_DATABASE_ADMIN_URL=postgres://postgres@127.0.0.1:5432/postgres
npm run test:e2e          # 355 checks: posting, early careers, hiring-plan billing (tiers, upgrades, closes, renewals, declines), sign-in, applying, résumés, saved jobs, filters, talent pool, directory, AI assist, privacy, alerts, SEO, admin
npx playwright install chromium
npm run test:browser      # 115 checks clicking through the real pages, desktop and phone; screenshots in tests/screenshots
```

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/jobs?q=&category=&work_mode=&institution_type=` | open jobs, Direct first |
| GET | `/api/jobs/:id` | one job |
| POST | `/api/apply` | multipart: `job_id, name, email, phone?, linkedin_url?, cover_note?, resume` (file) |
| POST | `/api/alerts` | `{ email, categories[] }`; GET `/api/alerts/confirm?token=`, `/api/alerts/unsubscribe?token=` |
| POST | `/api/checkout` | job fields (signed-in employer), plus for a new plan `billing_interval` (`month`/`year`), `pay_by` (`card`/`invoice`), `billing_email`, `po_number` → `{ url }` (Checkout) or `{ live, invoice \| trial }` or `{ needs_confirm, … }` |
| GET/POST | `/api/claim/:slug` | claim info (public) / claim `{ job_ids? }` (employer) → `{ status: approved, converted, live, trial_end }` or `{ status: pending }` |
| POST | `/api/employer/plan/billing` | `{ interval: "year" }` and/or `{ collection: "invoice" \| "card", billing_email?, po_number? }` |
| GET | `/api/session?session_id=` | after Stripe → `{ company, token, job }` |
| POST | `/api/stripe-webhook` | Stripe only |
| POST | `/api/auth/signup` | `{ contact_name, contact_title?, company, institution_type, email, password }` → `{ challenge }`, code emailed |
| POST | `/api/auth/login` | `{ email, password, device_token? }` → `{ token }` on a trusted device, else `{ challenge, method }` |
| POST | `/api/auth/verify` | `{ challenge, code, remember_device? }` → `{ token, device_token? }` (finishes sign-up or sign-in) |
| POST | `/api/auth/resend`, `/forgot`, `/reset`, `/logout` | new code · reset code by email · set new password · end session |
| GET/POST | `/api/employer/security[/…]` | password, authenticator app, recovery codes, sessions, trusted devices, notifications |
| GET | `/api/employer/applications.csv?job_id=&status=` | applicant export |
| POST | `/api/employer/applications/:id/notes` | `{ notes, rating }` private to the employer |
| PUT | `/api/employer/account` | edit name, title, phone, institution |
| POST | `/api/candidate-auth/request`, `/verify` | candidate sign-in links |
| GET/PUT | `/api/candidate` | Bearer ck_ token: profile + their applications |
| POST/GET | `/api/candidate/resume` | upload (extracts text) / download own résumé |
| GET | `/api/candidate/matches` | every open job ranked, with scores and reasons |
| POST | `/api/candidate/save` | bookmark `{ job_id, saved: true\|false }` |
| POST | `/api/candidate/apply` | one-click apply `{ job_id, cover_note? }` |
| GET | `/api/employer/talent?category=&state=&core_system=&license=` | anonymous talent pool (needs a live posting) |
| POST | `/api/employer/talent/:id/invite` | `{ job_id, note? }` → invite email to the candidate |
| POST | `/api/ai/posting` | `{ title, location?, category?, notes?, stream? }` → `{ summary, description }`, or with `stream: true` the draft as streamed text |
| POST | `/api/ai/apply-assist` | Bearer ck_: `{ job_id }` → `{ cover_note, tips[] }` from their own résumé |
| POST | `/api/admin/institutions/sync` | `{ source: "fdic"\|"ncua", offset }` → one page of the directory |
| GET | `/banks`, `/banks/:state`, `/banks/:slug` | server-rendered institution directory |
| GET | `/api/employer` | Bearer key: postings, applicants |
| GET/PUT | `/api/employer/jobs/:id` | load / edit a posting |
| POST | `/api/employer/jobs/:id/pay` · `/cancel` · `/resume` | billing actions |
| POST | `/api/employer/applications/:id/status` | `{ status }` |
| GET | `/api/employer/applications/:id/resume` | download |
| POST | `/api/employer/billing` | Stripe billing portal |
| POST | `/api/contact` | `{ name, email, organization?, topic, message }` → `{ ok }`; topic is general, employer, billing, candidate, listing or partnership |
| GET/POST | `/api/admin…` | Bearer `ADMIN_TOKEN` |
| GET | `/jobs/:id`, `/sitemap.xml`, `/robots.txt` | server-rendered for search engines |

## Legal pages and takedowns

- `/privacy.html` and `/terms.html` are linked from the footer. They're solid drafts written for this exact product, but have a lawyer review them before you advertise, and create the `listings@` and `privacy@` mailboxes on your domain (aliases to your inbox are fine).
- The footer states BankJobz isn't affiliated with the employers shown and gives employers a claim/correct/remove email. Honor removal requests the same day (admin → Take down).
- When adding sourced listings, prefer the bank's own careers/ATS page over copies on other job boards.

## About the seed listings

62 real openings across every department, rebuilt November 2026 under a strict rule: **every sourced listing links to the institution's own careers site or ATS** — each URL was fetched and showed the job open at the time it was added. Third-party job-board links (Teal, Indeed, ZipRecruiter and the like) are refused by the admin form and auto-closed by the daily check; the daily check also closes any listing whose page 404s or says the job is gone. Listings expire after 30 days. Add fresh ones from `/#admin`.

## Worth doing next

- **Automated sourcing**: a scheduled function pulling bank tech roles from public ATS feeds (Workday, Greenhouse, Lever career pages of target banks).
- **Featured upgrade** (e.g. +$49 to pin a posting to the top of the landing page).
- **Employer team seats** (several recruiters per bank).

## Job importer (live listings from banks' own job boards)

`netlify/functions/import-jobs.mjs` runs every hour. It reads open positions from the banks' and credit
unions' own job boards listed in `netlify/lib/job-sources.mjs` (Workday, Greenhouse, Lever, SmartRecruiters,
Ashby). New openings are added and listings the institution takes down are closed. Each board is read about
once a day, and each listing links to the posting on the institution's own site. Summaries are written in
BankJobz's own words (by AI when `ANTHROPIC_API_KEY` is set, `AI_IMPORT_DAILY` caps it, default 150 a day).

To add an institution, copy its board's identifiers from the board's real web address into `job-sources.mjs`.
The admin console's **Job importer** panel shows each board's status, and **Import now** runs it on demand.
Setup: run `db/add-job-importer-2026-12.sql` in Neon once.

## Onboarding (offer letters, Checkr background checks, welcome email, new-hire file)

The employer dashboard's **Onboarding** tab lists everyone at the Offer or Hired stage:
- **Offer letter**: drafted from the saved details, edited, emailed with a private link; the candidate accepts by typing their name (or declines). Accepting moves them to Hired.
- **First-day details and welcome email**: start date and time, where to report, who to ask for, what to bring, pay. The daily Hiring Agent run sends a reminder the day before they start.
- **Checklist**: offer accepted, background check cleared, FDIC Section 19 review, NMLS (loan officers), start date, welcome email, Form I-9, compliance training, added to payroll.
- **New-hire file**: a CSV for importing into ADP, Paylocity, Paycom, UKG and similar systems.
- **Background and credit checks through Checkr**, as a Checkr Partner: each bank connects or creates its own Checkr account, Checkr credentials and bills the bank, and Checkr's hosted invitation collects consent and SSNs. BankJobz stores only status and result.

Checkr setup (site owner, once):
1. Ask Checkr for a Partner Application (partners@checkr.com or your Checkr rep). Set its redirect URI to `https://bankjobz.com/api/checkr/callback` and its webhook URL to `https://bankjobz.com/api/checkr/webhook`.
2. In Netlify, set `CHECKR_CLIENT_ID` and `CHECKR_CLIENT_SECRET`, plus `CHECKR_ENV=staging` while testing with Checkr's staging credentials. Remove `CHECKR_ENV` for production.
3. Run `db/add-onboarding-2026-12.sql` in Neon.
Until the Checkr variables are set, the Onboarding tab works without the background-check section.
