// Onboarding for hiring managers: everything between "we'd like to hire you" and the first day.
// Offer letters the candidate accepts online, Checkr background checks (see checkr.mjs), a checklist
// with bank compliance steps, the welcome email and its day-before reminder, and a new-hire file
// for payroll / HR systems (ADP, Paylocity, Paycom, UKG import a CSV like this one).
import crypto from "node:crypto";
import { siteUrl } from "./shared.mjs";
import { sendEmail, layout, esc } from "./email.mjs";

export const HIRE_STAGES = ["offer", "hired"];
export const OFFER_DAYS = 7;

const isLending = (job) => /\b(mortgage|loan officer|mlo|loan originator|originator)\b/i.test(job?.title || "")
  || (job?.licenses || []).includes("nmls");

// The checklist for one hire. `auto` items tick themselves when the thing happens on BankJobz.
export function checklistFor(job) {
  return [
    { key: "offer_accepted", label: "Offer accepted", auto: true, help: "Ticks itself when the candidate accepts the offer letter." },
    { key: "background_clear", label: "Background check cleared", help: "Ticks itself when Checkr returns Clear. A Consider result needs your review in Checkr first, including any adverse action steps." },
    { key: "section19", label: "FDIC Section 19 review", help: "Section 19 of the FDI Act bars anyone convicted of a crime involving dishonesty, breach of trust or money laundering (or who entered a pretrial diversion for one) from working at an insured institution without the FDIC's prior written consent. Confirm the background check raises no Section 19 issue." },
    ...(isLending(job) ? [{ key: "nmls", label: "NMLS registration verified", help: "Mortgage loan originators at banks and credit unions must be registered with the NMLS. Look them up on NMLS Consumer Access.", link: "https://www.nmlsconsumeraccess.org/" }] : []),
    { key: "start_date", label: "Start date set", auto: true, help: "Ticks itself when you save a start date." },
    { key: "welcome_sent", label: "Welcome email sent", auto: true, help: "Ticks itself when you send the welcome email. BankJobz sends a reminder the day before they start." },
    { key: "i9", label: "Form I-9 completed", help: "Section 1 by the end of their first day, Section 2 within three business days of starting." },
    { key: "training", label: "Compliance training assigned", help: "For example BSA/AML, privacy and information security training." },
    { key: "hr_system", label: "Added to payroll / HR system", help: "Download the new-hire file and import it into ADP, Paylocity, Paycom, UKG or your system." },
  ];
}

export const newOfferToken = () => "of_" + crypto.randomBytes(24).toString("base64url");

