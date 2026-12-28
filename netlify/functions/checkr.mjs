// Checkr partner endpoints (no BankJobz sign-in: Checkr calls these).
// GET  /api/checkr/callback?code&state  → Checkr sends the hiring manager back here after they connect
//                                          or create their Checkr account. Saves the connection.
// POST /api/checkr/webhook               → Checkr's updates: account credentialed or disconnected,
//                                          invitation completed or expired, report progress and result.
import { db, siteUrl, PAGE_HEADERS } from "../lib/shared.mjs";
import { sendEmail, layout, esc } from "../lib/email.mjs";
import { exchangeCode, sealToken, getAccount, verifyWebhook, checkStatus, checkrConfigured, DASHBOARD_BASE } from "../lib/checkr.mjs";
import { tick } from "../lib/onboarding.mjs";

const back = (outcome) => new Response(null, { status: 302, headers: { ...PAGE_HEADERS, location: `${siteUrl()}/?checkr=${outcome}#onboarding` } });
const ok = (body = { ok: true }, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export default async (req) => {
  const url = new URL(req.url);
  const sql = db();

  if (url.pathname === "/api/checkr/callback" && req.method === "GET") {
    const code = url.searchParams.get("code"), state = url.searchParams.get("state");
    if (!checkrConfigured() || !code || !state || state.length < 20) return back("error");
    // The state is single use and good for an hour.
    const [emp] = await sql`UPDATE employers SET checkr_state = NULL
                            WHERE checkr_state = ${state} AND checkr_state_at > now() - interval '1 hour' RETURNING id`;
    if (!emp) return back("expired");
    let tok;
    try { tok = await exchangeCode(code); } catch { return back("error"); }
    let credentialed = false;
    try { credentialed = (await getAccount(tok.accessToken)).authorized === true; } catch { /* the webhook will tell us */ }
    try {
      await sql`UPDATE employers SET checkr_token = ${sealToken(tok.accessToken)}, checkr_account_id = ${tok.accountId},
                  checkr_credentialed = ${credentialed}, checkr_connected_at = now() WHERE id = ${emp.id}`;
    } catch (err) {
      if (/employers_checkr_account_idx/.test(String(err.message))) return back("in-use");
      throw err;
    }
    return back(credentialed ? "connected" : "pending");
  }

  if (url.pathname === "/api/checkr/webhook" && req.method === "POST") {
    const raw = await req.text();
    if (!verifyWebhook(raw, req.headers.get("x-checkr-signature"))) return ok({ error: "Bad signature" }, 401);
    let ev;
    try { ev = JSON.parse(raw); } catch { return ok({ error: "Bad JSON" }, 400); }
    if (ev.id) {
      const fresh = await sql`INSERT INTO checkr_events (id, type) VALUES (${String(ev.id)}, ${ev.type || null}) ON CONFLICT DO NOTHING RETURNING id`;
      if (!fresh.length) return ok({ ok: true, duplicate: true });
    }
    const obj = ev.data?.object || {};
    const accountId = ev.account_id || obj.account_id || (obj.object === "account" ? obj.id : null);
    const type = String(ev.type || "");

    if (type === "account.credentialed" && accountId) {
      await sql`UPDATE employers SET checkr_credentialed = true WHERE checkr_account_id = ${accountId}`;
      return ok();
    }
    if (type === "token.deauthorized" && accountId) {
      await sql`UPDATE employers SET checkr_token = NULL, checkr_credentialed = false, checkr_connected_at = NULL WHERE checkr_account_id = ${accountId}`;
      return ok();
    }

    if (type.startsWith("invitation.")) {
      const st = checkStatus({ invitation: obj });
      await sql`UPDATE background_checks SET status = ${st.status}, updated_at = now(),
                  checkr_report_id = COALESCE(checkr_report_id, ${obj.report_id || null})
                WHERE checkr_invitation_id = ${obj.id} AND status IN ('invited', 'pending')`;
      return ok();
    }

    if (type.startsWith("report.")) {
      // Match by report id, or by the candidate for the first report event.
      let [check] = await sql`SELECT * FROM background_checks WHERE checkr_report_id = ${obj.id}`;
      if (!check && obj.candidate_id) {
        [check] = await sql`UPDATE background_checks SET checkr_report_id = ${obj.id}
                            WHERE id = (SELECT id FROM background_checks WHERE checkr_candidate_id = ${obj.candidate_id} AND checkr_report_id IS NULL
                                        ORDER BY id DESC LIMIT 1) RETURNING *`;
      }
      if (!check) return ok({ ok: true, unmatched: true });
      const st = checkStatus({ report: obj });
      const done = st.status === "complete";
      await sql`UPDATE background_checks SET status = ${st.status}, result = ${st.result}, updated_at = now(),
                  completed_at = CASE WHEN ${done} THEN COALESCE(completed_at, now()) ELSE completed_at END WHERE id = ${check.id}`;
      if (done && check.status !== "complete") {
        if (st.result === "clear") await tick(sql, check.application_id, "background_clear");
        const [who] = await sql`SELECT a.name, j.title, e.email FROM applications a JOIN jobs j ON j.id = a.job_id JOIN employers e ON e.id = ${check.employer_id}
                                WHERE a.id = ${check.application_id}`;
        if (who) {
          const verdict = st.result === "clear" ? "Clear" : st.result === "consider" ? "Consider: needs your review" : "Complete";
          const link = `${DASHBOARD_BASE()}/candidates/${check.checkr_candidate_id}`;
          await sendEmail({
            to: who.email,
            subject: `Background check complete: ${who.name} (${verdict.split(":")[0]})`,
            text: `The ${check.package_name || "background"} check for ${who.name} (${who.title}) is complete. Result: ${verdict}.\n\nOpen the report in Checkr: ${link}\nOnboarding on BankJobz: ${siteUrl()}/#onboarding`
              + (st.result === "consider" ? "\n\nBefore deciding not to hire based on the report, follow the FCRA adverse action steps in Checkr (pre-adverse action notice, waiting period, then final notice)." : ""),
            html: layout({ heading: "Background check complete", paragraphs: [
              `The ${esc(check.package_name || "background")} check for <b>${esc(who.name)}</b> (${esc(who.title)}) is complete.`,
              `Result: <b>${esc(verdict)}</b>`,
              `<a href="${esc(link)}">Open the report in Checkr</a> · <a href="${siteUrl()}/#onboarding">Onboarding on BankJobz</a>`,
              ...(st.result === "consider" ? ["Before deciding not to hire based on the report, follow the FCRA adverse action steps in Checkr: a pre-adverse action notice, a waiting period, then the final notice."] : []),
            ] }),
          });
        }
      }
      return ok();
    }
    return ok({ ok: true, ignored: type });
  }

  return ok({ error: "Not found" }, 404);
};

export const config = { path: ["/api/checkr/callback", "/api/checkr/webhook"] };
