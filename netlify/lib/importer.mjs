// Daily job importer: reads open positions straight from banks' and credit unions' own job boards
// (the list is in job-sources.mjs) and keeps the board's sourced listings current:
//  - a new opening is added, linking to the posting on the institution's own site
//  - an opening still on the board has its listing renewed
//  - a listing the institution has taken down is closed
// Netlify cuts scheduled functions off at 30 seconds, so each run works through the sources that are
// due (oldest first) and stops at a time budget; the hourly schedule covers every source each day.
import { db, isEntryLevel, findInstitutionId, isAggregatorUrl } from "./shared.mjs";
import { detectBankingBackground } from "./banking.mjs";
import { JOB_SOURCES, sourceKey } from "./job-sources.mjs";
import { aiEnabled, askClaude } from "./ai.mjs";

const UA = "BankJobzImporter/1.0 (+https://bankjobz.com; job board that links to your posting)";
const MAX_AGE_DAYS = 30;        // skip openings first posted longer ago than this
const LISTING_DAYS = 21;        // each sighting keeps a listing up this long
const DETAIL_CONCURRENCY = 5;

// ---------------------------------------------------------------- text helpers
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", bull: "•" };
export function decodeEntities(s) {
  return String(s || "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
export function htmlToText(html) {
  // Greenhouse double-encodes its HTML, so decode first, then strip tags, then decode what's left.
  const once = decodeEntities(html);
  return decodeEntities(once
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/li|\/h\d|\/div)[^>]*>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t ]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

const STATES = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE",
  "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN",
  mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR",
  pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT",
  vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "puerto rico": "PR",
};
const ABBRS = new Set(Object.values(STATES));
const FOREIGN = /\b(canada|ontario|toronto|quebec|montreal|british columbia|vancouver|alberta|calgary|india|philippines|united kingdom|england|london, uk|ireland|poland|mexico|singapore|hong kong|luxembourg|germany|japan)\b/i;

// Turns the many ways boards write a place into "City, ST" (or "Remote"). Returns "" when it can't tell.
export function normalizeLocation(raw) {
  let s = decodeEntities(String(raw || "")).replace(/\s+/g, " ").trim();
  if (!s || /^\d+ locations?$/i.test(s)) return "";
  if (/^(remote|united states|usa|us)( - remote)?$/i.test(s) || /^remote\b/i.test(s)) return "Remote";
  s = s.replace(/,?\s*(united states of america|united states|usa)\s*$/i, "").trim();
  // "AZ - Pinetop", "NJ - Paterson (07504)", "DC - Washington 20006"
  let m = s.match(/^([A-Z]{2})\s*-\s*(.+?)(?:\s*\(?\d{5}\)?)?$/);
  if (m && ABBRS.has(m[1])) return `${m[2].trim()}, ${m[1]}`;
  // "Depew, NY", "Durham, NC 27701", "Boulder, Colorado"
  m = s.match(/^([^,]+?),\s*([A-Za-z .]+?)(?:\s+\d{5}(?:-\d{4})?)?$/);
  if (m) {
    const st = m[2].trim();
    const ab = ABBRS.has(st.toUpperCase()) && st.length === 2 ? st.toUpperCase() : STATES[st.toLowerCase()];
    if (ab) return `${m[1].trim()}, ${ab}`;
  }
  // "2355 W Pinnacle Peak Rd, Phoenix, AZ 85027" — street address first
  m = s.match(/,\s*([^,]+?),\s*([A-Z]{2})\s*\d{5}/);
  if (m && ABBRS.has(m[2])) return `${m[1].trim()}, ${m[2]}`;
  // "Durham NC - 1855 Hillandale Road", "Sewickley Bo Pitts PA"
  m = s.match(/^([A-Za-z .'-]+?)\s+([A-Z]{2})\b/);
  if (m && ABBRS.has(m[2])) return `${m[1].trim()}, ${m[2]}`;
  return "";
}

// ---------------------------------------------------------------- classification
const CATEGORY_RULES = [
  ["risk-compliance", /\b(vendor management|third[- ]party risk|bsa|aml|anti-money|compliance|risk|audit|fraud|sanctions|kyc|regulatory|fair lending|cra officer)\b/i],
  ["data-analytics", /\b(data|analytics|business intelligence|\bbi\b|reporting analyst|data scientist|machine learning)\b/i],
  ["technology", /\b(software|developer|engineer|information technology|network|systems administrator|cyber|security analyst|cloud|devops|architect|application|programmer|help ?desk|technical support|digital product|product owner|ux|database)\b/i],
  ["wealth-trust", /\b(trust|wealth|private client|private bank|financial advisor|investment|portfolio manager|fiduciary|estate|retirement plan|insurance representative)\b/i],
  ["commercial-banking", /\b(commercial|business banker|business banking|treasury management|middle market|relationship manager|cash management|small business|corporate banking|sba)\b/i],
  ["lending-credit", /\b(loan|lending|mortgage|underwrit|credit analyst|credit officer|originator|mlo|collections?|recovery|servicing|closer|processor|financial assistance)\b/i],
  ["finance-accounting", /\b(accountant|accounting|controller|finance|financial analyst|treasury analyst|tax|payroll|accounts payable|fp&a|cfo)\b/i],
  ["leadership-admin", /\b(credit union manager|general manager|strategy|videographer|designer|writer|content|brand|events?|chief|president|executive|director|human resources|\bhr\b|talent|recruit|marketing|communications|facilities|administrative assistant|legal|counsel|paralegal|project manager|training)\b/i],
  ["operations", /\b(operations|deposit|wire|ach|card services|payments?|back office|call center|contact center|member care|member services? center|reconciliation|item processing|clerk)\b/i],
  ["branch-retail", /\b(teller|banker|branch|member service|financial service representative|universal|personal banker|relationship banker|customer service|financial center|financial solutions guide|member advocate)\b/i],
];
export function categorize(title, text = "") {
  const t = String(title || "");
  if (/\bIT\b/.test(t)) return "technology";
  for (const [cat, re] of CATEGORY_RULES) if (re.test(t)) return cat;
  const head = String(text || "").slice(0, 600);
  for (const [cat, re] of CATEGORY_RULES) if (re.test(head)) return cat;
  return "operations";
}

export function employmentType(title, hint = "") {
  const s = `${title} ${hint}`;
  if (/\bintern(ship)?\b|co-?op\b/i.test(s)) return "internship";
  if (/\bcontract(or)?\b|temporary|\btemp\b/i.test(s)) return "contract";
  if (/part[- ]?time|\bpt\b|\b(1\/2|1\/4|3\/4) time\b|\d+ hours\b/i.test(s) && !/full[- ]?time/i.test(s)) return "part-time";
  return "full-time";
}

export function workMode(title, text = "", hint = "") {
  const s = `${title} ${hint}`;
  if (/hybrid/i.test(s)) return "hybrid";
  if (/\bremote\b|telecommute|work from home/i.test(s)) return "remote";
  const head = String(text || "").slice(0, 1500);
  if (/\bhybrid\b/i.test(head)) return "hybrid";
  if (/\b(fully remote|100% remote|remote position|this (role|position) is remote)\b/i.test(head)) return "remote";
  return "onsite";
}

// Finds a posted pay range in the text. Hourly figures are turned into yearly (2,080 hours).
export function parsePay(text) {
  const s = String(text || "").replace(/–|—/g, "-");
  const near = /(pay|salary|compensation|wage|rate|range|hiring|base)/i;
  const re = /\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(k)?\s*(?:usd)?\s*(?:-|to|–)\s*\$?\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(k)?(\s*(?:\/|per|an|a)\s*(?:hour|hr|year|yr|annually))?/gi;
  let m;
  while ((m = re.exec(s))) {
    const ctx = s.slice(Math.max(0, m.index - 80), m.index + m[0].length + 20);
    if (!near.test(ctx)) continue;
    let lo = Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1);
    let hi = Number(m[3].replace(/,/g, "")) * (m[4] || m[2] ? 1000 : 1);
    if (!(lo > 0 && hi >= lo)) continue;
    const hourly = /hour|hr/i.test(m[5] || "") || hi < 300;
    if (hourly) { lo = Math.round(lo * 2080); hi = Math.round(hi * 2080); }
    if (lo < 15000 || hi > 2000000) continue;
    return { min: Math.round(lo), max: Math.round(hi) };
  }
  // A single posted rate: "Pay: $21.00, flexible based on experience"
  const one = s.match(/(?:pay|rate|wage)\s*(?:rate)?\s*:?\s*\$\s?(\d+(?:\.\d{1,2})?)\s*(?:\/|per|an)?\s*(?:hour|hr)?/i);
  if (one) {
    const v = Number(one[1]);
    if (v >= 10 && v < 300) return { min: Math.round(v * 2080), max: null };
  }
  return { min: null, max: null };
}

// "Posted Today" / "Posted Yesterday" / "Posted 3 Days Ago" / "Posted 30+ Days Ago" → days, or null.
export function workdayAge(s) {
  const t = String(s || "").toLowerCase();
  if (t.includes("today")) return 0;
  if (t.includes("yesterday")) return 1;
  const m = t.match(/(\d+)(\+)?\s*days?/);
  if (!m) return null;
  return m[2] ? Number(m[1]) + 1 : Number(m[1]);
}

const money = (n) => "$" + Math.round(n / 1000) + "k";
// A short summary in BankJobz's own words, built from the facts of the posting. Never copies the employer's text.
export function writeSummary(j) {
  const kind = { "part-time": "Part-time", internship: "Internship", contract: "Contract", "full-time": "Full-time" }[j.employment_type];
  const where = j.location === "Remote" ? "remote" : j.work_mode === "remote" ? `remote, based in ${j.location}`
    : j.work_mode === "hybrid" ? `hybrid in ${j.location}` : `on-site in ${j.location}`;
  const area = {
    "branch-retail": "branch and member service", "lending-credit": "lending and credit", "commercial-banking": "commercial banking",
    operations: "operations", "risk-compliance": "risk and compliance", "finance-accounting": "finance and accounting",
    "wealth-trust": "wealth and trust", technology: "technology", "data-analytics": "data and analytics", "leadership-admin": "leadership and support",
  }[j.category];
  const pay = j.salary_min && j.salary_max ? ` Posted pay ${money(j.salary_min)}–${money(j.salary_max)} a year.`
    : j.salary_min ? ` Posted pay from ${money(j.salary_min)} a year.` : "";
  return `${kind} ${area} role at ${j.company}, ${where}.${pay} Read the full description and apply on ${j.company}'s own careers site.`;
}

// ---------------------------------------------------------------- fetching
async function getJson(fetchImpl, url, opts = {}, timeoutMs = 8000) {
  const res = await fetchImpl(url, {
    ...opts,
    headers: { "user-agent": UA, accept: "application/json", ...(opts.body ? { "content-type": "application/json" } : {}), ...(opts.headers || {}) },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}
async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]).catch(() => null); }
  }));
  return out;
}