const money = (n) => "$" + Number(n).toLocaleString("en-US", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
export const payLine = (ob) => (ob?.pay_rate ? `${money(ob.pay_rate)} ${ob.pay_basis === "hour" ? "per hour" : "per year"}` : "");
export const fmtDay = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");
const firstName = (name) => String(name || "").trim().split(/\s+/)[0] || "there";

// A plain, editable starting point. The employer edits it before sending; BankJobz never sends it unseen.
export function offerTemplate({ app, job, ob, employer }) {
  const type = { "part-time": "part-time", contract: "contract", internship: "internship", "full-time": "full-time" }[job.employment_type] || "full-time";
  const lines = [
    `Dear ${firstName(app.name)},`,
    "",
    `We're pleased to offer you the ${type} position of ${job.title} at ${job.company}${job.location ? `, based in ${job.location}` : ""}.`,
    "",
    ob?.start_date ? `Start date: ${fmtDay(ob.start_date)}` : "Start date: to be agreed",
    payLine(ob) ? `Pay: ${payLine(ob)}` : "Pay: [add the rate]",
    ob?.report_to ? `Reporting to: ${ob.report_to}` : null,
    "",
    "This offer is contingent on a satisfactory background check, which may include criminal history and credit, and on verification of your eligibility to work in the United States.",
    "",
    `Please accept this offer by ${fmtDay(new Date(Date.now() + OFFER_DAYS * 864e5).toISOString())}. If you have any questions, reply to this email.`,
    "",
    "We look forward to working with you.",
    "",
    "Sincerely,",
    [employer.contact_name, employer.contact_title].filter(Boolean).join(", ") || job.company,
    job.company,
  ];
  return lines.filter((l) => l !== null).join("\n");
}

const paras = (text) => String(text).split(/\n{2,}/).map((p) => esc(p).replace(/\n/g, "<br>"));

export async function emailOffer({ app, job, employer, offer }) {
  const url = `${siteUrl()}/#offer/${offer.token}`;
  await sendEmail({
    to: app.email,
    replyTo: employer.email,
    subject: `Your offer from ${job.company}: ${job.title}`,
    text: `${offer.body}\n\nRead and accept your offer: ${url}\n(This link is just for you. It expires ${fmtDay(offer.expires_at)}.)`,
    html: layout({
      heading: `Your offer from ${job.company}`,
      paragraphs: [...paras(offer.body),
        `<a href="${url}" style="display:inline-block;padding:12px 20px;background:#c8102e;color:#fff;border-radius:6px;text-decoration:none;font-weight:700">Read and accept your offer</a>`,
        `<span style="color:#667">This link is just for you. It expires ${esc(fmtDay(offer.expires_at))}.</span>`],
    }),
  });
}

export function welcomeEmail({ app, job, ob, employer, reminder = false }) {
  const when = [fmtDay(ob.start_date), ob.start_time].filter(Boolean).join(" at ");
  const rows = [
    ["When", when],
    ["Where", ob.report_location || job.location],
    ["Ask for", ob.report_to],
    ["Bring", ob.what_to_bring],
  ].filter(([, v]) => v);
  const intro = reminder
    ? `A quick reminder: you start at ${job.company} tomorrow. Here are the details again.`
    : `Welcome to ${job.company}! We're glad you're joining us as ${job.title}. Here's what you need for your first day.`;
  const subject = reminder ? `Tomorrow: your first day at ${job.company}` : `Welcome to ${job.company}: your first day`;
  return {
    to: app.email,
    replyTo: employer.email,
    subject,
    text: [`Hi ${firstName(app.name)},`, "", intro, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", "Questions before then? Reply to this email.", "",
      [employer.contact_name, job.company].filter(Boolean).join(", ")].join("\n"),
    html: layout({
      heading: reminder ? "See you tomorrow" : `Welcome to ${job.company}`,
      paragraphs: [`Hi ${esc(firstName(app.name))},`, esc(intro),
        `<table style="border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#667;vertical-align:top">${esc(k)}</td><td style="padding:4px 0"><b>${esc(v).replace(/\n/g, "<br>")}</b></td></tr>`).join("")}</table>`,
        "Questions before then? Reply to this email.", esc([employer.contact_name, job.company].filter(Boolean).join(", "))],
    }),
  };
}

// Every hire for one employer: the applicant, the job, onboarding details, the latest offer and checks.
export async function loadHires(sql, employerId, appId = null) {
  const rows = await sql`
    SELECT a.id, a.name, a.email, a.phone, a.status, a.created_at, a.status_changed_at,
           j.id AS job_id, j.title, j.company, j.location, j.category, j.employment_type, j.licenses,
           o.start_date, o.start_time, o.report_location, o.report_to, o.what_to_bring, o.department,
           o.pay_rate, o.pay_basis, COALESCE(o.checklist, '{}'::jsonb) AS checklist, o.welcome_sent_at, o.reminder_sent_at
    FROM applications a JOIN jobs j ON j.id = a.job_id
    LEFT JOIN onboarding o ON o.application_id = a.id
    WHERE j.employer_id = ${employerId} AND a.status IN ('offer', 'hired') AND (${appId}::bigint IS NULL OR a.id = ${appId})
    ORDER BY COALESCE(o.start_date, '9999-12-31'), a.status_changed_at DESC NULLS LAST, a.id DESC`;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const offers = await sql`SELECT DISTINCT ON (application_id) id, application_id, status, body, sent_at, expires_at, viewed_at, responded_at, signature_name, decline_reason
                           FROM offers WHERE application_id = ANY(${ids}) ORDER BY application_id, id DESC`;
  const checks = await sql`SELECT id, application_id, package, package_name, status, result, created_at, completed_at, checkr_candidate_id
                           FROM background_checks WHERE application_id = ANY(${ids}) ORDER BY id DESC`;
  return rows.map((r) => {
    const job = { title: r.title, licenses: r.licenses };
    const offer = offers.find((o) => o.application_id === r.id) || null;
    if (offer && offer.status === "sent" && new Date(offer.expires_at) < new Date()) offer.status = "expired";
    return {
      ...r, start_date: r.start_date ? String(r.start_date instanceof Date ? r.start_date.toISOString() : r.start_date).slice(0, 10) : null,
      pay_rate: r.pay_rate === null ? null : Number(r.pay_rate),
      offer, checks: checks.filter((c) => c.application_id === r.id),
      items: checklistFor(job).map((i) => ({ ...i, done_at: r.checklist?.[i.key] || null })),
    };
  });
}

export async function tick(sql, appId, key, done = true) {
  await sql`INSERT INTO onboarding (application_id, checklist) VALUES (${appId}, ${done ? { [key]: new Date().toISOString() } : {}})
            ON CONFLICT (application_id) DO UPDATE SET updated_at = now(),
              checklist = CASE WHEN ${done} THEN onboarding.checklist || jsonb_build_object(${key}::text, now()::text)
                               ELSE onboarding.checklist - ${key}::text END`;
}

// The new-hire file. Column names match what payroll imports usually ask for; map them once in the import tool.
const CSV_COLUMNS = ["First Name", "Last Name", "Email", "Phone", "Job Title", "Department", "Work Location", "Start Date",
  "Employment Type", "Pay Rate", "Pay Basis", "Reports To", "Hire Source", "Offer Accepted", "Background Check"];
const csvCell = (v) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keep spreadsheets from running it as a formula
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const usDate = (d) => (d ? `${String(d).slice(5, 7)}/${String(d).slice(8, 10)}/${String(d).slice(0, 4)}` : "");
export function newHireCsv(hires) {
  const rows = hires.map((h) => {
    const parts = String(h.name || "").trim().split(/\s+/);
    const first = parts.shift() || "", last = parts.join(" ");
    const check = h.checks[0];
    return [first, last, h.email, h.phone, h.title, h.department, h.report_location || h.location, usDate(h.start_date),
      { "full-time": "Full-time", "part-time": "Part-time", contract: "Contract", internship: "Intern" }[h.employment_type] || "",
      h.pay_rate ?? "", h.pay_rate ? (h.pay_basis === "hour" ? "Hourly" : "Salary") : "", h.report_to, "BankJobz",
      h.offer?.status === "accepted" ? usDate(new Date(h.offer.responded_at).toISOString()) : "",
      check ? (check.status === "complete" ? (check.result || "Complete") : check.status) : ""];
  });
  return [CSV_COLUMNS, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
