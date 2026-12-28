// The candidate's side of an offer letter. The link in the offer email carries a long random token.
// GET  /api/offer/:token          → the letter, the job, and its status
// POST /api/offer/:token          → { decision: "accept", signature } or { decision: "decline", reason? }
import { db, json, fail, clean } from "../lib/shared.mjs";
import { clientIp } from "../lib/auth.mjs";
import { sendEmail, layout, esc } from "../lib/email.mjs";
import { withinLimits, TOO_MANY } from "../lib/limits.mjs";
import { tick, fmtDay } from "../lib/onboarding.mjs";

export default async (req) => {
  const token = new URL(req.url).pathname.split("/").pop();
  if (!/^of_[A-Za-z0-9_-]{30,}$/.test(token)) return fail("This offer link isn't valid.", 404);
  const sql = db();
  if (!(await withinLimits(sql, [[`offer:${clientIp(req) || "?"}`, 60, 60]]))) return fail(TOO_MANY, 429);
  const [o] = await sql`
    SELECT o.*, a.name, a.email AS cand_email, a.id AS app_id, j.title, j.company, j.location, e.email AS emp_email, e.contact_name
    FROM offers o JOIN applications a ON a.id = o.application_id JOIN jobs j ON j.id = a.job_id JOIN employers e ON e.id = j.employer_id
    WHERE o.token = ${token}`;
  if (!o) return fail("This offer link isn't valid.", 404);
  const status = o.status === "sent" && new Date(o.expires_at) < new Date() ? "expired" : o.status;
  const view = () => ({ status, title: o.title, company: o.company, location: o.location, name: o.name, body: o.body,
    expires_at: o.expires_at, responded_at: o.responded_at, signature_name: o.signature_name });

  if (req.method === "GET") {
    if (!o.viewed_at) await sql`UPDATE offers SET viewed_at = now() WHERE id = ${o.id}`;
    return json(view());
  }
  if (req.method !== "POST") return fail("Method not allowed", 405);
  if (status !== "sent") return fail(status === "expired" ? "This offer has expired. Reply to the offer email to ask for a new one."
    : status === "withdrawn" ? "This offer was replaced or withdrawn. Check your email for the latest one." : "You've already answered this offer.", 409);
  const b = await req.json().catch(() => ({}));
  if (b.decision === "accept") {
    const sig = clean(b.signature, 120);
    const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");
    if (!sig || norm(sig).length < 3) return fail("Type your full name to sign.");
    if (!norm(o.name).includes(norm(sig).slice(0, 3)) && !norm(sig).includes(norm(o.name).slice(0, 3))) return fail(`Sign with your own name (${o.name}).`);
    const r = await sql`UPDATE offers SET status = 'accepted', responded_at = now(), signature_name = ${sig}, signature_ip = ${clientIp(req) || null}
                        WHERE id = ${o.id} AND status = 'sent' RETURNING id`;
    if (!r.length) return fail("You've already answered this offer.", 409);
    await sql`UPDATE applications SET status = 'hired', status_changed_at = now(), first_response_at = COALESCE(first_response_at, now()) WHERE id = ${o.app_id}`;
    await tick(sql, o.app_id, "offer_accepted");
    await sendEmail({ to: o.emp_email, subject: `${o.name} accepted your offer: ${o.title}`,
      text: `${o.name} accepted the ${o.title} offer, signed "${sig}" on ${fmtDay(new Date().toISOString())}.\n\nNext steps are in Onboarding: background check, start date and the welcome email.\n${new URL(req.url).origin}/#onboarding`,
      html: layout({ heading: "Offer accepted", paragraphs: [`<b>${esc(o.name)}</b> accepted the <b>${esc(o.title)}</b> offer, signed “${esc(sig)}”.`,
        "Next steps are in Onboarding: background check, start date and the welcome email.", `<a href="${new URL(req.url).origin}/#onboarding">Open Onboarding</a>`] }) });
    await sendEmail({ to: o.cand_email, replyTo: o.emp_email, subject: `You accepted your offer from ${o.company}`,
      text: `Congratulations! You accepted the ${o.title} offer from ${o.company}. They'll be in touch with next steps.\n\nYour signed offer:\n\n${o.body}\n\nSigned: ${sig}`,
      html: layout({ heading: "Congratulations!", paragraphs: [`You accepted the <b>${esc(o.title)}</b> offer from ${esc(o.company)}. They'll be in touch with next steps.`,
        `<b>Your signed offer</b>`, ...o.body.split(/\n{2,}/).map((p) => esc(p).replace(/\n/g, "<br>")), `Signed: ${esc(sig)}`] }) });
    return json({ ...view(), status: "accepted", signature_name: sig });
  }
  if (b.decision === "decline") {
    const reason = clean(b.reason, 500) || null;
    const r = await sql`UPDATE offers SET status = 'declined', responded_at = now(), decline_reason = ${reason} WHERE id = ${o.id} AND status = 'sent' RETURNING id`;
    if (!r.length) return fail("You've already answered this offer.", 409);
    await sendEmail({ to: o.emp_email, subject: `${o.name} declined your offer: ${o.title}`,
      text: `${o.name} declined the ${o.title} offer.${reason ? `\n\nTheir note: ${reason}` : ""}`,
      html: layout({ heading: "Offer declined", paragraphs: [`<b>${esc(o.name)}</b> declined the <b>${esc(o.title)}</b> offer.`, ...(reason ? [`Their note: ${esc(reason)}`] : [])] }) });
    return json({ ...view(), status: "declined" });
  }
  return fail("Choose accept or decline.");
};

export const config = { path: "/api/offer/:token" };