// Each reader returns { jobs: [{ url, apply_url, title, location, posted_at, text, type_hint, mode_hint, pay }], complete }
// `complete` means the list is the board's full set of openings, so anything missing from it has closed.
const READERS = {
  async workday(s, fetchImpl, deadline, known) {
    const host = `https://${s.tenant}.${s.wd}.myworkdayjobs.com`;
    const api = `${host}/wday/cxs/${s.tenant}/${s.site}`;
    const picked = [];
    let total = 0, fetched = 0, skippedOld = 0;
    for (let offset = 0; offset < 100 && picked.length < (s.max || 25) && Date.now() < deadline; offset += 20) {
      const page = await getJson(fetchImpl, `${api}/jobs`, {
        method: "POST", body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText: "" }),
      });
      total = page.total ?? total;
      const posts = page.jobPostings || [];
      fetched += posts.length;
      for (const p of posts) {
        const age = workdayAge(p.postedOn);
        if (!p.externalPath || FOREIGN.test(p.locationsText || "")) continue;
        const url = `${host}/en-US/${s.site}${p.externalPath}`;
        if ((age === null || age > MAX_AGE_DAYS) && !known.has(url)) { skippedOld++; continue; }
        picked.push({ p, age });
      }
      if (posts.length < 20 || fetched >= total) break;
    }
    const chosen = picked.slice(0, s.max || 25);
    const details = await mapLimit(chosen, DETAIL_CONCURRENCY, async ({ p }) =>
      Date.now() < deadline ? (await getJson(fetchImpl, `${api}${p.externalPath}`)).jobPostingInfo : null);
    const jobs = chosen.map(({ p, age }, k) => {
      const d = details[k] || {};
      // Always the board's own address for the posting, so the same opening keeps the same listing.
      const url = `${host}/en-US/${s.site}${p.externalPath}`;
      return {
        url, apply_url: url, title: d.title || p.title,
        location: d.location || p.locationsText,
        posted_at: d.startDate ? new Date(d.startDate) : new Date(Date.now() - (age ?? MAX_AGE_DAYS + 1) * 864e5),
        text: htmlToText(d.jobDescription || ""), type_hint: d.timeType || "", mode_hint: d.remoteType || "",
      };
    });
    return { jobs, complete: total > 0 && fetched >= total && chosen.length === picked.length && skippedOld === 0 };
  },

  async greenhouse(s, fetchImpl) {
    const data = await getJson(fetchImpl, `https://boards-api.greenhouse.io/v1/boards/${s.board}/jobs?content=true`);
    const jobs = (data.jobs || []).map((j) => ({
      url: j.absolute_url, apply_url: j.absolute_url, title: decodeEntities(j.title),
      location: j.location?.name || "", posted_at: new Date(j.first_published || j.updated_at || Date.now()),
      text: htmlToText(j.content || ""),
    }));
    return { jobs, complete: true };
  },

  async lever(s, fetchImpl) {
    const data = await getJson(fetchImpl, `https://api.lever.co/v0/postings/${s.board}?mode=json`);
    const jobs = (Array.isArray(data) ? data : []).map((j) => {
      const r = j.salaryRange;
      const yearly = r && r.min ? (/hour/i.test(r.interval || "") ? 2080 : 1) : 0;
      return {
        url: j.hostedUrl, apply_url: j.applyUrl || j.hostedUrl, title: j.text,
        location: j.categories?.location || "", posted_at: new Date(j.createdAt || Date.now()),
        text: [j.descriptionPlain, ...(j.lists || []).map((l) => `${l.text}\n${htmlToText(l.content)}`), j.additionalPlain].filter(Boolean).join("\n\n"),
        type_hint: j.categories?.commitment || "", mode_hint: j.workplaceType || "",
        pay: yearly ? { min: Math.round(r.min * yearly), max: r.max ? Math.round(r.max * yearly) : null } : null,
      };
    });
    return { jobs, complete: true };
  },

  async smartrecruiters(s, fetchImpl, deadline) {
    const data = await getJson(fetchImpl, `https://api.smartrecruiters.com/v1/companies/${s.board}/postings?limit=100`);
    const list = data.content || [];
    const details = await mapLimit(list, DETAIL_CONCURRENCY, async (p) =>
      Date.now() < deadline ? getJson(fetchImpl, `https://api.smartrecruiters.com/v1/companies/${s.board}/postings/${p.id}`) : null);
    const jobs = list.map((p, k) => {
      const d = details[k] || {};
      const sec = d.jobAd?.sections || {};
      const loc = p.location || {};
      const url = `https://jobs.smartrecruiters.com/${s.board}/${p.id}`;
      return {
        url, apply_url: d.applyUrl || url, title: p.name,
        location: loc.remote ? "Remote" : [loc.city, loc.region].filter(Boolean).join(", "),
        posted_at: new Date(p.releasedDate || Date.now()),
        text: ["jobDescription", "qualifications", "additionalInformation"].map((k2) => htmlToText(sec[k2]?.text || "")).filter(Boolean).join("\n\n"),
        type_hint: p.typeOfEmployment?.label || "", mode_hint: loc.remote ? "remote" : loc.hybrid ? "hybrid" : "",
      };
    });
    return { jobs, complete: (data.totalFound ?? list.length) <= list.length };
  },

  async ashby(s, fetchImpl) {
    const data = await getJson(fetchImpl, `https://api.ashbyhq.com/posting-api/job-board/${s.board}?includeCompensation=true`);
    const jobs = (data.jobs || []).filter((j) => j.isListed !== false).map((j) => ({
      url: j.jobUrl, apply_url: j.applyUrl || j.jobUrl, title: j.title,
      location: j.isRemote && !j.location ? "Remote" : j.location || "",
      posted_at: new Date(j.publishedAt || Date.now()),
      text: j.descriptionPlain || htmlToText(j.descriptionHtml || ""),
      type_hint: j.employmentType || "", mode_hint: j.workplaceType || (j.isRemote ? "remote" : ""),
      pay_text: j.compensation?.compensationTierSummary || "",
    }));
    return { jobs, complete: true };
  },
};

