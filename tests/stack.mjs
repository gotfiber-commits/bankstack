// Shared setup for the tests: fresh Postgres database, seed data, fake Stripe, local site server.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";

export const PORT = Number(process.env.TEST_PORT || 8899);
export const STRIPE_PORT = Number(process.env.TEST_STRIPE_PORT || 12111);
export const REGISTRY_PORT = Number(process.env.TEST_REGISTRY_PORT || 8977);
export const AI_PORT = Number(process.env.TEST_AI_PORT || 8978);
export const CHECKR_PORT = Number(process.env.TEST_CHECKR_PORT || 8979);
export const BASE = `http://localhost:${PORT}`;

export async function startStack(dbName = "bankstack_e2e") {
  const adminUrl = process.env.TEST_DATABASE_ADMIN_URL || "postgres://postgres@127.0.0.1:5432/postgres";
  Object.assign(process.env, {
    CHECKR_CLIENT_ID: "checkr_client_e2e", CHECKR_CLIENT_SECRET: "checkr_secret_e2e_0123456789",
    CHECKR_API_BASE: `http://localhost:${CHECKR_PORT}`, CHECKR_PARTNERS_BASE: `http://localhost:${CHECKR_PORT}`,
    DATABASE_URL: adminUrl.replace(/\/[^/]*$/, `/${dbName}`), DB_DRIVER: "pg", URL: BASE,
    STRIPE_SECRET_KEY: "sk_test_e2e", STRIPE_WEBHOOK_SECRET: "whsec_e2e_secret",
    STRIPE_API_HOST: "localhost", STRIPE_API_PORT: String(STRIPE_PORT), STRIPE_API_PROTOCOL: "http",
    ADMIN_TOKEN: "admin_e2e_token_0123456789abcdef0123", LOCAL_BLOBS_DIR: mkdtempSync(path.join(os.tmpdir(), "bankstack-blobs-")),
    FDIC_API_BASE: `http://localhost:${REGISTRY_PORT}`, NCUA_API_BASE: `http://localhost:${REGISTRY_PORT}`,
    AUTH_MIN_MS: "150",
    ANTHROPIC_API_KEY: "sk-ant-test-browser", ANTHROPIC_API_BASE: `http://localhost:${AI_PORT}`,
  });
  delete process.env.RESEND_API_KEY;

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
  execFileSync(process.execPath, ["scripts/seed.mjs"], { env: process.env, stdio: "inherit" });

  const { startFakeStripe } = await import("./fake-stripe.mjs");
  const { startLocalServer } = await import("./local-server.mjs");
  const { startFakeRegistries } = await import("./fake-registries.mjs");
  const { startFakeAnthropic } = await import("./fake-anthropic.mjs");
  const { startFakeCheckr } = await import("./fake-checkr.mjs");
  const fakeCheckr = await startFakeCheckr(CHECKR_PORT);
  const fakeStripe = await startFakeStripe(STRIPE_PORT);
  const registries = await startFakeRegistries(REGISTRY_PORT);
  const fakeAi = await startFakeAnthropic(AI_PORT);
  const site = await startLocalServer(PORT);
  // Billing setup, as the site owner does once from the admin console: the hiring-plan price, +$15 over 10.
  const setup = await fetch(`${BASE}/api/admin/billing/plan`, { method: "POST",
    headers: { authorization: "Bearer admin_e2e_token_0123456789abcdef0123", "content-type": "application/json" }, body: JSON.stringify({ extra_dollars: 15 }) });
  if (!setup.ok) throw new Error(`plan setup failed: ${await setup.text()}`);
  const { db } = await import("../netlify/lib/shared.mjs");
  const Stripe = (await import("stripe")).default;
  const stripeLib = new Stripe("sk_test_e2e");

  const sendWebhook = async (type, object) => {
    const payload = JSON.stringify({ id: `evt_${Date.now()}`, object: "event", type, data: { object } });
    const sig = stripeLib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET });
    const res = await fetch(`${BASE}/api/stripe-webhook`, { method: "POST", headers: { "stripe-signature": sig, "content-type": "application/json" }, body: payload });
    return { status: res.status, data: await res.json() };
  };
  // Simulates the customer paying on Stripe's checkout page, then Stripe's webhook.
  const pay = async (session) => {
    const r = await fetch(`http://localhost:${STRIPE_PORT}/test/complete/${session.id}`, { method: "POST" });
    const { session: s } = await r.json();
    await sendWebhook("checkout.session.completed", s);
    return s;
  };

  // Signs and posts a Checkr webhook the way Checkr does: hex HMAC-SHA256 of the raw body with the partner secret.
  const { createHmac } = await import("node:crypto");
  const checkrWebhook = async (type, object, extra = {}, { sign = true, id } = {}) => {
    const payload = JSON.stringify({ id: id || `evt_${Date.now()}_${Math.random().toString(16).slice(2)}`, object: "event", type, created_at: new Date().toISOString(), data: { object }, ...extra });
    const sig = createHmac("sha256", process.env.CHECKR_CLIENT_SECRET).update(payload).digest("hex");
    const res = await fetch(`${BASE}/api/checkr/webhook`, { method: "POST", headers: { "content-type": "application/json", ...(sign ? { "x-checkr-signature": sig } : { "x-checkr-signature": "0".repeat(64) }) }, body: payload });
    return { status: res.status, data: await res.json() };
  };

  return {
    fakeStripe, registries, fakeAi, fakeCheckr, checkrWebhook, site, sql: db(), sendWebhook, pay,
    lastSession: () => [...fakeStripe.sessions.values()].at(-1),
    outbox: () => (globalThis.__outbox ||= []),
    async stop() { site.server.close(); fakeStripe.server.close(); registries.server.close(); fakeAi.server.close(); fakeCheckr.server.close(); await db().end?.(); },
  };
}
