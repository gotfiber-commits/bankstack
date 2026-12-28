// Checkr background checks, as a Checkr Partner.
// Each bank connects (or creates) its own Checkr account through BankJobz. Checkr credentials the bank
// and bills the bank directly; BankJobz never sees SSNs or report details. Checkr's hosted invitation
// collects the candidate's FCRA disclosure, authorization and personal details.
//
// Setup (site owner, once): create a Partner Application in your Checkr account, then set in Netlify:
//   CHECKR_CLIENT_ID, CHECKR_CLIENT_SECRET   (from the Partner Application)
//   CHECKR_ENV=staging                        (until Checkr moves you to production; then remove it)
// Partner Application settings: redirect URI  https://bankjobz.com/api/checkr/callback
//                               webhook URL   https://bankjobz.com/api/checkr/webhook
import crypto from "node:crypto";

const STAGING = () => process.env.CHECKR_ENV === "staging";
// Tests point these at a local stand-in.
export const API_BASE = () => process.env.CHECKR_API_BASE || (STAGING() ? "https://api.checkr-staging.com" : "https://api.checkr.com");
const PARTNERS_BASE = () => process.env.CHECKR_PARTNERS_BASE || (STAGING() ? "https://partners.checkrhq-staging.net" : "https://partners.checkr.com");
export const DASHBOARD_BASE = () => (STAGING() ? "https://dashboard.checkrhq-staging.net" : "https://dashboard.checkr.com");

export const checkrConfigured = () => Boolean(process.env.CHECKR_CLIENT_ID && process.env.CHECKR_CLIENT_SECRET);

export class CheckrError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

// ---- tokens at rest: AES-256-GCM, keyed from the partner client secret (never stored in the database)
const key = () => crypto.createHash("sha256").update(`bankjobz-checkr:${process.env.CHECKR_CLIENT_SECRET || ""}`).digest();
export function sealToken(token) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(String(token), "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${enc.toString("base64url")}`;
}
export function openToken(sealed) {
  const [v, iv, tag, enc] = String(sealed || "").split(".");
  if (v !== "v1" || !enc) throw new CheckrError("The Checkr connection needs to be set up again.", 409);
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64url")), d.final()]).toString("utf8");
}

// ---- connecting a bank's account (OAuth)
// `state` ties Checkr's redirect back to the employer who started it; it's a random value stored with them.
export function connectUrl(state, mode = "signup") {
  const path = mode === "signin" ? "signin" : "signup";
  return `${PARTNERS_BASE()}/authorize/${encodeURIComponent(process.env.CHECKR_CLIENT_ID)}/${path}?scope=read_write&state=${encodeURIComponent(state)}`;
}

export async function exchangeCode(code) {
  const res = await fetch(`${API_BASE()}/oauth/tokens`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.CHECKR_CLIENT_ID, client_secret: process.env.CHECKR_CLIENT_SECRET, code }),
    signal: AbortSignal.timeout(10000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new CheckrError(body.error || "Checkr didn't accept the connection. Try connecting again.", 502);
  return { accessToken: body.access_token, accountId: body.checkr_account_id || null };
}

// ---- API calls on the bank's behalf
async function call(token, method, path, body) {
  const res = await fetch(`${API_BASE()}${path}`, {
    method,
    headers: { authorization: `Basic ${Buffer.from(`${token}:`).toString("base64")}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new CheckrError("Your Checkr account is no longer connected. Connect it again from the Onboarding tab.", 409);
  if (!res.ok) throw new CheckrError(data.error || (Array.isArray(data.errors) ? data.errors.join(" ") : "") || `Checkr answered ${res.status}.`, res.status >= 500 ? 502 : 400);
  return data;
}

export const getAccount = (token) => call(token, "GET", "/v1/account");
export const deauthorize = (token) => call(token, "POST", "/oauth/deauthorize");

// The packages the bank set up in Checkr (for example, criminal + employment credit). With Account Hierarchy
// on, only packages tied to a node can be ordered, so they come from the nodes.
export async function listPackages(token) {
  let nodes = null;
  try {
    const n = await call(token, "GET", "/v1/nodes?include=packages&per_page=100");
    nodes = (n.data || []).filter((x) => (x.packages || []).length);
  } catch (err) {
    if (!(err instanceof CheckrError) || err.status !== 400) throw err; // "account is not available for segmentation"
  }
  if (nodes && nodes.length) {
    return nodes.flatMap((node) => node.packages.map((p) => ({
      slug: p.slug, name: p.name || p.slug, node: node.custom_id, node_name: node.name,
    })));
  }
  const p = await call(token, "GET", "/v1/packages?per_page=100");
  return (p.data || []).map((x) => ({ slug: x.slug, name: x.name || x.slug, screenings: (x.screenings || []).map((s) => s.type) }));
}

// "Florence, AL" → Checkr work location. Remote roles use the candidate's state, which Checkr asks for.
export function workLocation(location) {
  const m = String(location || "").match(/^\s*([^,]+?),\s*([A-Z]{2})\b/);
  return m ? { country: "US", state: m[2], city: m[1].trim() } : { country: "US" };
}

// Creates the candidate and sends Checkr's hosted invitation (consent + their details).
export async function orderCheck(token, { name, email, phone, location, pkg, node }) {
  const parts = String(name || "").trim().split(/\s+/);
  const first = parts.shift() || name, last = parts.join(" ") || "-";
  const wl = workLocation(location);
  const candidate = await call(token, "POST", "/v1/candidates", {
    first_name: first, last_name: last, email, ...(phone ? { phone } : {}), work_locations: [wl],
  });
  const invitation = await call(token, "POST", "/v1/invitations", {
    candidate_id: candidate.id, package: pkg, work_locations: [wl], ...(node ? { node } : {}),
  });
  return { candidateId: candidate.id, invitationId: invitation.id, invitationUrl: invitation.invitation_url || null, status: invitation.status || "pending" };
}

// ---- webhooks: lowercase hex HMAC-SHA256 of the raw body, keyed with the partner client secret
export function verifyWebhook(raw, signature) {
  if (!checkrConfigured() || !signature) return false;
  const want = crypto.createHmac("sha256", process.env.CHECKR_CLIENT_SECRET).update(raw).digest("hex");
  const got = String(signature).replace(/^sha256=/, "").toLowerCase();
  return want.length === got.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

// Our status for a check, from Checkr's invitation and report states.
export function checkStatus({ invitation, report }) {
  if (report) {
    if (report.status === "complete") return { status: "complete", result: report.result || (report.adjudication ? "reviewed" : null) };
    if (["suspended", "dispute", "canceled", "pending"].includes(report.status)) return { status: report.status, result: null };
  }
  if (invitation) {
    if (invitation.status === "expired") return { status: "expired", result: null };
    if (invitation.status === "completed") return { status: "pending", result: null };
  }
  return { status: "invited", result: null };
}
