// GET /api/jobs?q=&category=&work_mode=&institution_type=&core_system=&license=  → list of open jobs
// GET /api/jobs/:id                                                               → one job
import { db, json, fail } from "../lib/shared.mjs";
import { CORE_SYSTEMS, LICENSES } from "../lib/banking.mjs";
import { aiEnabled } from "../lib/ai.mjs";

const PUBLIC_FIELDS = `id, title, company, institution_type, location, work_mode, employment_type, category,
  salary_min, salary_max, summary, description, apply_url, source_name, source_url, core_systems, licenses,
  is_featured, posted_at, entry_level, (employer_id IS NOT NULL) AS direct,
  CASE WHEN employer_id IS NULL THEN (SELECT i.slug FROM institutions i WHERE i.id = jobs.institution_id AND i.active) END AS institution_slug,
  -- BankJobz Promise badges: a sourced listing re-checked against the employer's own page in the
  -- last 36 hours, and an employer that has answered at least 80% of applicants within 10 days.
  (employer_id IS NULL AND last_checked_at > now() - interval '36 hours') AS checked_recently,
  CASE WHEN employer_id IS NOT NULL THEN (
    SELECT CASE WHEN COUNT(*) >= 3 AND COUNT(*) FILTER (WHERE a.first_response_at <= a.created_at + interval '10 days') >= 0.8 * COUNT(*) THEN true ELSE false END
    FROM applications a JOIN jobs j2 ON j2.id = a.job_id
    WHERE j2.employer_id = jobs.employer_id AND a.created_at > now() - interval '180 days' AND a.created_at < now() - interval '10 days'
  ) ELSE false END AS replies_fast`;

export default async (req, context) => {
  if (req.method !== "GET") return fail("Method not allowed", 405);
  const sql = db();
  const id = context.params?.id;

  if (id) {
    if (!/^\d+$/.test(id)) return fail("Job not found", 404);
    // Each detail view counts toward the posting's views in the employer dashboard.
    // (The server-rendered /jobs/:id page for crawlers doesn't count; people's browsers call this.)
    const rows = await sql.query(
      `UPDATE jobs SET views = views + 1 WHERE id = $1 AND status = 'open' AND expires_at > now()
       RETURNING ${PUBLIC_FIELDS}`,
      [id]
    );
    return rows[0] ? json(rows[0]) : fail("Job not found", 404);
  }

  const p = new URL(req.url).searchParams;
  const where = ["status = 'open'", "expires_at > now()"];
  const args = [];
  const add = (clause, value) => { args.push(value); where.push(clause.replace("?", `$${args.length}`)); };

  const q = (p.get("q") || "").trim().slice(0, 100);
  if (q) {
    args.push(`%${q}%`);
    const n = `$${args.length}`;
    where.push(`(title ILIKE ${n} OR company ILIKE ${n} OR location ILIKE ${n} OR summary ILIKE ${n})`);
  }
  if (p.get("category")) add("category = ?", p.get("category"));
  if (p.get("work_mode")) add("work_mode = ?", p.get("work_mode"));
  if (p.get("institution_type")) add("institution_type = ?", p.get("institution_type"));
  if (CORE_SYSTEMS[p.get("core_system")]) add("? = ANY(core_systems)", p.get("core_system"));
  if (LICENSES[p.get("license")]) add("? = ANY(licenses)", p.get("license"));
  // Early careers: ?level=entry (new-grad roles, not internships) or ?level=internship.
  if (p.get("level") === "internship") where.push("employment_type = 'internship'");
  if (p.get("level") === "entry") where.push("entry_level AND employment_type <> 'internship'");

  const rows = await sql.query(
    `SELECT ${PUBLIC_FIELDS} FROM jobs WHERE ${where.join(" AND ")}
     ORDER BY is_featured DESC, (employer_id IS NOT NULL) DESC, posted_at DESC LIMIT 200`,
    args
  );
  // The plain list (what every page load asks for first) is cached at Netlify's edge for 30 seconds and
  // served stale while it refreshes, so a visitor rarely waits on the database. Browsers always check
  // back, and the app asks for ?fresh=… after posting or editing, which skips the edge cache.
  const plain = [...p.keys()].length === 0;
  const res = json({ jobs: rows, ai: aiEnabled() });
  if (plain) {
    res.headers.set("cache-control", "public, max-age=0, must-revalidate");
    res.headers.set("netlify-cdn-cache-control", "public, durable, s-maxage=30, stale-while-revalidate=60");
  }
  return res;
};

export const config = { path: ["/api/jobs", "/api/jobs/:id"] };
