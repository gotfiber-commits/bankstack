// Employer onboarding endpoints (called from functions/employer.mjs, which has already signed the employer in).
// GET  /api/employer/onboarding                      → { checkr, hires }
// GET  /api/employer/onboarding.csv                  → new-hire file for payroll / HR import
// PUT  /api/employer/onboarding/:appId               → start date, time, location, contact, what to bring, pay
// POST /api/employer/onboarding/:appId/checklist     → { key, done }
// POST /api/employer/onboarding/:appId/offer-draft   → { body } a starting letter to edit
// POST /api/employer/onboarding/:appId/offer         → { body } send the offer letter
// POST /api/employer/onboarding/:appId/offer/withdraw
// POST /api/employer/onboarding/:appId/welcome       → send the welcome email (reminder goes the day before)
// POST /api/employer/onboarding/:appId/check         → { package, node? } order a Checkr background check
// POST /api/employer/checkr/connect                  → { mode: signup | signin } → { url } to Checkr
// POST /api/employer/checkr/disconnect
// GET  /api/employer/checkr/packages                 → the packages set up in their Checkr account
import crypto from "node:crypto";
import { json, fail, clean, API_HEADERS } from "./shared.mjs";
import { sendEmail } from "./email.mjs";
import { withinLimits, TOO_MANY } from "./limits.mjs";
import { loadHires, tick, checklistFor, offerTemplate, emailOffer, welcomeEmail, newHireCsv, newOfferToken, OFFER_DAYS } from "./onboarding.mjs";
import {
  checkrConfigured, connectUrl, openToken, deauthorize, listPackages, orderCheck, CheckrError, DASHBOARD_BASE,
} from "./checkr.mjs";

const LIMIT = (id) => [[`ob:e:${id}`, 200, 1440]];

export function checkrState(employer) {
  return {
    available: checkrConfigured(),
    connected: Boolean(employer.checkr_token),
    credentialed: Boolean(employer.checkr_credentialed),
    connected_at: employer.checkr_connected_at || null,
    dashboard: DASHBOARD_BASE(),
  };
}