// Turns one reader item into a row for the jobs table, or null if it doesn't belong on the board.
export function toListing(s, item, known = new Set()) {
  const title = decodeEntities(String(item.title || "")).replace(/\s+/g, " ").trim().slice(0, 200);
  if (!title || !item.url || isAggregatorUrl(item.url)) return null;
  if (FOREIGN.test(item.location || "")) return null;
  const location = normalizeLocation(item.location) || (/remote/i.test(item.mode_hint || "") ? "Remote" : "");
  if (!location) return null;
  const posted = item.posted_at instanceof Date && !isNaN(item.posted_at) ? item.posted_at : new Date();
  // New listings must be recent. One already on the board stays as long as the employer keeps it open.
  if (Date.now() - posted.getTime() > MAX_AGE_DAYS * 864e5 && !known.has(item.url)) return null;
  const text = String(item.text || "").slice(0, 20000);
  const pay = item.pay?.min ? item.pay : parsePay(`${item.pay_text ? `Pay range: ${item.pay_text}` : ""}\n${text}`);
  const employment_type = employmentType(title, item.type_hint);
  const row = {
    title, company: s.company, institution_type: s.type, location,
    work_mode: location === "Remote" ? "remote" : workMode(title, text, item.mode_hint),
    employment_type, category: categorize(title, text),
    salary_min: pay.min, salary_max: pay.max && pay.max >= (pay.min || 0) ? pay.max : null,
    source_url: item.url, apply_url: item.apply_url || item.url,
    source_name: `${s.company} careers`, import_source: sourceKey(s),
    posted_at: posted > new Date() ? new Date() : posted,
    entry_level: isEntryLevel(title, employment_type),
    ...detectBankingBackground(text),
    source_text: text.slice(0, 6000),
  };
  row.summary = writeSummary(row);
  return row;
}

// ---------------------------------------------------------------- running
async function importSource(sql, s, fetchImpl, deadline) {
  const key = sourceKey(s);
  const known = new Set((await sql`SELECT source_url FROM jobs WHERE import_source = ${key} AND status = 'open'`).map((r) => r.source_url));
  const { jobs, complete } = await READERS[s.ats](s, fetchImpl, deadline, known);
  const rows = [];
  const seen = new Set();
  for (const item of jobs) {
    const row = toListing(s, item, known);
    if (!row || seen.has(row.source_url)) continue;
    seen.add(row.source_url);
    rows.push(row);
  }
  const institutionId = await findInstitutionId(sql, s.company);
  let added = 0, renewed = 0;
  for (const r of rows) {
    const [res] = await sql`
      INSERT INTO jobs (title, company, institution_type, location, work_mode, employment_type, category, salary_min, salary_max,
                        summary, apply_url, source_name, source_url, import_source, source_text, core_systems, licenses, entry_level,
                        institution_id, status, posted_at, last_checked_at, expires_at)
      VALUES (${r.title}, ${r.company}, ${r.institution_type}, ${r.location}, ${r.work_mode}, ${r.employment_type}, ${r.category},
              ${r.salary_min}, ${r.salary_max}, ${r.summary}, ${r.apply_url}, ${r.source_name}, ${r.source_url}, ${r.import_source},
              ${r.source_text}, ${r.core_systems}, ${r.licenses}, ${r.entry_level}, ${institutionId}, 'open', ${r.posted_at}, now(),
              now() + make_interval(days => ${LISTING_DAYS}))
      ON CONFLICT (source_url) DO UPDATE SET
        title = EXCLUDED.title, location = EXCLUDED.location, work_mode = EXCLUDED.work_mode,
        employment_type = EXCLUDED.employment_type, salary_min = EXCLUDED.salary_min, salary_max = EXCLUDED.salary_max,
        apply_url = EXCLUDED.apply_url, source_text = EXCLUDED.source_text, import_source = EXCLUDED.import_source,
        summary = CASE WHEN jobs.summary_by_ai THEN jobs.summary ELSE EXCLUDED.summary END,
        institution_id = COALESCE(jobs.institution_id, EXCLUDED.institution_id),
        last_checked_at = now(), expires_at = GREATEST(jobs.expires_at, EXCLUDED.expires_at), updated_at = now(),
        status = CASE WHEN jobs.status = 'closed' AND jobs.closed_by IN ('admin', 'claimed') THEN jobs.status ELSE 'open' END,
        closed_by = CASE WHEN jobs.status = 'closed' AND jobs.closed_by IN ('admin', 'claimed') THEN jobs.closed_by ELSE NULL END
      WHERE jobs.employer_id IS NULL
      RETURNING (xmax = 0) AS inserted`;
    if (res?.inserted) added++; else if (res) renewed++;
  }
  // The full list came back: anything from this board that isn't on it any more has closed.
  let closed = 0;
  if (complete) {
    const urls = rows.map((r) => r.source_url);
    const gone = await sql`
      UPDATE jobs SET status = 'closed', closed_by = 'import', updated_at = now()
      WHERE import_source = ${key} AND employer_id IS NULL AND status = 'open' AND NOT (source_url = ANY(${urls}::text[]))
      RETURNING id`;
    closed = gone.length;
  }
  return { found: jobs.length, listed: rows.length, added, renewed, closed, complete };
}