export async function handleOnboarding(req, employer, sql, path) {
  const b = req.method === "GET" ? {} : await req.json().catch(() => ({}));

  if (path === "/api/employer/onboarding" && req.method === "GET") {
    return json({ checkr: checkrState(employer), hires: await loadHires(sql, employer.id) });
  }
  if (path === "/api/employer/onboarding.csv" && req.method === "GET") {
    const csv = newHireCsv(await loadHires(sql, employer.id));
    return new Response(csv, { headers: { ...API_HEADERS, "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="bankjobz-new-hires-${new Date().toISOString().slice(0, 10)}.csv"` } });
  }

  // ---- Checkr connection
  if (path === "/api/employer/checkr/connect" && req.method === "POST") {
    if (!checkrConfigured()) return fail("Background checks aren't switched on for BankJobz yet.", 503);
    const state = crypto.randomBytes(24).toString("base64url");
    await sql`UPDATE employers SET checkr_state = ${state}, checkr_state_at = now() WHERE id = ${employer.id}`;
    return json({ url: connectUrl(state, b.mode === "signin" ? "signin" : "signup") });
  }
  if (path === "/api/employer/checkr/disconnect" && req.method === "POST") {
    if (employer.checkr_token) {
      try { await deauthorize(openToken(employer.checkr_token)); } catch { /* already gone on Checkr's side */ }
    }
    await sql`UPDATE employers SET checkr_token = NULL, checkr_account_id = NULL, checkr_credentialed = false, checkr_connected_at = NULL
              WHERE id = ${employer.id}`;
    return json({ ok: true });
  }
  if (path === "/api/employer/checkr/packages" && req.method === "GET") {
    if (!employer.checkr_token) return fail("Connect your Checkr account first.", 409);
    try { return json({ packages: await listPackages(openToken(employer.checkr_token)) }); }
    catch (err) { return checkrFail(sql, employer, err); }
  }

  // ---- one hire
  const m = path.match(/^\/api\/employer\/onboarding\/(\d+)(?:\/(checklist|offer-draft|offer|offer\/withdraw|welcome|check))?$/);
  if (!m) return fail("Not found", 404);
  const appId = Number(m[1]), action = m[2] || "";
  const [hire] = await loadHires(sql, employer.id, appId);
  if (!hire) return fail("That applicant isn't at the Offer or Hired stage on one of your postings.", 404);
  const job = { title: hire.title, company: hire.company, location: hire.location, employment_type: hire.employment_type, licenses: hire.licenses };
  const app = { id: hire.id, name: hire.name, email: hire.email, phone: hire.phone };

  if (!action && req.method === "PUT") {
    const date = b.start_date ? String(b.start_date) : null;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Use a real start date.");
    const rate = b.pay_rate === "" || b.pay_rate === null || b.pay_rate === undefined ? null : Number(String(b.pay_rate).replace(/[$,]/g, ""));
    if (rate !== null && !(rate > 0 && rate < 10_000_000)) return fail("Pay should be a number, like 52000 or 19.50.");
    const basis = rate === null ? null : (b.pay_basis === "hour" || rate < 300 ? "hour" : "year");
    const row = {
      start_date: date, start_time: clean(b.start_time, 40) || null, report_location: clean(b.report_location, 300) || null,
      report_to: clean(b.report_to, 120) || null, what_to_bring: clean(b.what_to_bring, 600) || null,
      department: clean(b.department, 120) || null,
    };
    await sql`
      INSERT INTO onboarding (application_id, start_date, start_time, report_location, report_to, what_to_bring, department, pay_rate, pay_basis)
      VALUES (${appId}, ${row.start_date}, ${row.start_time}, ${row.report_location}, ${row.report_to}, ${row.what_to_bring}, ${row.department}, ${rate}, ${basis})
      ON CONFLICT (application_id) DO UPDATE SET start_date = EXCLUDED.start_date, start_time = EXCLUDED.start_time,
        report_location = EXCLUDED.report_location, report_to = EXCLUDED.report_to, what_to_bring = EXCLUDED.what_to_bring,
        department = EXCLUDED.department, pay_rate = EXCLUDED.pay_rate, pay_basis = EXCLUDED.pay_basis, updated_at = now(),
        reminder_sent_at = CASE WHEN onboarding.start_date IS DISTINCT FROM EXCLUDED.start_date THEN NULL ELSE onboarding.reminder_sent_at END`;
    await tick(sql, appId, "start_date", Boolean(date));
    return json({ hire: (await loadHires(sql, employer.id, appId))[0] });
  }

  if (action === "checklist" && req.method === "POST") {
    const item = checklistFor(job).find((i) => i.key === b.key);
    if (!item || item.auto) return fail("That step ticks itself.");
    await tick(sql, appId, item.key, b.done !== false);
    return json({ hire: (await loadHires(sql, employer.id, appId))[0] });
  }

  if (action === "offer-draft" && req.method === "POST") {
    return json({ body: offerTemplate({ app, job, ob: hire, employer }) });
  }

  if (action === "offer" && req.method === "POST") {
    const body = String(b.body || "").replace(/\r\n/g, "\n").trim().slice(0, 12000);
    if (body.length < 60) return fail("Write the offer letter first.");
    if (/\[add the rate\]/i.test(body)) return fail("Fill in the pay in the letter before sending.");
    if (hire.offer && hire.offer.status === "accepted") return fail(`${hire.name} already accepted an offer.`);
    if (!(await withinLimits(sql, LIMIT(employer.id)))) return fail(TOO_MANY, 429);
    // A new letter replaces one still waiting.
    await sql`UPDATE offers SET status = 'withdrawn', responded_at = now() WHERE application_id = ${appId} AND status = 'sent'`;
    const [offer] = await sql`INSERT INTO offers (application_id, token, body, expires_at)
                              VALUES (${appId}, ${newOfferToken()}, ${body}, now() + make_interval(days => ${OFFER_DAYS})) RETURNING *`;
    await emailOffer({ app, job, employer, offer });
    return json({ hire: (await loadHires(sql, employer.id, appId))[0] });
  }

  if (action === "offer/withdraw" && req.method === "POST") {
    const r = await sql`UPDATE offers SET status = 'withdrawn', responded_at = now() WHERE application_id = ${appId} AND status = 'sent' RETURNING id`;
    if (!r.length) return fail("There's no offer waiting on a reply.");
    return json({ hire: (await loadHires(sql, employer.id, appId))[0] });
  }

  if (action === "welcome" && req.method === "POST") {
    if (!hire.start_date) return fail("Save a start date first.");
    if (!(await withinLimits(sql, LIMIT(employer.id)))) return fail(TOO_MANY, 429);
    await sendEmail(welcomeEmail({ app, job, ob: hire, employer }));
    await sql`UPDATE onboarding SET welcome_sent_at = now(), reminder_sent_at = NULL WHERE application_id = ${appId}`;
    await tick(sql, appId, "welcome_sent");
    return json({ hire: (await loadHires(sql, employer.id, appId))[0] });
  }

  if (action === "check" && req.method === "POST") {
    if (!employer.checkr_token) return fail("Connect your Checkr account first.", 409);
    if (!employer.checkr_credentialed) return fail("Checkr is still reviewing your account. You can order checks as soon as it's approved, usually within a business day.", 409);
    const pkg = clean(b.package, 120);
    if (!pkg) return fail("Choose a package.");
    const open = hire.checks.find((c) => ["invited", "pending", "suspended", "dispute"].includes(c.status) && c.package === pkg);
    if (open) return fail("That check is already in progress.");
    if (!(await withinLimits(sql, LIMIT(employer.id)))) return fail(TOO_MANY, 429);
    let r;
    try { r = await orderCheck(openToken(employer.checkr_token), { name: hire.name, email: hire.email, phone: hire.phone, location: hire.location, pkg, node: clean(b.node, 120) || null }); }
    catch (err) { return checkrFail(sql, employer, err); }
    await sql`INSERT INTO background_checks (application_id, employer_id, checkr_candidate_id, checkr_invitation_id, package, package_name, status, invitation_url)
              VALUES (${appId}, ${employer.id}, ${r.candidateId}, ${r.invitationId}, ${pkg}, ${clean(b.package_name, 160) || pkg}, 'invited', ${r.invitationUrl})`;
    return json({ hire: (await loadHires(sql, employer.id, appId))[0] });
  }

  return fail("Not found", 404);
}

async function checkrFail(sql, employer, err) {
  if (!(err instanceof CheckrError)) throw err;
  if (err.status === 409 && /no longer connected|set up again/.test(err.message)) {
    await sql`UPDATE employers SET checkr_token = NULL, checkr_credentialed = false WHERE id = ${employer.id}`;
  }
  return fail(err.message, err.status === 400 ? 400 : err.status === 409 ? 409 : 502);
}