// With AI on, rewrites the fact-based summaries of new listings as two plain sentences about the work itself.
const SUMMARY_SYSTEM = `You write two-sentence summaries of bank and credit union job postings for a job board.
Write in your own words: never copy phrases from the posting. Say what the person does day to day and what the role needs.
Plain text, no lists, no headings, under 60 words. Never invent pay, schedules or benefits that aren't in the posting.`;
export async function aiSummaries(sql, deadline, limit = 8) {
  if (!aiEnabled()) return 0;
  const perDay = Number(process.env.AI_IMPORT_DAILY || 150);
  const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM jobs WHERE summary_by_ai AND summary_at > now() - interval '24 hours'`;
  const rows = await sql`SELECT id, title, company, location, salary_min, salary_max, source_text FROM jobs
                         WHERE import_source IS NOT NULL AND NOT summary_by_ai AND status = 'open' AND length(source_text) > 60
                         ORDER BY posted_at DESC LIMIT ${Math.max(0, Math.min(limit, perDay - n))}`;
  let done = 0;
  for (const j of rows) {
    if (Date.now() > deadline - 9000) break;
    try {
      const text = await askClaude({ system: SUMMARY_SYSTEM, maxTokens: 200,
        user: `Job: ${j.title} at ${j.company}, ${j.location}\n\nPosting:\n${j.source_text.slice(0, 5000)}` });
      const clean = text.replace(/\s+/g, " ").trim().slice(0, 600);
      if (clean.length < 40) continue;
      const pay = j.salary_min && j.salary_max ? ` Posted pay ${money(j.salary_min)}–${money(j.salary_max)} a year.` : "";
      await sql`UPDATE jobs SET summary = ${clean + pay}, summary_by_ai = true, summary_at = now() WHERE id = ${j.id}`;
      done++;
    } catch { break; }
  }
  return done;
}

// Imports from every source that hasn't run in the last `everyHours`, oldest first, until the time budget is used.
export async function runImport({ budgetMs = 22000, reserveMs = 6000, everyHours = 20, sources, fetchImpl, only } = {}) {
  // Tests swap in stand-in boards here. Production always reads the real list with the real fetch.
  sources ||= globalThis.__bankjobzImportSources || JOB_SOURCES;
  fetchImpl ||= globalThis.__bankjobzImportFetch || globalThis.fetch;
  const sql = db();
  const started = Date.now(), deadline = started + budgetMs;
  const state = new Map((await sql`SELECT key, last_run_at FROM job_import_sources`).map((r) => [r.key, r.last_run_at]));
  const due = sources
    .filter((s) => (only ? only.includes(sourceKey(s)) : true))
    .filter((s) => only || !state.get(sourceKey(s)) || Date.now() - new Date(state.get(sourceKey(s))).getTime() > everyHours * 36e5)
    .sort((a, b) => (new Date(state.get(sourceKey(a)) || 0)) - (new Date(state.get(sourceKey(b)) || 0)));
  const results = [];
  for (const s of due) {
    // Leave room to finish: don't start a source with too little time left.
    if (Date.now() > deadline - reserveMs) break;
    const key = sourceKey(s);
    let r;
    try {
      r = await importSource(sql, s, fetchImpl, deadline - 2000);
      await sql`INSERT INTO job_import_sources (key, company, last_run_at, last_ok_at, last_error, found, listed, added, closed)
                VALUES (${key}, ${s.company}, now(), now(), NULL, ${r.found}, ${r.listed}, ${r.added}, ${r.closed})
                ON CONFLICT (key) DO UPDATE SET company = EXCLUDED.company, last_run_at = now(), last_ok_at = now(), last_error = NULL,
                  found = EXCLUDED.found, listed = EXCLUDED.listed, added = EXCLUDED.added, closed = EXCLUDED.closed`;
    } catch (err) {
      r = { error: String(err.message || err).slice(0, 300) };
      await sql`INSERT INTO job_import_sources (key, company, last_run_at, last_error) VALUES (${key}, ${s.company}, now(), ${r.error})
                ON CONFLICT (key) DO UPDATE SET company = EXCLUDED.company, last_run_at = now(), last_error = EXCLUDED.last_error`;
    }
    results.push({ key, company: s.company, ...r });
  }
  const sum = (k) => results.reduce((a, r) => a + (r[k] || 0), 0);
  const summaries = await aiSummaries(sql, deadline).catch(() => 0);
  return { summaries,
    sources_run: results.length, sources_due: due.length, added: sum("added"), renewed: sum("renewed"), closed: sum("closed"),
    errors: results.filter((r) => r.error).length, ms: Date.now() - started, results,
  };
}

// The admin console's view of each source: when it last ran, what it found, and any error.
export async function importStatus() {
  const sql = db();
  const JOB_SOURCES_NOW = globalThis.__bankjobzImportSources || JOB_SOURCES;
  const rows = await sql`SELECT * FROM job_import_sources`;
  const live = await sql`SELECT import_source, COUNT(*)::int AS n FROM jobs
                         WHERE import_source IS NOT NULL AND status = 'open' AND expires_at > now() GROUP BY 1`;
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const liveBy = new Map(live.map((r) => [r.import_source, r.n]));
  return JOB_SOURCES_NOW.map((s) => {
    const k = sourceKey(s), r = byKey.get(k) || {};
    return { key: k, company: s.company, ats: s.ats, live: liveBy.get(k) || 0, last_run_at: r.last_run_at || null,
             last_ok_at: r.last_ok_at || null, last_error: r.last_error || null, found: r.found ?? null, added: r.added ?? null };
  });
}
