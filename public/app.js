(() => {
  "use strict";

  // The hiring plan's prices, from /api/plan (read from Stripe, which is what actually charges).
  // These defaults show only until it loads, or if billing isn't set up yet.
  let PLAN = { base_cents: 9900, base_limit: 5, plus_cents: 15999, plus_limit: 10, extra_cents: null, yearly: null };
  // What `n` active postings cost per billing period under a plan's tiers (monthly by default).
  const planCost = (n, T = PLAN) => n <= T.base_limit ? T.base_cents
    : n <= T.plus_limit || !T.extra_cents ? T.plus_cents
    : T.plus_cents + T.extra_cents * (n - T.plus_limit);
  const perUnit = (interval) => (interval === "year" ? "/yr" : "/mo");
  const perWord = (interval) => (interval === "year" ? "year" : "month");

  const CATEGORIES = {
    "branch-retail": "Branch & retail",
    "lending-credit": "Lending & credit",
    "commercial-banking": "Commercial banking",
    "operations": "Operations",
    "risk-compliance": "Risk & compliance",
    "finance-accounting": "Finance & accounting",
    "wealth-trust": "Wealth & trust",
    "technology": "Technology & IT",
    "data-analytics": "Data & analytics",
    "leadership-admin": "Leadership & support",
  };
  const CATEGORY_BLURB = {
    "branch-retail": "Tellers, member service reps, personal bankers and branch managers.",
    "lending-credit": "Loan officers, underwriters, processors and mortgage teams.",
    "commercial-banking": "Relationship managers, treasury management and business banking.",
    "operations": "Deposit operations, payments, card services and collections.",
    "risk-compliance": "BSA/AML, compliance, audit, fraud and enterprise risk.",
    "finance-accounting": "Accounting, treasury, financial reporting and planning.",
    "wealth-trust": "Financial advisors, trust officers and investment services.",
    "technology": "Software, infrastructure, cybersecurity and IT support.",
    "data-analytics": "Data engineering, reporting, BI and data architecture.",
    "leadership-admin": "Executives, HR, marketing, facilities and administration.",
  };
  const MODES = { onsite: "On-site", hybrid: "Hybrid", remote: "Remote" };
  const EMPLOYMENT = { "full-time": "Full-time", "part-time": "Part-time", contract: "Contract", internship: "Internship" };
  const INST = { bank: "Bank", "credit-union": "Credit union", fintech: "Fintech", other: "Other" };
  // Mirrors netlify/lib/banking.mjs — the ids must match.
  const CORE_SYSTEMS = {
    "jack-henry-silverlake": "Jack Henry SilverLake", "jack-henry-cif2020": "Jack Henry CIF 20/20",
    "symitar-episys": "Symitar Episys", "fiserv-dna": "Fiserv DNA", "fiserv-premier": "Fiserv Premier",
    "fiserv-signature": "Fiserv Signature", "fis-horizon": "FIS Horizon", "fis-ibs": "FIS IBS",
    "corelation-keystone": "Corelation KeyStone", "csi-nupoint": "CSI NuPoint",
    "finastra-phoenix": "Finastra Phoenix", "temenos-transact": "Temenos Transact",
  };
  const LICENSES = {
    "nmls": "NMLS (MLO)", "crcm": "CRCM", "cams": "CAMS", "cfe": "CFE", "ctfa": "CTFA", "cfa": "CFA",
    "cpa": "CPA", "aap": "AAP", "sie": "SIE", "series-6": "Series 6", "series-7": "Series 7",
    "series-63": "Series 63", "series-65": "Series 65/66",
  };
  // NMLS Consumer Access record for an individual (employers can always check it themselves).
  const nmlsUrl = (id) => `https://www.nmlsconsumeraccess.org/EntityDetails.aspx/INDIVIDUAL/${encodeURIComponent(id)}`;
  const nmlsBadge = (id, status, { link = true } = {}) => status === "verified"
    ? `<span class="tag nmls-ok" title="Checked by BankJobz against the public NMLS record">✓ NMLS verified</span>${link && id ? ` <a href="${nmlsUrl(id)}" target="_blank" rel="noopener">#${esc(id)} ↗</a>` : ""}`
    : id && link ? `<span class="tag">NMLS #${esc(id)}</span> <a href="${nmlsUrl(id)}" target="_blank" rel="noopener">check on NMLS ↗</a>` : "";
  const STAGES = { new: "New", reviewing: "Reviewing", interview: "Interview", offer: "Offer", hired: "Hired", rejected: "Not a fit" };

  const state = { jobs: [], loaded: false, demo: false, filters: { q: "", category: "", institution_type: "", work_mode: "", core_system: "", license: "", level: "" }, appFilter: "" };
  const blankFilters = (extra = {}) => ({ q: "", category: "", institution_type: "", work_mode: "", core_system: "", license: "", level: "", ...extra });
  // Early careers. "entry" = roles for new graduates (not internships); "internship" = internships.
  const LEVELS = { entry: "Entry level · new grads", internship: "Internships" };
  const isInternship = (j) => j.employment_type === "internship";
  const isEntry = (j) => !!j.entry_level && !isInternship(j);
  const view = document.getElementById("view");

  // ---------- helpers ----------
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => "$" + Math.round(n / 1000) + "k";
  const salary = (j) => {
    if (j.salary_min && j.salary_max) return `${money(j.salary_min)}–${money(j.salary_max)}`;
    if (j.salary_min) return `${money(j.salary_min)}+`;
    if (j.salary_max) return `up to ${money(j.salary_max)}`;
    return "";
  };
  const jobCode = (id) => "BSK-" + String(id).padStart(4, "0");
  const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");
  // $99 for whole dollars, $159.99 otherwise.
  const fmtMoney = (cents) => {
    const d = (cents || 0) / 100;
    return "$" + (Number.isInteger(d) ? d.toLocaleString() : d.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  };
  // The plan in one sentence, and as a small price ladder.
  const planSentence = () => `${fmtMoney(PLAN.base_cents)} a month covers up to ${PLAN.base_limit} live postings; up to ${PLAN.plus_limit} is ${fmtMoney(PLAN.plus_cents)}${PLAN.extra_cents ? `, and each one past ${PLAN.plus_limit} adds ${fmtMoney(PLAN.extra_cents)}` : ""}.`;
  const planLadder = (activeCount = null, T = PLAN) => {
    const unit = perUnit(T.interval);
    const rows = [
      [`Up to ${T.base_limit} postings`, T.base_cents, (n) => n <= T.base_limit],
      [`${T.base_limit + 1}–${T.plus_limit} postings`, T.plus_cents, (n) => n > T.base_limit && n <= T.plus_limit],
    ];
    const extra = T.extra_cents ? `<li${activeCount > T.plus_limit ? ' class="on"' : ""}><span>Each posting over ${T.plus_limit}</span><b>+${fmtMoney(T.extra_cents)}</b></li>` : "";
    return `<ul class="ladder">${rows.map(([label, cents, here]) => `<li${activeCount != null && here(Math.max(1, activeCount)) ? ' class="on"' : ""}><span>${label}</span><b>${fmtMoney(cents)}<small>${unit}</small></b></li>`).join("")}${extra}</ul>`;
  };
  // "Yearly: $990 (2 months free)" when a yearly price exists.
  const yearlyNote = () => PLAN.yearly ? ` Or pay yearly: ${fmtMoney(PLAN.yearly.base_cents)} a year for up to ${PLAN.yearly.base_limit}, two months free.` : "";
  async function loadPlan() {
    try { const p = await api("/api/plan"); if (p.configured) PLAN = p; } catch { /* keep the defaults */ }
  }
  const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
  // Real, shareable URLs on the live site; hash links in the preview, which has no server.
  const jobHref = (id) => (state.demo ? `#job-${id}` : `/jobs/${id}`);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* storage unavailable */ } },
  };
  const key = () => store.get("bankstack.key");
  const adminKey = () => store.get("bankstack.admin");
  const ckey = () => store.get("bankjobz.ck");

  async function api(path, opts = {}) {
    const isForm = typeof FormData !== "undefined" && opts.body instanceof FormData;
    const headers = { ...(isForm ? {} : { "content-type": "application/json" }), ...(opts.headers || {}) };
    if (opts.auth && key()) headers.authorization = "Bearer " + key();
    if (opts.admin && adminKey()) headers.authorization = "Bearer " + adminKey();
    if (opts.cauth && ckey()) headers.authorization = "Bearer " + ckey();
    const res = await fetch(path, { ...opts, headers });
    const type = res.headers.get("content-type") || "";
    if (!type.includes("application/json")) {
      throw Object.assign(new Error(res.ok ? "The server sent an unexpected reply. Refresh and try again."
        : `The server hit a problem (error ${res.status}). Try again in a minute.`), { status: res.status });
    }
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.error || "Something went wrong. Try again."), { status: res.status });
    return data;
  }

  function showMsg(el, text, isError) {
    el.hidden = false;
    el.className = "msg" + (isError ? " error" : "");
    el.textContent = text;
  }

  function flash(text, isError) {
    const el = document.getElementById("flash");
    el.querySelector(".msg").className = "msg" + (isError ? " error" : "");
    el.querySelector(".msg").textContent = text;
    el.hidden = false;
  }

  // Hidden from people, irresistible to bots. Anything typed here makes the server drop the submission.
  const honeypot = `<div class="hp" aria-hidden="true"><label>Company website<input name="company_website" tabindex="-1" autocomplete="off"></label></div>`;

  // ---------- data ----------
  // The first load takes the CDN-cached list (fast on a cold start); later reloads, after posting or
  // editing, ask for a fresh one so a change shows at once.
  async function loadJobs({ cached = false } = {}) {
    try {
      const data = await api(cached ? "/api/jobs" : `/api/jobs?fresh=${Date.now()}`);
      state.jobs = data.jobs;
      state.ai = !!data.ai;
      state.demo = false;
    } catch {
      const res = await fetch("seed-jobs.json");
      const seed = await res.json();
      // The preview tags early-career roles by title, the same rule the server uses for sourced listings.
      const yes = /(\bintern(ship)?s?\b|trainee|apprentice|entry[- ]level|new grad|graduate|junior|\bjr\b|rotational|teller|universal banker|member service|customer service|personal banker|deposit servicer|loan servicing|hire ahead|staff accountant|\bassociate\b|\b(analyst|specialist|representative|banker|clerk|processor|technician) i\b)/i;
      const no = /(senior|\bsr\b|lead|manager|director|vice president|\bvp\b|\bavp\b|head of|principal|chief|controller|officer|\bii\b|\biii\b)/i;
      state.jobs = seed.map((j, i) => ({ ...j, id: i + 1, apply_url: j.source_url, direct: false,
        core_systems: j.core_systems || [], licenses: j.licenses || [],
        entry_level: j.employment_type === "internship" || (yes.test(j.title) && !no.test(j.title)) }));
      state.demo = true;
    }
    document.getElementById("demo-banner").hidden = !state.demo;
    // The directory is served by the live site's functions; the static preview has no /banks.
    const banksLink = document.getElementById("nav-banks");
    if (banksLink) banksLink.hidden = state.demo;
  }

  function filtered() {
    const f = state.filters;
    const q = f.q.trim().toLowerCase();
    return state.jobs.filter((j) =>
      (!f.category || j.category === f.category) &&
      (!f.institution_type || j.institution_type === f.institution_type) &&
      (!f.work_mode || j.work_mode === f.work_mode) &&
      (!f.core_system || (j.core_systems || []).includes(f.core_system)) &&
      (!f.license || (j.licenses || []).includes(f.license)) &&
      (!f.level || (f.level === "internship" ? isInternship(j) : isEntry(j))) &&
      (!q || [j.title, j.company, j.location, j.summary].join(" ").toLowerCase().includes(q)));
  }

  // ---------- guilloché (the engraved line pattern on banknotes) ----------
  function drawGuilloche(canvas, opts = {}) {
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    ctx.lineWidth = 0.7;
    ctx.globalAlpha = opts.alpha ?? 0.13;
    const narrow = w < 700;
    const cx = narrow ? w * 0.9 : w * (opts.x ?? 0.8), cy = h * (opts.y ?? 0.5);
    const R = Math.min(h * (opts.scale ?? 0.62), opts.max ?? 240);
    for (let k = 0; k < 20; k++) {
      ctx.beginPath();
      const phase = (k / 20) * Math.PI * 2;
      for (let t = 0; t <= Math.PI * 2 + 0.01; t += 0.008) {
        const r = R * (0.62 + 0.22 * Math.sin(7 * t + phase) + 0.1 * Math.cos(13 * t));
        const x = cx + r * Math.cos(t), y = cy + r * Math.sin(t);
        t === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = (opts.alpha ?? 0.13) * 0.6;
    for (let k = 0; k < 9; k++) {
      ctx.beginPath();
      for (let x = 0; x <= w; x += 4) {
        const y = h - 18 - k * 3 + 6 * Math.sin(x / 26 + k * 0.7);
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  // ---------- shared pieces ----------
  // BankJobz Promise badges (see /api/jobs): checked against the employer's own page, or an
  // employer that answers its applicants.
  const promiseTags = (j) => (j.checked_recently ? '<span class="tag promise" title="BankJobz re-checked this posting on the employer\'s own site in the last day">✓ Checked open</span>' : "")
    + (j.replies_fast ? '<span class="tag promise" title="This employer answers at least 80% of applicants within 10 days">✓ Replies fast</span>' : "");
  // Home-page background video. Put the file in public/media/ (an MP4, about 10–20 seconds, under ~8 MB)
  // and set its path here, e.g. "/media/hero.mp4". A still poster (first frame, JPG) is optional.
  // Empty means no video: the navy background shows on its own.
  const HERO_VIDEO = "";
  const HERO_POSTER = "";
  function heroVideo() {
    if (!HERO_VIDEO) return "";
    // Skip the download for visitors who ask for less motion or less data.
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches || navigator.connection?.saveData;
    if (calm) return HERO_POSTER ? `<img class="hero-media" src="${HERO_POSTER}" alt="" aria-hidden="true">` : "";
    return `<video class="hero-media" autoplay muted loop playsinline preload="metadata" aria-hidden="true"${HERO_POSTER ? ` poster="${HERO_POSTER}"` : ""}>
      <source src="${HERO_VIDEO}" type="video/mp4"></video>`;
  }
  const firstWord = (s) => String(s || "").trim().split(/\s+/)[0] || "";
  // The BankJobz reply promise, on each applicant still waiting: days waited, and the reply-by date.
  function replyClock(a) {
    if (a.status !== "new" || a.first_response_at) return "";
    const days = Math.floor((Date.now() - Date.parse(a.created_at)) / 864e5);
    const left = 10 - days;
    return `<span class="reply-clock${left <= 2 ? " late" : ""}">${left > 0 ? `Reply within ${left} day${left === 1 ? "" : "s"}` : `Waiting ${days} days`}</span>`;
  }
  function jobRow(j) {
    const pay = salary(j);
    return `<li><a class="job-row" href="${jobHref(j.id)}">
      <div class="job-main">
        <span class="job-title">${esc(j.title)}</span>
        <span class="job-meta">${esc(j.company)} · ${esc(j.location)}</span>
        <span class="tags">
          ${j.direct ? '<span class="tag direct">Direct</span>' : ""}${promiseTags(j)}
          ${isInternship(j) ? '<span class="tag early">Internship</span>' : isEntry(j) ? '<span class="tag early">Entry level</span>' : ""}
          <span class="tag">${esc(CATEGORIES[j.category] || j.category)}</span>
          <span class="tag">${esc(MODES[j.work_mode] || j.work_mode)}</span>
          <span class="tag">${esc(INST[j.institution_type] || j.institution_type)}</span>
        </span>
      </div>
      <div class="job-side">
        <span class="salary${pay ? "" : " none"}">${pay ? esc(pay) : "Pay not listed"}</span>
        <span class="job-id">${jobCode(j.id)}</span>
      </div>
    </a></li>`;
  }

  const options = (map, sel) => Object.entries(map).map(([k, v]) =>
    `<option value="${k}"${k === sel ? " selected" : ""}>${esc(v)}</option>`).join("");

  // ---------- benefits: tick a box, a standard line goes into the description ----------
  // [id, chip label, the line added under "Benefits"]. The description is the only place they're
  // stored, so a box is ticked exactly when its line is in the description.
  const BENEFITS = [
    ["medical", "Medical", "Medical insurance"],
    ["dental", "Dental", "Dental insurance"],
    ["vision", "Vision", "Vision insurance"],
    ["life", "Life insurance", "Life insurance"],
    ["disability", "Disability", "Short- and long-term disability insurance"],
    ["401k", "401(k)", "401(k) retirement plan"],
    ["401k-match", "401(k) match", "Employer match on 401(k) contributions"],
    ["esop", "ESOP", "Employee stock ownership plan (ESOP)"],
    ["pension", "Pension", "Pension plan"],
    ["pto", "Paid time off", "Paid time off"],
    ["holidays", "Paid holidays", "Paid holidays"],
    ["sick", "Sick leave", "Paid sick leave"],
    ["parental", "Parental leave", "Paid parental leave for mothers and fathers"],
    ["hsa", "HSA", "Health savings account (HSA)"],
    ["fsa", "FSA", "Flexible spending account (FSA)"],
    ["eap", "Employee assistance", "Employee assistance program (EAP)"],
    ["tuition", "Tuition reimbursement", "Tuition reimbursement"],
    ["training", "Training & banking school", "Paid training and professional development, including banking school"],
    ["wellness", "Wellness program", "Wellness program"],
    ["perks", "Employee banking perks", "Employee banking perks, such as free checking and loan discounts"],
    ["bonus", "Incentive / bonus", "Incentive or bonus program"],
    ["flex", "Flexible scheduling", "Flexible scheduling"],
  ];
  const COMMON_BENEFITS = ["medical", "dental", "vision", "life", "401k", "401k-match", "pto", "holidays", "sick"];
  const bulletText = (l) => l.replace(/^\s*[-•*]\s+/, "").trim().toLowerCase();
  const isBulletLine = (l) => /^\s*[-•*]\s+/.test(l);
  const hasBenefitLine = (desc, line) => String(desc || "").split("\n").some((l) => isBulletLine(l) && bulletText(l) === line.toLowerCase());

  // Rewrites the description's "Benefits" section to hold exactly these standard lines (plus any
  // lines the employer typed there themselves). Adds the section after the last list if it's
  // missing, and removes it when nothing is left in it.
  function withBenefits(desc, lines) {
    const rows = String(desc || "").replace(/\r/g, "").split("\n");
    const standard = new Set(BENEFITS.map((b) => b[2].toLowerCase()));
    const h = rows.findIndex((l) => /^\s*benefits\s*:?\s*$/i.test(l));
    const bullets = lines.map((l) => "- " + l);
    if (h >= 0) {
      let end = h + 1;
      while (end < rows.length && (isBulletLine(rows[end]) || (!rows[end].trim() && end + 1 < rows.length && isBulletLine(rows[end + 1]) && end === h + 1))) end++;
      const own = rows.slice(h + 1, end).filter((l) => isBulletLine(l) && !standard.has(bulletText(l)));
      const keep = [...bullets, ...own];
      if (keep.length) rows.splice(h, end - h, "Benefits", ...keep);
      else rows.splice(h, end - h);
    } else if (bullets.length) {
      let last = -1;
      rows.forEach((l, i) => { if (isBulletLine(l)) last = i; });
      if (last < 0) rows.push("", "Benefits", ...bullets);
      else rows.splice(last + 1, 0, "", "Benefits", ...bullets, ...(rows[last + 1]?.trim() ? [""] : []));
    }
    return rows.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").trimEnd();
  }

  const benefitBoxes = (prefix) => [...document.querySelectorAll(`input[name="benefit"][data-prefix="${prefix}"]`)];
  const chosenBenefitLines = (prefix) => benefitBoxes(prefix).filter((b) => b.checked)
    .map((b) => BENEFITS.find((x) => x[0] === b.value)[2]);
  function applyBenefits(prefix) {
    const desc = document.getElementById(`${prefix}-desc`);
    if (desc) desc.value = withBenefits(desc.value, chosenBenefitLines(prefix));
  }
  // One set of listeners for every form that has the benefit boxes.
  document.addEventListener("change", (e) => {
    const box = e.target.closest?.('input[name="benefit"]');
    if (box) applyBenefits(box.dataset.prefix);
  });
  document.addEventListener("click", (e) => {
    const btn = e.target.closest?.("[data-benefit-preset]");
    if (!btn) return;
    benefitBoxes(btn.dataset.prefix).forEach((b) => { b.checked = btn.dataset.benefitPreset === "common" ? (b.checked || COMMON_BENEFITS.includes(b.value)) : false; });
    applyBenefits(btn.dataset.prefix);
  });
  // Typing in the description keeps the boxes honest: delete a line and its box unticks.
  document.addEventListener("input", (e) => {
    const desc = e.target.closest?.('textarea[name="description"]');
    if (!desc) return;
    const prefix = desc.id.replace(/-desc$/, "");
    benefitBoxes(prefix).forEach((b) => { b.checked = hasBenefitLine(desc.value, BENEFITS.find((x) => x[0] === b.value)[2]); });
  });

  // Role fields shared by "Post a job", "Edit posting" and the admin's "Add a sourced listing".
  // ---- Pay-transparency check ----
  // States (and a city) whose laws require a pay range in job postings, as of late 2026. General
  // information for a heads-up, not legal advice; thresholds are the employer's headcount.
  const PAY_LAWS = {
    CA: { n: "California", size: "15 or more employees", remote: true },
    CO: { n: "Colorado", size: "any size", benefits: true, remote: true },
    DC: { n: "Washington, D.C.", size: "any size" },
    DE: { n: "Delaware", size: "25 or more employees", benefits: true, from: "2027-09-26" },
    HI: { n: "Hawaii", size: "50 or more employees" },
    IL: { n: "Illinois", size: "15 or more employees", benefits: true },
    MA: { n: "Massachusetts", size: "25 or more employees" },
    MD: { n: "Maryland", size: "any size" },
    MN: { n: "Minnesota", size: "30 or more employees", benefits: true },
    NJ: { n: "New Jersey", size: "10 or more employees", benefits: true },
    NY: { n: "New York", size: "4 or more employees", remote: true },
    VT: { n: "Vermont", size: "5 or more employees" },
    WA: { n: "Washington", size: "15 or more employees", benefits: true, remote: true },
  };
  const PAY_CITIES = [{ re: /\bcleveland\b/i, st: "OH", n: "Cleveland, Ohio", size: "15 or more employees" }];
  const STATE_BY_NAME = Object.fromEntries(Object.entries(PAY_LAWS).map(([k, v]) => [v.n.toLowerCase().replace(/, d\.c\.$/, " dc"), k]));
  function payLawsFor(location) {
    const loc = String(location || "");
    const found = [];
    const add = (code) => { const law = PAY_LAWS[code]; if (law && !found.some((f) => f.code === code) && (!law.from || new Date() >= new Date(law.from))) found.push({ code, ...law }); };
    // "City, ST" (one or several, e.g. "Denver, CO / Austin, TX") names the states; full state names
    // count only when no two-letter code is given ("Washington Township, NJ" isn't Washington state).
    const codes = [...loc.matchAll(/,\s*([A-Z]{2})(?=$|[\s,).;/-])/g)].map((m) => m[1]);
    const lower = loc.toLowerCase();
    if (codes.length) codes.forEach(add);
    else {
      if (/\bwashington,?\s*d\.?\s*c\b|\bdistrict of columbia\b/.test(lower)) add("DC");
      for (const [name, code] of Object.entries(STATE_BY_NAME)) if (code !== "DC" && new RegExp(`\\b${name}\\b`).test(lower) && !(code === "WA" && /washington,?\s*d\.?\s*c/.test(lower))) add(code);
    }
    for (const c of PAY_CITIES) if (c.re.test(loc) && new RegExp(`\\b${c.st}\\b|ohio`, "i").test(loc)) found.push({ code: c.st, n: c.n, size: c.size });
    return found;
  }
  // Returns { level: "warn" | "ok" | "", html } for the posting as it stands.
  function payLawNote({ location, work_mode, salary_min, salary_max, description }) {
    const num = (v) => Number(String(v ?? "").replace(/[^\d.]/g, "")) || 0;
    const hasRange = num(salary_min) > 0 && num(salary_max) > 0;
    const laws = payLawsFor(location);
    const remote = work_mode === "remote";
    const hasBenefits = /(^|\n)\s*benefits\s*\n/i.test(String(description || ""));
    const tail = `<span class="paylaw-fine">General information, not legal advice.</span>`;
    if (!laws.length && !remote) return { level: "", html: "" };
    if (hasRange) {
      const needBen = laws.filter((l) => l.benefits && !hasBenefits);
      const names = laws.map((l) => l.n);
      return { level: needBen.length ? "warn" : "ok", html: `<b>Pay range included</b>${names.length ? `, which ${names.join(" and ")} require${names.length === 1 ? "s" : ""} in job postings` : ""}.${needBen.length ? ` ${needBen.map((l) => l.n).join(" and ")} also ask${needBen.length === 1 ? "s" : ""} for a general description of benefits: tick them in the Benefits step.` : ""} ${tail}` };
    }
    const who = (size) => (size === "any size" ? "employers of any size" : `employers with ${size}`);
    const parts = laws.map((l) => `<b>${esc(l.n)}</b> requires a pay range in job postings for ${esc(who(l.size))}${l.benefits ? ", plus a general description of benefits" : ""}.`);
    if (remote) parts.push(`Remote roles that could be done from ${["CA", "CO", "NY", "WA"].map((c) => PAY_LAWS[c].n).join(", ").replace(/, ([^,]*)$/, " or $1")} are generally covered by those states' laws.`);
    return { level: "warn", html: `${parts.join(" ")} Add both <i>Salary from</i> and <i>Salary to</i> to be safe. ${tail}` };
  }
  function bindPayLaw(prefix, form) {
    const box = document.getElementById(`${prefix}-paylaw`);
    if (!box || !form) return;
    const update = () => {
      const fd = new FormData(form);
      const r = payLawNote({ location: fd.get("location"), work_mode: fd.get("work_mode"), salary_min: fd.get("salary_min"),
        salary_max: fd.get("salary_max"), description: fd.get("description") });
      box.hidden = !r.html;
      box.className = `paylaw${r.level ? " " + r.level : ""}`;
      box.innerHTML = r.html;
    };
    // After other handlers have run (ticking a benefit rewrites the description on the same event).
    const later = () => setTimeout(update, 0);
    form.addEventListener("input", later);
    form.addEventListener("change", later);
    form.addEventListener("click", later);
    update();
  }

  // Work schedule: three big buttons (radio inputs underneath, so the form still sends work_mode).
  const MODE_HINTS = { onsite: "At the branch or office every day", remote: "Works from home", hybrid: "Some days in the office, some at home" };
  function workModePicker(prefix, current) {
    const pick = MODES[current] ? current : "onsite";
    return `<fieldset class="field mode-pick" id="${prefix}-mode" data-value="${pick}">
      <legend>Work schedule</legend>
      <div class="mode-opts">${["onsite", "remote", "hybrid"].map((k) => `
        <label class="mode-opt"><input type="radio" name="work_mode" value="${k}" id="${prefix}-mode-${k}"${k === pick ? " checked" : ""}>
          <span><b>${MODES[k]}</b><small>${MODE_HINTS[k]}</small></span></label>`).join("")}
      </div>
    </fieldset>`;
  }

  // steps: lay the fields out as numbered steps across the page (post and edit forms).
  function roleFields(j = {}, prefix = "p", afterTitle = "", steps = false) {
    const step = (n, title, body) => steps
      ? `<section class="step" aria-labelledby="${prefix}-step-${n}"><h2 class="step-title" id="${prefix}-step-${n}"><span class="step-n">${n}</span>${title}</h2>${body}</section>`
      : body;
    const row = steps ? "row-4" : "row-2";
    return step(1, j.employment_type === "internship" && !j.id ? "The internship" : "The job", `
      <div class="field"><label for="${prefix}-title">Job title</label><input id="${prefix}-title" name="title" required placeholder="Senior Loan Officer" value="${esc(j.title)}"></div>
      ${afterTitle}`)
    + step(2, "Details", `
      ${workModePicker(prefix, j.work_mode)}
      <div class="${steps ? "row-3" : "row-2"}">
        <div class="field"><label for="${prefix}-location">Location</label><input id="${prefix}-location" name="location" required placeholder="Birmingham, AL" value="${esc(j.location)}"></div>
      ${steps ? "" : `</div><div class="row-2">`}
        <div class="field"><label for="${prefix}-cat">Department</label><select id="${prefix}-cat" name="category">${options(CATEGORIES, j.category)}</select></div>
        <div class="field"><label for="${prefix}-emp">Employment</label><select id="${prefix}-emp" name="employment_type" data-entry-box="${prefix}-entry">${options(EMPLOYMENT, j.employment_type)}</select></div>
      </div>
      <div class="${row}">
        <div class="field"><label for="${prefix}-min">Salary from (USD/yr)</label><input id="${prefix}-min" name="salary_min" inputmode="numeric" placeholder="95,000" value="${esc(j.salary_min ?? "")}"></div>
        <div class="field"><label for="${prefix}-max">Salary to (USD/yr)</label><input id="${prefix}-max" name="salary_max" inputmode="numeric" placeholder="125,000" value="${esc(j.salary_max ?? "")}"></div>
        <label class="check-line${steps ? " span-2" : ""}" for="${prefix}-entry"><input type="checkbox" id="${prefix}-entry" name="entry_level"${j.entry_level || j.employment_type === "internship" ? " checked" : ""}>
          <span><b>Good for new college graduates</b>: entry level, no prior banking experience needed. Shown under <i>New grads</i>; internships go under <i>Internships</i> automatically.</span></label>
      </div>
      <p class="paylaw" id="${prefix}-paylaw" aria-live="polite" hidden></p>`)
    + step(3, "Description", `
      <div class="field"><label for="${prefix}-summary">Summary</label><input id="${prefix}-summary" name="summary" maxlength="400" required placeholder="One or two sentences shown in the job list" value="${esc(j.summary)}"></div>
      <div class="field"><label for="${prefix}-desc">Full description</label><textarea id="${prefix}-desc" name="description" rows="${steps ? 14 : 7}" placeholder="Responsibilities and qualifications. Tick benefits below and they're added here.">${esc(j.description)}</textarea></div>`)
    + step(4, "Benefits", `
      <fieldset class="field benefits" data-benefits="${prefix}">
        <legend>${steps ? "" : "Benefits "}<span class="hint-inline">Tick what you offer; each one is added to the description as a standard line.</span></legend>
        <div class="chip-set">${BENEFITS.map(([id, chip, line]) =>
          `<label class="chip-check"><input type="checkbox" name="benefit" value="${id}" data-prefix="${prefix}"${hasBenefitLine(j.description, line) ? " checked" : ""}><span>${esc(chip)}</span></label>`).join("")}</div>
        <div class="cta-row benefit-quick"><button class="linkish" type="button" data-benefit-preset="common" data-prefix="${prefix}">Tick the usual package</button>
          <button class="linkish" type="button" data-benefit-preset="none" data-prefix="${prefix}">Clear all</button></div>
      </fieldset>`)
    + step(5, "Optional extras", `
      <div class="field"><label for="${prefix}-apply">Apply link (optional)</label><input id="${prefix}-apply" name="apply_url" type="url" placeholder="https://your-ats.example/job/123" value="${esc(j.apply_url)}"><span class="hint">Leave blank to collect applications here, with résumés, in your dashboard.</span></div>
      <details class="banking-extra"${(j.core_systems || []).length || (j.licenses || []).length ? " open" : ""}>
        <summary>Banking specifics (optional) — core system &amp; licenses</summary>
        <div class="field"><label>Core banking system this role touches</label>
          <div class="chip-set">${chipChecks("core_systems", CORE_SYSTEMS, j.core_systems)}</div>
          <span class="hint">Candidates with hands-on experience on your core rank higher and can filter straight to you.</span></div>
        <div class="field"><label>Licenses or certifications required or preferred</label>
          <div class="chip-set">${chipChecks("licenses", LICENSES, j.licenses)}</div></div>
      </details>`);
  }

  // A set of checkbox chips for an {id: label} map, with the given ids checked.
  function chipChecks(name, map, checked = []) {
    return Object.entries(map).map(([k, v]) =>
      `<label class="chip-check"><input type="checkbox" name="${name}" value="${k}"${(checked || []).includes(k) ? " checked" : ""}><span>${esc(v)}</span></label>`).join("");
  }

  // ---------- AI writing assistant (shown only when the site has a key configured) ----------
  function aiDraftBox() {
    if (!state.ai || state.demo) return "";
    return `
      <details class="banking-extra ai-box" open>
        <summary>✨ Skip the writing — let AI draft this posting</summary>
        <div class="field" style="margin-top:0.8rem"><label for="ai-notes">Rough notes (optional)</label>
          <textarea id="ai-notes" rows="3" maxlength="2000" placeholder="Shift hours, team size, must-have experience, benefits — fragments are fine."></textarea>
          <span class="hint">The job title above is all it needs. Notes here, or location and pay below, make the draft sharper. Tick benefits further down instead of typing them.</span></div>
        <button class="btn secondary" id="ai-draft" type="button">Draft it</button>
        <div class="msg" id="ai-msg" hidden></div>
        <section class="ai-preview" id="ai-preview" hidden aria-live="polite" aria-label="AI draft">
          <div class="ai-preview-head"><b>Draft</b><span id="ai-status">Writing…</span></div>
          <p class="ai-preview-summary" id="ai-preview-summary"></p>
          <div class="prose rich ai-preview-body" id="ai-preview-body"></div>
          <div class="cta-row" id="ai-actions" hidden>
            <button class="btn" type="button" id="ai-use">Use this draft</button>
            <button class="btn secondary" type="button" id="ai-again">Write another</button>
            <button class="linkish" type="button" id="ai-discard">Discard</button>
          </div>
        </section>
      </details>`;
  }

  // Streamed AI drafts: the server marks a late error with this, and answers in two labelled sections.
  const AI_STREAM_ERROR = "[[BANKJOBZ_ERROR]] ";
  function aiSections(text) {
    const out = {};
    let current = null, buf = [];
    const flush = () => { if (current) out[current] = buf.join("\n").trim(); buf = []; };
    for (const line of String(text).split("\n")) {
      const m = line.match(/^\s*(SUMMARY|DESCRIPTION)\s*:\s*(.*)$/i);
      if (m) { flush(); current = m[1].toUpperCase(); if (m[2]) buf.push(m[2]); }
      else if (current) buf.push(line);
    }
    flush();
    return out;
  }

  // A posting's description as readable HTML: short lines followed by bullets become headings,
  // "- " lines become lists, everything else paragraphs. Everything is escaped first.
  function descHtml(text) {
    const lines = String(text || "").replace(/\r/g, "").split("\n");
    const isBullet = (l) => /^\s*[-•*]\s+/.test(l);
    const nextFilled = (i) => { for (let k = i + 1; k < lines.length; k++) if (lines[k].trim()) return lines[k]; return ""; };
    let html = "", list = [], para = [];
    const endList = () => { if (list.length) { html += `<ul>${list.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`; list = []; } };
    const endPara = () => { if (para.length) { html += `<p>${para.map(esc).join("<br>")}</p>`; para = []; } };
    lines.forEach((raw, i) => {
      const line = raw.trim();
      if (!line) { endList(); endPara(); return; }
      if (isBullet(line)) { endPara(); list.push(line.replace(/^[-•*]\s+/, "")); return; }
      endList();
      const heading = line.length <= 60 && !/[.!?,;]$/.test(line) && (isBullet(nextFilled(i)) || /^(About the role|What you'll do|What you'll bring|Nice to have|Working conditions|Responsibilities|Qualifications|Requirements|Benefits)\b/i.test(line));
      if (heading) { endPara(); html += `<h3>${esc(line.replace(/:$/, ""))}</h3>`; } else para.push(line);
    });
    endList(); endPara();
    return html;
  }

  // The draft streams into a preview right under the button, where it's seen at once. "Use this
  // draft" then puts it in the Summary and Full description fields (with any ticked benefits).
  function bindAiDraft(prefix, extra = () => ({})) {
    const btn = document.getElementById("ai-draft");
    if (!btn) return;
    const $ = (id) => document.getElementById(id);
    const msg = $("ai-msg"), preview = $("ai-preview"), status = $("ai-status");
    const pSummary = $("ai-preview-summary"), pBody = $("ai-preview-body"), actions = $("ai-actions");
    const val = (id) => id === "mode"
      ? (document.querySelector(`input[name="work_mode"][id^="${prefix}-mode-"]:checked`)?.value || "")
      : $(`${prefix}-${id}`)?.value || "";
    let draft = null;

    async function write() {
      if (!val("title").trim()) return showMsg(msg, "Give the role a title first — the assistant builds around it.", true);
      msg.hidden = true;
      draft = null;
      btn.disabled = true;
      btn.textContent = "Writing…";
      preview.hidden = false;
      preview.classList.add("writing");
      actions.hidden = true;
      status.textContent = "Writing… usually 10–20 seconds";
      pSummary.textContent = "";
      pBody.innerHTML = "";
      try {
        // The draft streams back as plain text ("SUMMARY:" then "DESCRIPTION:").
        const headers = { "content-type": "application/json" };
        if (key()) headers.authorization = "Bearer " + key();
        const res = await fetch("/api/ai/posting", { method: "POST", headers, body: JSON.stringify({
          stream: true, title: val("title"), location: val("location"), category: val("cat"),
          work_mode: val("mode"), salary_min: val("min"), salary_max: val("max"),
          notes: $("ai-notes").value, ...extra() }) });
        const type = res.headers.get("content-type") || "";
        if (!res.ok || !type.includes("text/plain")) {
          const data = type.includes("application/json") ? await res.json().catch(() => ({})) : {};
          throw new Error(data.error || `The writing assistant hit a problem (error ${res.status}). Try again in a minute.`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let text = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          text += decoder.decode(value, { stream: true });
          const cut = text.indexOf(AI_STREAM_ERROR);
          if (cut >= 0) throw new Error(text.slice(cut + AI_STREAM_ERROR.length).trim() || "The writing assistant stopped partway. Try again.");
          const parts = aiSections(text);
          if (parts.SUMMARY != null) pSummary.textContent = parts.SUMMARY;
          if (parts.DESCRIPTION != null) { pBody.innerHTML = descHtml(parts.DESCRIPTION); pBody.scrollTop = pBody.scrollHeight; }
        }
        const parts = aiSections(text);
        if (!parts.SUMMARY || !parts.DESCRIPTION) throw new Error("The assistant gave an answer in the wrong shape. Try again.");
        draft = { summary: parts.SUMMARY.slice(0, 400), description: parts.DESCRIPTION };
        pSummary.textContent = draft.summary;
        pBody.innerHTML = descHtml(draft.description);
        pBody.scrollTop = 0;
        const filled = val("summary").trim() || val("desc").trim();
        $("ai-use").textContent = filled ? "Replace the summary and description with this" : "Use this draft";
        status.textContent = "Done. Read it, then use it or write another.";
        actions.hidden = false;
      } catch (err) {
        preview.hidden = true;
        showMsg(msg, err.message === "Failed to fetch" ? "Couldn't reach the writing assistant. Check your connection and try again." : err.message, true);
      }
      preview.classList.remove("writing");
      btn.disabled = false;
      btn.textContent = "Draft it";
    }

    btn.addEventListener("click", write);
    $("ai-again").addEventListener("click", write);
    $("ai-discard").addEventListener("click", () => { preview.hidden = true; draft = null; });
    $("ai-use").addEventListener("click", () => {
      if (!draft) return;
      $(`${prefix}-summary`).value = draft.summary;
      const desc = $(`${prefix}-desc`);
      desc.value = withBenefits(draft.description, chosenBenefitLines(prefix));
      desc.rows = 18;
      preview.hidden = true;
      showMsg(msg, "Added to Summary and Full description below. Check every duty and requirement against the real job before posting.", false);
      desc.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  // ---------- job alerts ----------
  function alertsPanel(preselect = "") {
    return `
      <section class="alerts" aria-labelledby="alerts-title">
        <div>
          <p class="eyebrow">Job alerts</p>
          <h2 id="alerts-title">Get new roles by email, once a week.</h2>
          <p class="source-note">Pick the departments you care about, or leave them all off for everything. One click to unsubscribe.</p>
        </div>
        <form class="form" id="alerts-form" novalidate>
          <fieldset class="chip-set"><legend class="visually-hidden">Departments</legend>
            ${Object.entries(CATEGORIES).map(([k, v]) => `<label class="chip-check"><input type="checkbox" name="categories" value="${k}"${k === preselect ? " checked" : ""}><span>${esc(v)}</span></label>`).join("")}
          </fieldset>
          <div class="inline-form">
            <label class="visually-hidden" for="al-email">Email</label>
            <input id="al-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" required>
            <button class="btn" type="submit">Send me alerts</button>
          </div>
          ${honeypot}
          <div class="msg" id="alerts-msg" hidden></div>
        </form>
      </section>`;
  }

  function bindAlerts() {
    const form = document.getElementById("alerts-form");
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("alerts-msg");
      const fd = new FormData(form);
      const email = String(fd.get("email") || "").trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) return showMsg(msg, "Enter a valid email address.", true);
      if (state.demo) return showMsg(msg, "Preview mode: on the live site this emails you a confirmation link.", false);
      const btn = form.querySelector("button");
      btn.disabled = true;
      try {
        await api("/api/alerts", { method: "POST", body: JSON.stringify({
          email, categories: fd.getAll("categories"), company_website: fd.get("company_website") }) });
        showMsg(msg, `Check ${email} and click the link to confirm.`, false);
      } catch (err) { showMsg(msg, err.message, true); }
      btn.disabled = false;
    });
  }

  // ---------- home ----------
  function viewHome() {
    const jobs = state.jobs;
    const institutions = new Set(jobs.map((j) => j.company)).size;
    const counts = {};
    jobs.forEach((j) => (counts[j.category] = (counts[j.category] || 0) + 1));
    const withPay = jobs.filter((j) => j.salary_min || j.salary_max);
    // Show the board's breadth: prefer one role per department, best-paying first
    const ranked = [...jobs].sort((a, b) => (b.direct - a.direct) || ((b.salary_max || b.salary_min || 0) - (a.salary_max || a.salary_min || 0)));
    const preview = [];
    const seenCats = new Set();
    for (const j of ranked) if (!seenCats.has(j.category)) { preview.push(j); seenCats.add(j.category); if (preview.length === 4) break; }
    for (const j of ranked) { if (preview.length === 4) break; if (!preview.includes(j)) preview.push(j); }

    const ready = state.loaded;
    const n = (v) => (ready ? v : "—");
    view.innerHTML = `
      <section class="home-hero${HERO_VIDEO ? " has-video" : ""}">
        ${heroVideo()}
        <canvas id="guilloche" aria-hidden="true"></canvas>
        <div class="wrap home-hero-grid">
          <div class="home-hero-copy">
            <p class="hero-kicker"><span class="vet-badge">★ Veteran-owned</span><span>Banks · Credit unions · Every department</span></p>
            <h1>The job board for banks and credit unions.</h1>
            <p class="lede">Careers at banks and credit unions only, from tellers and loan officers to compliance, operations, technology and leadership.</p>
            <div class="cta-row">
              <a class="btn btn-lg" href="#jobs">View current positions</a>
              <a class="btn btn-lg secondary" href="#post">Post a job · from ${fmtMoney(PLAN.base_cents)}/mo</a>
            </div>
            <ul class="hero-proof">
              <li>Banks and credit unions only</li>
              <li>Pay shown when it's posted</li>
              <li>Replies within 10 days</li>
            </ul>
          </div>
          <aside class="statement" aria-label="Latest openings">
            <div class="statement-head"><span><i class="live-dot" aria-hidden="true"></i>Latest openings</span><span>${ready ? `${jobs.length} open` : "Loading…"}</span></div>
            <ul>
              ${ready ? preview.map((j) => `<li><a href="${jobHref(j.id)}">
                <span class="st-title">${esc(j.title)}</span>
                <span class="st-meta">${esc(j.company)} · ${esc(j.location)}</span>
                <span class="st-pay">${salary(j) ? esc(salary(j)) : "—"}</span>
              </a></li>`).join("") : `<li class="skel"><span class="skel-line"></span><span class="skel-line short"></span></li>`.repeat(4)}
            </ul>
            <a class="statement-foot" href="#jobs">${ready ? `See all ${jobs.length} positions →` : "See all positions →"}</a>
          </aside>
        </div>
      </section>

      ${earlyCareers(jobs)}

      <section class="figures">
        <div class="wrap figures-grid">
          <div><strong>${n(jobs.length)}</strong><span>open banking jobs</span></div>
          <div><strong>${n(institutions)}</strong><span>banks and credit unions hiring</span></div>
          <div><strong>${n(jobs.filter((j) => j.work_mode !== "onsite").length)}</strong><span>remote or hybrid roles</span></div>
          <div><strong>${n(withPay.length)}</strong><span>listings with posted pay</span></div>
        </div>
      </section>

      <section class="band promise-band" aria-labelledby="promise-h">
        <div class="wrap">
          <p class="eyebrow">The BankJobz Promise</p>
          <h2 class="section-title" id="promise-h">Real bank jobs. Real pay. Real replies.</h2>
          <div class="promise-grid">
            <div><h3>Real bank jobs</h3><p>Banks and credit unions only. Listings link to the institution's own careers site, and we check every link daily, so closed jobs come down.</p></div>
            <div><h3>Real pay</h3><p>Pay ranges shown on the listing wherever the employer posts them, so you know the range before you apply.</p></div>
            <div><h3>Real replies</h3><p>Employers here commit to answer every applicant within 10 days. Our Hiring Agent reminds them, keeps you posted at each stage, and points you to similar roles if a job closes.</p></div>
          </div>
        </div>
      </section>

      <section class="band">
        <div class="wrap two-up">
          <div class="audience">
            <p class="eyebrow">For job seekers</p>
            <h2>Roles that value banking experience.</h2>
            <p>Every listing is a job at a bank or credit union. Filter by department, institution type and on-site, hybrid or remote, then apply with your résumé in a couple of minutes.</p>
            <a class="text-link" href="#jobs">Browse positions →</a>
            <a class="text-link" href="#profile">Create a free profile and get jobs ranked for you →</a>
            ${state.demo ? "" : `<a class="text-link" href="/banks">Look up any bank or credit union in the directory →</a>`}
          </div>
          <div class="audience">
            <p class="eyebrow">For banks and credit unions</p>
            <h2>Reach candidates who already speak your language.</h2>
            <p>Skip general job boards full of applicants who've never worked in a bank. One plan — ${fmtMoney(PLAN.base_cents)} a month for up to ${PLAN.base_limit} roles — and a Hiring Agent that drafts your replies, keeps candidates updated and tells you who's waiting.</p>
            <a class="text-link" href="#post">Post a job →</a>
          </div>
        </div>
      </section>

      <section class="band alt">
        <div class="wrap">
          <p class="eyebrow">Departments</p>
          <h2 class="section-title">Browse by department</h2>
          <div class="spec-grid">
            ${Object.entries(CATEGORIES).map(([k, v]) => `
              <button class="spec" data-cat="${k}" type="button">
                <span class="spec-name">${esc(v)}</span>
                ${counts[k] ? `<span class="spec-count">${counts[k]} open</span>` : ""}
                <span class="spec-blurb">${esc(CATEGORY_BLURB[k])}</span>
              </button>`).join("")}
          </div>
        </div>
      </section>

      <section class="band">
        <div class="wrap pricing">
          <div>
            <p class="eyebrow">Posting a job</p>
            <h2 class="section-title">Three steps, about five minutes</h2>
            <ol class="steps">
              <li><b>Describe the role.</b> Title, location, pay range and what the team does.</li>
              <li><b>Start your plan by card or invoice.</b> One plan for your institution — ${fmtMoney(PLAN.base_cents)} a month covers up to ${PLAN.base_limit} live postings${PLAN.yearly ? `, or ${fmtMoney(PLAN.yearly.base_cents)} a year (two months free)` : ""}. Accounts payable can pay by ACH, wire or check.</li>
              <li><b>Go live and review applicants.</b> Your postings sit above sourced listings, marked Direct, each with its own page in Google's job search. Later postings go live instantly under your plan.</li>
            </ol>
          </div>
          <div class="price-card">
            <div class="price"><strong>${fmtMoney(PLAN.base_cents)}</strong><span>per month for up to ${PLAN.base_limit} postings</span></div>
            ${planLadder()}
            <ul>
              <li>Featured above sourced listings</li>
              <li>Applicants and résumés in your dashboard, with an email for each one</li>
              <li>Move candidates through stages from New to Hired; the Hiring Agent emails them each update</li>
              <li>One-click reply drafts, reminders when applicants wait, and a Monday report of views and applicants</li>
              <li>A "Replies fast" badge on your listings when you answer within 10 days</li>
              <li>Close a posting and post another any time — no extra charge within your plan</li>
              <li>Monthly or yearly${PLAN.yearly ? " (two months free)" : ""}; pay by card or by invoice</li>
              <li>Cancel any time; postings stay up through the period you've paid for</li>
            </ul>
            <a class="btn btn-lg" href="#post">Post a job</a>
          </div>
        </div>
      </section>

      <section class="band alt"><div class="wrap">${alertsPanel()}</div></section>

      <section class="closing">
        <div class="wrap closing-inner">
          <h2>Looking for your next role in banking?</h2>
          <a class="btn btn-lg light" href="#jobs">View current positions</a>
        </div>
      </section>`;

    view.querySelectorAll(".spec").forEach((b) => b.addEventListener("click", () => {
      state.filters = blankFilters({ category: b.dataset.cat });
      location.hash = "jobs";
    }));
    bindEarlyCareers(view);
    bindAlerts();
    requestAnimationFrame(() => drawGuilloche(document.getElementById("guilloche"), { x: 0.86, scale: 0.7, max: 300, alpha: 0.11 }));
  }

  // ---------- early careers: new grads and internships ----------
  // Two banners under the home hero: a search for entry-level roles, and one for internships with
  // the latest internship postings (employers' own first) and a spot for banks to post theirs.
  function earlyCareers(jobs) {
    const entry = jobs.filter(isEntry), interns = jobs.filter(isInternship);
    const newest = (list) => [...list].sort((a, b) => (b.direct - a.direct) || String(b.posted_at || "").localeCompare(String(a.posted_at || ""))).slice(0, 2);
    const showcase = newest(interns), gradPicks = newest(entry);
    const mini = (list, cls) => list.length ? `<ul class="intern-ads ${cls}">${list.map((j) => `<li><a href="${jobHref(j.id)}">
              <span class="ia-title">${esc(j.title)}</span><span class="ia-meta">${esc(j.company)} · ${esc(j.location)}</span>
              ${j.direct ? '<span class="tag direct">Direct</span>' : salary(j) ? `<span class="ia-pay">${esc(salary(j))}</span>` : ""}</a></li>`).join("")}</ul>` : "";
    return `
      <section class="early" aria-label="Early careers">
        <div class="wrap early-grid">
          <article class="early-card">
            <p class="eyebrow">New college graduates</p>
            <h2>Start your banking career.</h2>
            <p>${entry.length ? `<b>${entry.length}</b> entry-level ${entry.length === 1 ? "role" : "roles"}` : "Entry-level roles"} at banks and credit unions: universal bankers, member service, operations, accounting and analyst positions that don't need years of experience.</p>
            ${mini(gradPicks, "grads")}
            <form class="early-search" data-early="new-grads" role="search">
              <input class="search" type="search" name="q" placeholder="Title, bank or city" aria-label="Search entry-level jobs">
              <button class="btn" type="submit">Search entry-level jobs</button>
            </form>
          </article>
          <article class="early-card interns">
            <p class="eyebrow">Internships</p>
            <h2>Banking internships.</h2>
            <p>${interns.length ? `<b>${interns.length}</b> open ${interns.length === 1 ? "internship" : "internships"}` : "Summer and semester internships"} at banks and credit unions, for students and recent grads.</p>
            ${mini(showcase, "interns")}
            <form class="early-search" data-early="internships" role="search">
              <input class="search" type="search" name="q" placeholder="Title, bank or city" aria-label="Search internships">
              <button class="btn" type="submit">Find internships</button>
            </form>
            <div class="intern-pitch">
              <p><b>Banks &amp; credit unions:</b> put your internship program in front of students and new grads.</p>
              <button class="btn secondary" type="button" data-post-internship>Post an internship</button>
            </div>
          </article>
        </div>
      </section>`;
  }

  function bindEarlyCareers(root) {
    root.querySelectorAll("form[data-early]").forEach((form) => form.addEventListener("submit", (e) => {
      e.preventDefault();
      const route = form.dataset.early;
      state.filters = blankFilters({ q: form.q.value.trim(), level: route === "internships" ? "internship" : "entry" });
      state.filters._preset = route;
      location.hash = route;
    }));
    root.querySelectorAll("[data-post-internship]").forEach((b) => b.addEventListener("click", () => {
      state.postPreset = { employment_type: "internship", entry_level: true };
      location.hash = "post";
    }));
  }

  // When the job type is set to Internship, tick "good for new grads" too (the server does the same).
  document.addEventListener("change", (e) => {
    const sel = e.target.closest?.("select[data-entry-box]");
    if (sel && sel.value === "internship") { const box = document.getElementById(sel.dataset.entryBox); if (box) box.checked = true; }
  });

  // ---------- jobs ----------
  function renderList() {
    const list = filtered();
    document.getElementById("result-count").textContent =
      `${list.length} open ${list.length === 1 ? "role" : "roles"}`;
    document.getElementById("ledger").innerHTML = list.length
      ? list.map(jobRow).join("")
      : `<li class="empty">No roles match those filters. Clear a filter or try a broader search.</li>`;
    document.querySelectorAll(".cat-chip").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.cat === state.filters.category)));
  }

  // preset: "new-grads" or "internships" opens the board pre-filtered, with its own heading.
  function viewJobs(preset = null) {
    let f = state.filters;
    if (preset) {
      if (f._preset !== preset) { state.filters = blankFilters({ q: f._preset ? "" : f.q }); }
      state.filters.level = preset === "internships" ? "internship" : "entry";
      state.filters._preset = preset;
    } else if (f._preset) {
      // Leaving a new-grads or internships page for the full board: drop that page's filter.
      state.filters = blankFilters();
    }
    const fl = (f = state.filters);
    const pool = fl.level ? state.jobs.filter((j) => (fl.level === "internship" ? isInternship(j) : isEntry(j))) : state.jobs;
    const counts = {};
    pool.forEach((j) => (counts[j.category] = (counts[j.category] || 0) + 1));
    const heads = {
      "new-grads": ["Entry-level jobs for new graduates", "Roles at banks and credit unions that don't need years of experience: universal bankers, member service, operations, accounting and analyst positions. A great first job in the industry."],
      internships: ["Banking internships", "Summer and semester internships at banks and credit unions, for students and recent graduates."],
    };
    const [h1, lede] = heads[preset] || ["Current positions", "Openings at banks and credit unions. Direct postings come from the employer; the rest are gathered from public job sites and link to the original."];

    view.innerHTML = `
      <section class="hero">
        <canvas id="guilloche" aria-hidden="true"></canvas>
        <div class="wrap">
          ${preset ? `<p class="eyebrow">Early careers · <a href="#${preset === "internships" ? "new-grads" : "internships"}">${preset === "internships" ? "New-grad jobs" : "Internships"} →</a></p>` : ""}
          <h1>${h1}</h1>
          <p>${lede}</p>
          ${preset === "internships" ? `<div class="intern-pitch inline"><p><b>Hiring interns?</b> Banks and credit unions can post an internship program here.</p>
            <button class="btn secondary" type="button" data-post-internship>Post an internship</button></div>` : ""}
          <div class="stat-row" role="group" aria-label="Filter by department">
            ${Object.entries(CATEGORIES).filter(([k]) => counts[k]).map(([k, v]) =>
              `<button class="cat-chip" data-cat="${k}" aria-pressed="false" type="button">${esc(v)} <b>${counts[k]}</b></button>`).join("")}
          </div>
        </div>
      </section>
      <div class="wrap">
        <div class="filters">
          <input class="search" id="f-q" type="search" placeholder="Search title, bank or city" value="${esc(f.q)}" aria-label="Search jobs">
          <select id="f-inst" aria-label="Institution type"><option value="">All institutions</option>${options({ bank: "Banks", "credit-union": "Credit unions", fintech: "Fintech" }, f.institution_type)}</select>
          <select id="f-mode" aria-label="Work arrangement"><option value="">Any arrangement</option>${options(MODES, f.work_mode)}</select>
          <select id="f-core" aria-label="Core system"><option value="">Any core system</option>${options(CORE_SYSTEMS, f.core_system)}</select>
          <select id="f-lic" aria-label="License"><option value="">Any license</option>${options(LICENSES, f.license)}</select>
          <select id="f-level" aria-label="Experience level"><option value="">Any experience level</option>${options(LEVELS, f.level)}</select>
        </div>
        <div class="result-count" id="result-count"></div>
        <ul class="ledger" id="ledger"></ul>
        <div class="alerts-wrap">${alertsPanel(f.category)}</div>
      </div>`;

    view.querySelectorAll(".cat-chip").forEach((b) => b.addEventListener("click", () => {
      state.filters.category = state.filters.category === b.dataset.cat ? "" : b.dataset.cat;
      renderList();
    }));
    document.getElementById("f-q").addEventListener("input", (e) => { state.filters.q = e.target.value; renderList(); });
    document.getElementById("f-inst").addEventListener("change", (e) => { state.filters.institution_type = e.target.value; renderList(); });
    document.getElementById("f-mode").addEventListener("change", (e) => { state.filters.work_mode = e.target.value; renderList(); });
    document.getElementById("f-core").addEventListener("change", (e) => { state.filters.core_system = e.target.value; renderList(); });
    document.getElementById("f-lic").addEventListener("change", (e) => { state.filters.license = e.target.value; renderList(); });
    document.getElementById("f-level").addEventListener("change", (e) => { state.filters.level = e.target.value; renderList(); });
    bindEarlyCareers(view);
    renderList();
    bindAlerts();
    requestAnimationFrame(() => drawGuilloche(document.getElementById("guilloche")));
  }

  function viewJob(id) {
    const j = state.jobs.find((x) => String(x.id) === String(id));
    if (!j) {
      view.innerHTML = `<div class="wrap narrow"><h1 style="font-size:1.6rem">This job isn't open anymore.</h1>
        <p>It may have been filled or taken down by the employer.</p><a class="btn" href="#jobs">See current positions</a></div>`;
      return;
    }
    // Count one view per job per browser session (the employer sees views in their dashboard).
    if (!state.demo) {
      const seenKey = `bankjobz.viewed.${j.id}`;
      let seen = false;
      try { seen = !!sessionStorage.getItem(seenKey); sessionStorage.setItem(seenKey, "1"); } catch { /* storage blocked: still count */ }
      if (!seen) fetch(`/api/jobs/${j.id}`, { keepalive: true }).catch(() => {});
    }
    const pay = salary(j);
    const external = !j.direct;
    const ownAts = j.direct && j.apply_url;
    view.innerHTML = `
      <div class="wrap detail">
        <article style="display:grid;gap:1.1rem;min-width:0">
          <a class="back" href="#jobs">← All positions</a>
          <span class="job-id">${jobCode(j.id)}${j.direct ? ' · <span class="tag direct">Direct</span>' : ""} ${promiseTags(j)}</span>
          <h1>${esc(j.title)}</h1>
          <p class="lede">${esc(j.summary)}</p>
          <dl class="facts">
            <dt>Employer</dt><dd>${esc(j.company)} (${esc(INST[j.institution_type] || "")})</dd>
            <dt>Location</dt><dd>${esc(j.location)}</dd>
            <dt>Arrangement</dt><dd>${esc(MODES[j.work_mode] || j.work_mode)}</dd>
            <dt>Employment</dt><dd>${esc(EMPLOYMENT[j.employment_type] || "Full-time")}</dd>
            <dt>Department</dt><dd>${esc(CATEGORIES[j.category] || j.category)}</dd>
            ${(j.core_systems || []).length ? `<dt>Core system</dt><dd>${j.core_systems.map((s) => esc(CORE_SYSTEMS[s] || s)).join(", ")}</dd>` : ""}
            ${(j.licenses || []).length ? `<dt>Licenses</dt><dd>${j.licenses.map((s) => esc(LICENSES[s] || s)).join(", ")}</dd>` : ""}
            <dt>Pay</dt><dd class="salary">${pay ? esc(pay) + " per year" : "Not listed"}</dd>
            ${j.posted_at ? `<dt>Posted</dt><dd>${esc(fmtDate(j.posted_at))}</dd>` : ""}
          </dl>
          ${j.description ? `<div class="prose rich">${descHtml(j.description)}</div>` : ""}
          ${external ? `<p class="source-note">Found on ${esc(j.source_name)}. Listings we gather can close without notice, so confirm the role on the original posting.</p>` : ""}
          ${external && j.institution_slug ? `<p class="claim-strip"><b>Hiring at ${esc(j.company)}?</b> Claim this listing to manage it from your own dashboard, with a free trial and no card needed. <a href="#claim-${esc(j.institution_slug)}">Claim your listings →</a></p>` : ""}
          <div><button class="linkish" id="save-job" type="button">☆ Save job</button> · <button class="linkish" id="copy-link" type="button">Copy link to this job</button></div>
        </article>
        <aside class="panel">
          <div id="qa-slot"></div>
          <h2>Apply for this role</h2>
          ${external ? `<a class="btn secondary" href="${esc(j.apply_url)}" target="_blank" rel="noopener">Open the original posting ↗</a>
            <p class="source-note">Or leave your details and we'll take you there.</p>` : ""}
          ${ownAts ? `<a class="btn" href="${esc(j.apply_url)}" target="_blank" rel="noopener">Apply on ${esc(j.company)}'s site ↗</a>` : `
          <form class="form" id="apply-form" novalidate>
            <div class="field"><label for="a-name">Full name</label><input id="a-name" name="name" autocomplete="name" required></div>
            <div class="field"><label for="a-email">Email</label><input id="a-email" name="email" type="email" autocomplete="email" required></div>
            ${external ? "" : `<div class="field"><label for="a-phone">Phone (optional)</label><input id="a-phone" name="phone" type="tel" autocomplete="tel"></div>`}
            <div class="field"><label for="a-linkedin">LinkedIn profile (optional)</label><input id="a-linkedin" name="linkedin_url" type="url" placeholder="https://linkedin.com/in/…"></div>
            ${external ? "" : `
            <div class="field"><label for="a-file">Résumé</label><input id="a-file" name="resume" type="file" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"><span class="hint">PDF or Word, up to 5 MB.</span></div>
            <div class="field"><label for="a-note">Note to the hiring team (optional)</label><textarea id="a-note" name="cover_note" rows="4"></textarea></div>`}
            ${honeypot}
            <button class="btn" type="submit">${external ? "Continue to the posting" : "Send application"}</button>
            <div class="msg" id="apply-msg" hidden></div>
          </form>`}
        </aside>
      </div>`;

    document.getElementById("copy-link").addEventListener("click", async (e) => {
      const url = state.demo ? location.href : `${location.origin}/jobs/${j.id}`;
      try { await navigator.clipboard.writeText(url); e.target.textContent = "Link copied"; }
      catch { e.target.textContent = url; }
    });

    initCandidateBits(j);
    const form = document.getElementById("apply-form");
    if (!form) return;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("apply-msg");
      const fd = new FormData(form);
      const file = fd.get("resume");
      if (!String(fd.get("name")).trim() || !/^\S+@\S+\.\S+$/.test(String(fd.get("email")))) {
        return showMsg(msg, "Enter your name and a valid email address.", true);
      }
      if (file && file.size > 5 * 1024 * 1024) return showMsg(msg, "Résumés can be up to 5 MB.", true);
      if (file && file.size && !/\.(pdf|docx?)$/i.test(file.name)) return showMsg(msg, "Upload your résumé as a PDF or Word document.", true);
      if (state.demo) return showMsg(msg, "Preview mode: applications are saved once the site is deployed.", false);
      if (file && !file.size) fd.delete("resume");
      fd.append("job_id", j.id);
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      btn.textContent = "Sending…";
      try {
        const r = await api("/api/apply", { method: "POST", body: fd });
        if (r.external) {
          form.innerHTML = `<p class="msg">Saved. Finish your application on the employer's site.</p>
            <a class="btn" href="${esc(r.apply_url)}" target="_blank" rel="noopener">Continue to the posting ↗</a>`;
        } else {
          form.innerHTML = `<p class="msg">${r.duplicate ? "You've already applied to this role." : `Application sent to ${esc(j.company)}. A confirmation is on its way to your inbox.`}</p>`;
        }
      } catch (err) {
        showMsg(msg, err.message, true);
        btn.disabled = false;
        btn.textContent = external ? "Continue to the posting" : "Send application";
      }
    });
  }

  // ---------- employer accounts ----------
  // ---------- employer sign-in: password + second factor ----------
  // One card handles every step: sign in → code, create account → code, forgot → code + new password.
  const deviceKey = () => store.get("bankjobz.device");

  function authCard(mode = "signin") {
    return `<section class="panel auth-card" id="auth-card" data-mode="${mode}">
      <div class="auth-tabs" role="tablist">
        <button type="button" role="tab" data-auth-tab="signin" aria-selected="${mode === "signin"}">Sign in</button>
        <button type="button" role="tab" data-auth-tab="signup" aria-selected="${mode === "signup"}">Create account</button>
      </div>
      <div id="auth-body"></div>
    </section>`;
  }

  const pwField = (id, label, autocomplete, hint = "") => `
    <div class="field"><label for="${id}">${label}</label>
      <div class="pw-wrap"><input id="${id}" name="${id.replace(/^a-/, "")}" type="password" autocomplete="${autocomplete}" required minlength="${autocomplete === "new-password" ? 10 : 1}">
        <button type="button" class="linkish pw-toggle" data-toggle="${id}" aria-label="Show password">Show</button></div>
      ${hint ? `<span class="hint">${hint}</span>` : ""}</div>`;

  function bindAuth(after) {
    const card = document.getElementById("auth-card");
    if (!card) return;
    const body = document.getElementById("auth-body");
    const msgBox = () => document.getElementById("auth-msg");
    const busy = (form, on) => form.querySelectorAll("button, input").forEach((el) => (el.disabled = on));

    const bindToggles = () => body.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", () => {
      const input = document.getElementById(b.dataset.toggle);
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      b.textContent = show ? "Hide" : "Show";
    }));

    const finish = (r) => {
      store.set("bankstack.key", r.token);
      if (r.device_token) store.set("bankjobz.device", r.device_token);
      updateNav();
      state.pendingFlash = [`Signed in${r.company ? ` to ${r.company}` : ""}.`];
      after();
    };

    // Step 2: the 6-digit code (email or authenticator app), or a recovery code.
    const codeStep = ({ challenge, method, email, purpose }) => {
      const viaApp = method === "totp";
      body.innerHTML = `
        <form class="form" id="code-form" novalidate>
          <h2>${purpose === "verify" ? "Confirm your email" : "Check it's you"}</h2>
          <p>${viaApp ? "Open your authenticator app and enter the 6-digit code for BankJobz."
            : `We emailed a 6-digit code to <b>${esc(email)}</b>. It expires in 10 minutes. You can also use the button in that email.`}</p>
          <div class="field"><label for="a-code">${viaApp ? "Code from your app" : "Code from your email"}</label>
            <input id="a-code" name="code" class="code-input" inputmode="${viaApp ? "text" : "numeric"}" autocomplete="one-time-code"
              maxlength="${viaApp ? 11 : 6}" placeholder="123456" required>
            ${viaApp ? `<span class="hint">Lost your phone? Enter one of your recovery codes instead (like a1b2c-3d4e5).</span>` : ""}</div>
          <label class="check-line"><input type="checkbox" id="a-remember" checked> Trust this device for 30 days (don't ask for a code here)</label>
          <button class="btn btn-lg" type="submit">${purpose === "verify" ? "Confirm and continue" : "Verify and sign in"}</button>
          <div class="cta-row auth-links">
            ${viaApp ? "" : `<button type="button" class="linkish" id="a-resend">Send a new code</button>`}
            <button type="button" class="linkish" id="a-back">Start over</button>
          </div>
          <div class="msg" id="auth-msg" hidden></div>
        </form>`;
      const form = document.getElementById("code-form");
      const input = document.getElementById("a-code");
      input.focus();
      if (!viaApp) input.addEventListener("input", () => {
        input.value = input.value.replace(/\D/g, "").slice(0, 6);
        if (input.value.length === 6) form.requestSubmit();
      });
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const code = input.value.trim();
        if (code.length < 6) return showMsg(msgBox(), "Enter the 6-digit code.", true);
        busy(form, true);
        try {
          finish(await api("/api/auth/verify", { method: "POST", body: JSON.stringify({
            challenge, code, remember_device: document.getElementById("a-remember").checked }) }));
        } catch (err) {
          busy(form, false);
          input.select();
          showMsg(msgBox(), err.message, true);
        }
      });
      document.getElementById("a-resend")?.addEventListener("click", async (e) => {
        e.target.disabled = true;
        try {
          await api("/api/auth/resend", { method: "POST", body: JSON.stringify({ challenge }) });
          showMsg(msgBox(), `A new code is on its way to ${email}.`, false);
        } catch (err) { showMsg(msgBox(), err.message, true); }
        setTimeout(() => (e.target.disabled = false), 30000);
      });
      document.getElementById("a-back").addEventListener("click", () => show("signin"));
    };

    const show = (mode, notice = "") => {
      card.dataset.mode = mode;
      card.querySelectorAll("[data-auth-tab]").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.authTab === mode)));
      if (mode === "signin") {
        body.innerHTML = `
          <form class="form" id="signin-form" novalidate>
            ${notice ? `<p class="msg">${esc(notice)}</p>` : ""}
            <div class="field"><label for="a-email">Work email</label><input id="a-email" name="email" type="email" autocomplete="username" required></div>
            ${pwField("a-password", "Password", "current-password")}
            <button class="btn btn-lg" type="submit">Sign in</button>
            <div class="cta-row auth-links"><button type="button" class="linkish" id="a-forgot">Forgot or set password</button></div>
            <div class="msg" id="auth-msg" hidden></div>
          </form>`;
        const form = document.getElementById("signin-form");
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          const email = form.email.value.trim(), password = form.password.value;
          if (!/^\S+@\S+\.\S+$/.test(email) || !password) return showMsg(msgBox(), "Enter your email and password.", true);
          if (state.demo) return showMsg(msgBox(), "Preview mode: sign-in works on the live site.", false);
          busy(form, true);
          try {
            const r = await api("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password, device_token: deviceKey() }) });
            if (r.token) return finish(r);
            codeStep({ ...r, email });
          } catch (err) {
            busy(form, false);
            showMsg(msgBox(), err.message, true);
          }
        });
        document.getElementById("a-forgot").addEventListener("click", () => show("forgot"));
      } else if (mode === "signup") {
        body.innerHTML = `
          <form class="form" id="signup-form" novalidate>
            <p class="source-note">Free to create. Your own dashboard for postings, applicants and billing — you only pay when you post: ${fmtMoney(PLAN.base_cents)}/month covers up to ${PLAN.base_limit} live postings.</p>
            <div class="row-2">
              <div class="field"><label for="su-name">Your name</label><input id="su-name" name="contact_name" autocomplete="name" required></div>
              <div class="field"><label for="su-title">Your title (optional)</label><input id="su-title" name="contact_title" autocomplete="organization-title" placeholder="HR Manager"></div>
            </div>
            <div class="row-2">
              <div class="field"><label for="su-company">Institution name</label><input id="su-company" name="company" autocomplete="organization" required value="${esc(state.signupPrefill?.company || "")}"></div>
              <div class="field"><label for="su-type">Type</label><select id="su-type" name="institution_type">${options(INST, state.signupPrefill?.institution_type || "bank")}</select></div>
            </div>
            <div class="field"><label for="su-email">Work email</label><input id="su-email" name="email" type="email" autocomplete="username" required>
              <span class="hint">You'll confirm it with a code. Applicant notifications and receipts go here too.</span></div>
            ${pwField("a-newpw", "Create a password", "new-password", "At least 10 characters. A short phrase is easy to remember and hard to guess.")}
            ${honeypot}
            <button class="btn btn-lg" type="submit">Create account</button>
            <p class="source-note">Every new sign-in is protected by a second step: a code by email, or from an authenticator app you can add later.</p>
            <div class="msg" id="auth-msg" hidden></div>
          </form>`;
        const form = document.getElementById("signup-form");
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          const data = Object.fromEntries(new FormData(form));
          data.password = document.getElementById("a-newpw").value;
          if (!data.contact_name.trim()) return showMsg(msgBox(), "Enter your name.", true);
          if (!data.company.trim()) return showMsg(msgBox(), "Enter your institution's name.", true);
          if (!/^\S+@\S+\.\S+$/.test(data.email)) return showMsg(msgBox(), "Enter a valid work email.", true);
          if (data.password.length < 10) return showMsg(msgBox(), "Use at least 10 characters for your password.", true);
          if (state.demo) return showMsg(msgBox(), "Preview mode: on the live site this creates your account.", false);
          busy(form, true);
          try {
            const r = await api("/api/auth/signup", { method: "POST", body: JSON.stringify({ ...data, source: signupSourceInfo() }) });
            codeStep({ ...r, email: data.email.trim(), purpose: "verify" });
          } catch (err) {
            busy(form, false);
            showMsg(msgBox(), err.message, true);
          }
        });
      } else if (mode === "forgot") {
        body.innerHTML = `
          <form class="form" id="forgot-form" novalidate>
            <h2>Forgot or set your password</h2>
            <p>We'll email you a code. Use this too if your account was created before passwords were added.</p>
            <div class="field"><label for="f-email">Work email</label><input id="f-email" type="email" autocomplete="username" required></div>
            <button class="btn btn-lg" type="submit">Email me a code</button>
            <div class="cta-row auth-links"><button type="button" class="linkish" id="a-back">Back to sign in</button></div>
            <div class="msg" id="auth-msg" hidden></div>
          </form>`;
        document.getElementById("a-back").addEventListener("click", () => show("signin"));
        const form = document.getElementById("forgot-form");
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          const email = document.getElementById("f-email").value.trim();
          if (!/^\S+@\S+\.\S+$/.test(email)) return showMsg(msgBox(), "Enter a valid email.", true);
          if (state.demo) return showMsg(msgBox(), "Preview mode: password resets work on the live site.", false);
          busy(form, true);
          try {
            const { challenge } = await api("/api/auth/forgot", { method: "POST", body: JSON.stringify({ email }) });
            body.innerHTML = `
              <form class="form" id="reset-form" novalidate>
                <h2>Set a new password</h2>
                <p>If <b>${esc(email)}</b> has an account, a 6-digit code is on its way. Enter it with your new password.</p>
                <div class="field"><label for="r-code">Code from your email</label><input id="r-code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></div>
                ${pwField("a-resetpw", "New password", "new-password", "At least 10 characters.")}
                <button class="btn btn-lg" type="submit">Save new password</button>
                <div class="cta-row auth-links"><button type="button" class="linkish" id="a-resend">Send a new code</button><button type="button" class="linkish" id="a-back">Back to sign in</button></div>
                <div class="msg" id="auth-msg" hidden></div>
              </form>`;
            bindToggles();
            document.getElementById("a-back").addEventListener("click", () => show("signin"));
            document.getElementById("a-resend").addEventListener("click", async (ev) => {
              ev.target.disabled = true;
              try { await api("/api/auth/resend", { method: "POST", body: JSON.stringify({ challenge }) }); showMsg(msgBox(), "A new code is on its way.", false); }
              catch (err) { showMsg(msgBox(), err.message, true); }
              setTimeout(() => (ev.target.disabled = false), 30000);
            });
            const rf = document.getElementById("reset-form");
            rf.addEventListener("submit", async (ev) => {
              ev.preventDefault();
              const code = document.getElementById("r-code").value.trim(), password = document.getElementById("a-resetpw").value;
              if (!/^\d{6}$/.test(code)) return showMsg(msgBox(), "Enter the 6-digit code.", true);
              if (password.length < 10) return showMsg(msgBox(), "Use at least 10 characters.", true);
              busy(rf, true);
              try {
                await api("/api/auth/reset", { method: "POST", body: JSON.stringify({ challenge, code, password }) });
                show("signin", "Password saved. Sign in with it now.");
                document.getElementById("a-email").value = email;
              } catch (err) { busy(rf, false); showMsg(msgBox(), err.message, true); }
            });
          } catch (err) { busy(form, false); showMsg(msgBox(), err.message, true); }
        });
      }
      bindToggles();
      body.querySelector("input:not([type=hidden]):not([tabindex='-1'])")?.focus({ preventScroll: true });
    };

    card.querySelectorAll("[data-auth-tab]").forEach((t) => t.addEventListener("click", () => show(t.dataset.authTab)));
    // An error message goes away as soon as they start fixing the field.
    body.addEventListener("input", () => { const m = msgBox(); if (m && m.classList.contains("error")) m.hidden = true; });
    show(card.dataset.mode);
  }

  // The top of the Post a job page: the price first, in one line, then a single sentence.
  const postIntro = (extra = "") => `
    <header class="post-intro post-head">
      <p class="eyebrow">Post a job</p>
      <h1>${fmtMoney(PLAN.base_cents)} a month for up to ${PLAN.base_limit} postings.</h1>
      <p class="lede">One plan for your institution. Up to ${PLAN.plus_limit} postings is ${fmtMoney(PLAN.plus_cents)}${PLAN.extra_cents ? `, and each one past ${PLAN.plus_limit} adds ${fmtMoney(PLAN.extra_cents)}` : ""}. Postings go live right away; close or replace them any time.</p>
      ${extra}
    </header>`;

  // The 30-second BankJobz reel, for hiring managers deciding whether to sign up. It loads nothing until played.
  const postReel = () => `
    <figure class="post-reel">
      <div class="reel-frame">
        <video id="post-reel-video" preload="none" playsinline width="720" height="720" poster="/media/bankjobz-reel-poster.jpg"
          aria-label="BankJobz in 30 seconds: how banks post jobs and reach people who know banking">
          <source src="/media/bankjobz-reel.mp4" type="video/mp4"></video>
        <button class="reel-play" type="button" aria-label="Play the 30-second video"><span aria-hidden="true"></span></button>
      </div>
      <figcaption>See BankJobz in 30 seconds <span>· sound on</span></figcaption>
    </figure>`;
  function bindReel() {
    const v = document.getElementById("post-reel-video");
    const b = document.querySelector(".reel-play");
    if (!v || !b) return;
    b.addEventListener("click", () => {
      v.controls = true;
      b.hidden = true;
      v.play().catch(() => { b.hidden = false; });
    });
    v.addEventListener("ended", () => { v.controls = false; v.currentTime = 0; v.load(); b.hidden = false; });
  }

  async function viewPost() {
    // Hiring managers need an account first: it's where their postings, applicants and billing live.
    if (!key()) {
      view.innerHTML = `<div class="wrap post-page">${postIntro()}
        <div class="post-split">
          <div class="post-pitch">
            <ul class="ticks">
              <li>Your own dashboard: postings, applicants, notes and billing</li>
              <li>Applicants by email and in one place, with résumés</li>
              <li>A Hiring Agent that drafts replies, updates candidates and reminds you who's waiting</li>
              <li>Protected sign-in: password plus a one-time code</li></ul>
            ${postReel()}
          </div>
          ${authCard("signup")}
        </div></div>`;
      bindReel();
      bindAuth(() => { location.hash = "post"; route(); });
      return;
    }
    let acct = null, plan = null, prefill = {};
    if (!state.demo) {
      try { ({ account: acct, plan } = await api("/api/employer", { auth: true })); }
      catch (err) { if (err.status === 401) return signedOut(err.message); }
      // "Duplicate" from the dashboard: start from an existing posting.
      if (state.duplicateFrom) {
        try { prefill = await api(`/api/employer/jobs/${state.duplicateFrom}`, { auth: true }); } catch { prefill = {}; }
        state.duplicateFrom = null;
      }
    }
    if (state.postPreset && !prefill.title) prefill = state.postPreset; // "Post an internship"
    state.postPreset = null;
    view.innerHTML = `
      <div class="wrap post-page">
        ${postIntro(acct ? `<p class="post-as">Posting as <b>${esc(acct.company)}</b>${acct.contact_name ? ` · ${esc(acct.contact_name)}` : ""} · <a href="#dashboard">Back to dashboard</a></p>` : "")}
        <form class="panel form post-form" id="post-form" novalidate>
          ${prefill.title ? `<p class="source-note">Copied from an earlier posting. Change what you need, then publish.</p>` : ""}
          ${!prefill.title && prefill.employment_type === "internship" ? `<p class="source-note">Set up as an internship: it's listed under <i>Internships</i> for students and new grads. Describe the program: length, team, schedule and pay.</p>` : ""}
          ${roleFields(prefill, "p", aiDraftBox(), true)}
          ${honeypot}
          <section class="step step-publish" aria-labelledby="p-step-6"><h2 class="step-title" id="p-step-6"><span class="step-n">6</span>Publish</h2>
            ${checkoutLine(plan)}
            <div class="msg" id="post-msg" hidden></div>
            <div id="post-confirm"></div>
          </section>
        </form>
      </div>`;

    bindAiDraft("p", () => ({ company: acct?.company, institution_type: acct?.institution_type }));
    bindPayLaw("p", document.getElementById("post-form"));
    bindBillingPick(document.getElementById("post-form"), acct?.email);

    document.getElementById("post-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const msg = document.getElementById("post-msg");
      const pfd = new FormData(form);
      const data = Object.fromEntries(pfd);
      data.core_systems = pfd.getAll("core_systems");
      data.licenses = pfd.getAll("licenses");
      if (!data.title.trim() || !data.location.trim() || !data.summary.trim()) {
        return showMsg(msg, "Add a job title, location and summary.", true);
      }
      if (state.demo) return showMsg(msg, `Preview mode: on the live site this opens Stripe Checkout for ${fmtMoney(PLAN.base_cents)}/month.`, false);
      if (data.pay_by === "invoice" && data.billing_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.billing_email.trim())) {
        return showMsg(msg, "Check the email address for invoices.", true);
      }
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      // They've seen the upgrade price on the button, so that counts as confirming it.
      data.confirm_upgrade = btn.dataset.upgrade === "1";
      try {
        const r = await api("/api/checkout", { method: "POST", auth: true, body: JSON.stringify(data) });
        if (r.url) { location.href = r.url; return; }
        if (r.needs_confirm) return askUpgrade(r, form);
        postedLive(r);
      } catch (err) {
        if (err.status === 401) return signedOut(err.message);
        showMsg(msg, err.message + (err.status === 402 ? " Your posting is saved, unpublished, in your dashboard." : ""), true);
        btn.disabled = false;
      }
    });
  }

  // The bottom of the post form: what this posting will cost, given the plan. With no plan yet, the
  // employer picks monthly or yearly, and card or invoice.
  function checkoutLine(plan) {
    if (!plan?.live && plan?.trial_available) {
      return `<div class="checkout-line trial"><span><b>Free for ${plan.trial_days || 30} days</b> · this posting starts your free trial, no card needed. Afterward ${fmtMoney(PLAN.base_cents)}/month for up to ${PLAN.base_limit} postings, only if you choose to keep going.</span><strong>$0 today</strong></div>
        <button class="btn btn-lg" type="submit">Publish free</button>`;
    }
    if (!plan?.live) {
      const Y = PLAN.yearly;
      return `<div class="billing-pick">
          <fieldset class="mode-pick"><legend>Billing</legend>
            <div class="mode-opts${Y ? " two" : " one"}">
              <label class="mode-opt"><input type="radio" name="billing_interval" value="month" checked><span><b>Monthly</b><small>${fmtMoney(PLAN.base_cents)}/month for up to ${PLAN.base_limit} postings · cancel any time</small></span></label>
              ${Y ? `<label class="mode-opt"><input type="radio" name="billing_interval" value="year"><span><b>Yearly <em class="save-tag">2 months free</em></b><small>${fmtMoney(Y.base_cents)}/year for up to ${Y.base_limit} postings</small></span></label>` : ""}
            </div>
          </fieldset>
          <fieldset class="mode-pick"><legend>Pay by</legend>
            <div class="mode-opts two">
              <label class="mode-opt"><input type="radio" name="pay_by" value="card" checked><span><b>Card</b><small>Secure checkout with Stripe</small></span></label>
              <label class="mode-opt"><input type="radio" name="pay_by" value="invoice"><span><b>Invoice</b><small>ACH, wire, card or check · due in 30 days</small></span></label>
            </div>
          </fieldset>
          <div class="row-2 invoice-fields" hidden>
            <div class="field"><label for="p-billing-email">Send invoices to</label><input id="p-billing-email" name="billing_email" type="email" placeholder="ap@yourbank.com" autocomplete="email"><span class="hint">Often accounts payable. Leave blank to use your sign-in email.</span></div>
            <div class="field"><label for="p-po">PO number (optional)</label><input id="p-po" name="po_number" maxlength="40" placeholder="PO-2026-0142"><span class="hint">Printed on every invoice.</span></div>
          </div>
        </div>
        <div class="checkout-line" id="checkout-line"></div>
        <button class="btn btn-lg" type="submit" id="post-submit">Continue to payment</button>`;
    }
    const T = plan.tiers || PLAN;
    const unit = perUnit(plan.interval), word = perWord(plan.interval);
    const next = plan.active_postings + 1;
    const upgrade = next > plan.paid_postings && planCost(next, T) > planCost(plan.paid_postings, T);
    if (upgrade) {
      const how = plan.trialing ? "Nothing is charged during your free trial; the larger plan applies when it ends."
        : plan.collection === "invoice" ? `The prorated difference for the rest of this ${word} is invoiced today.`
        : `The prorated difference for the rest of this ${word} is charged today.`;
      return `<div class="checkout-line upgrade"><span>This will be live posting ${next}, so your plan moves to <b>${fmtMoney(planCost(next, T))}/${word}</b>. ${how}</span><strong>${fmtMoney(planCost(next, T))}${unit}</strong></div>
        <button class="btn btn-lg" type="submit" data-upgrade="1">Publish and upgrade plan</button>`;
    }
    return `<div class="checkout-line"><span>Included in your plan · live posting ${next}${next <= T.base_limit ? ` of ${T.base_limit}` : next <= T.plus_limit ? ` of ${T.plus_limit}` : ""}</span><strong>No extra charge</strong></div>
      <button class="btn btn-lg" type="submit">Publish posting</button>`;
  }

  // Keeps the checkout line and button in step with the billing choices.
  function bindBillingPick(form, signInEmail) {
    const line = form.querySelector("#checkout-line");
    if (!line) return;
    const btn = form.querySelector("#post-submit");
    const inv = form.querySelector(".invoice-fields");
    const update = () => {
      const fd = new FormData(form);
      const yearly = fd.get("billing_interval") === "year" && PLAN.yearly;
      const T = yearly ? PLAN.yearly : PLAN;
      const invoice = fd.get("pay_by") === "invoice";
      inv.hidden = !invoice;
      const to = String(fd.get("billing_email") || "").trim() || signInEmail || "your billing email";
      line.innerHTML = invoice
        ? `<span>Your posting goes live now · Stripe emails an invoice for ${fmtMoney(T.base_cents)} to <b>${esc(to)}</b>, due in 30 days, then ${yearly ? "yearly" : "monthly"} · covers up to ${T.base_limit} postings</span><strong>${fmtMoney(T.base_cents)}${perUnit(yearly ? "year" : "month")}</strong>`
        : `<span>Starts your plan · due today, then ${yearly ? "yearly" : "monthly"} · covers up to ${T.base_limit} postings</span><strong>${fmtMoney(T.base_cents)}${yearly ? perUnit("year") : ""}</strong>`;
      btn.textContent = invoice ? "Publish and send invoice" : "Continue to payment";
    };
    form.addEventListener("change", update);
    form.addEventListener("input", (e) => { if (e.target.name === "billing_email") update(); });
    update();
  }

  // The server says this posting would move the plan up a tier (the count changed since the page loaded).
  function askUpgrade(r, form) {
    const box = document.getElementById("post-confirm");
    box.innerHTML = `<div class="panel upgrade-ask">
      <p><b>This makes ${r.count} live postings.</b> Your plan moves from ${fmtMoney(r.from_cents)} to <b>${fmtMoney(r.to_cents)}/${perWord(r.interval)}</b>${r.trialing ? ". Nothing is charged during your free trial; the larger plan applies when it ends." : `, and the prorated difference for the rest of this ${perWord(r.interval)} is ${r.invoice ? "invoiced" : "charged"} today.`}</p>
      <div class="cta-row"><button class="btn" type="button" id="up-yes">Publish and upgrade</button>
        <button class="linkish" type="button" id="up-no">Not now — keep it unpublished</button></div></div>`;
    box.querySelector("#up-yes").addEventListener("click", async (e) => {
      e.target.disabled = true;
      try { postedLive(await api(`/api/employer/jobs/${r.job_id}/publish`, { method: "POST", auth: true, body: JSON.stringify({ confirm: true }) })); }
      catch (err) { e.target.disabled = false; showMsg(document.getElementById("post-msg"), err.message, true); }
    });
    box.querySelector("#up-no").addEventListener("click", () => {
      state.pendingFlash = ["Saved, not published. Publish it from Postings when you're ready."];
      state.dashTab = "postings"; location.hash = "dashboard";
    });
    form.querySelector("button[type=submit]").disabled = true;
  }

  function postedLive(r) {
    state.pendingFlash = [`Your posting is live.${r.trial ? " Your free trial has started: no charge until it ends, and only if you choose to keep going." : ""}${r.invoice ? " Stripe will email your invoice shortly." : ""}${r.upgraded ? ` Your plan is now ${fmtMoney(r.monthly_cents)}/${perWord(r.interval)}.` : ""}`];
    state.dashTab = "postings";
    loadJobs().finally(() => { location.hash = "dashboard"; });
  }

  // ---------- after checkout ----------
  // The button in a sign-in, confirmation or reset email. The page asks the server what the link is
  // for and which account it belongs to (never trusting the address), shows that, and needs a click —
  // plus the sign-up password or a new password — before using it, so mail scanners can't use it up.
  async function viewEmailLink() {
    const pending = state.authLink;
    if (!pending) { location.hash = "dashboard"; return; }
    view.innerHTML = `<div class="wrap narrow"><section class="panel auth-card" id="link-card"><p>Checking your link…</p></section></div>`;
    const card = document.getElementById("link-card");
    let info;
    try {
      info = await api("/api/auth/link/peek", { method: "POST", body: JSON.stringify({ link: pending.link }) });
    } catch (err) {
      state.authLink = null;
      card.innerHTML = `<h2>This link can't be used</h2><p class="msg error">${esc(err.message)}</p>
        <div class="cta-row"><a class="btn" href="#dashboard">Go to sign in</a></div>`;
      return;
    }
    const who = `<b>${esc(info.email)}</b>${info.company ? ` (${esc(info.company)})` : ""}`;
    const copy = {
      login: { h: "Finish signing in", p: `Sign in to the BankJobz employer account ${who} on this device.`, btn: "Continue", field: "" },
      verify: { h: "Confirm your email", p: `Confirm the new BankJobz employer account for ${who}. Enter the password you chose when you signed up.`,
        btn: "Confirm and sign in", field: pwField("a-linkpw", "Your password", "current-password") },
      reset: { h: "Set a new password", p: `Choose a new password for ${who}. You'll be signed out everywhere else.`, btn: "Save new password",
        field: pwField("a-linkpw", "New password", "new-password", "At least 10 characters. A short phrase is easy to remember and hard to guess.") },
    }[info.purpose];
    card.innerHTML = `
      <form class="form" id="link-form" novalidate>
        <h2>${copy.h}</h2>
        <p>${copy.p}</p>
        <input type="email" autocomplete="username" value="${esc(info.email)}" hidden aria-hidden="true" tabindex="-1">
        ${copy.field}
        <button class="btn btn-lg" type="submit">${copy.btn}</button>
        <p class="source-note">Not you, or didn't ask for this? Close this page — nothing changes unless you continue.</p>
        <div class="msg" id="link-msg" hidden></div>
      </form>`;
    card.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", () => {
      const input = document.getElementById(b.dataset.toggle);
      const showIt = input.type === "password";
      input.type = showIt ? "text" : "password";
      b.textContent = showIt ? "Hide" : "Show";
    }));
    const form = document.getElementById("link-form");
    const msg = document.getElementById("link-msg");
    form.addEventListener("input", () => { if (msg.classList.contains("error")) msg.hidden = true; });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const password = copy.field ? document.getElementById("a-linkpw").value : undefined;
      if (info.purpose === "reset" && password.length < 10) return showMsg(msg, "Use at least 10 characters.", true);
      if (info.purpose === "verify" && !password) return showMsg(msg, "Enter your password.", true);
      form.querySelectorAll("button, input").forEach((el) => (el.disabled = true));
      try {
        const r = await api("/api/auth/link", { method: "POST", body: JSON.stringify({ link: pending.link, password }) });
        state.authLink = null;
        if (r.reset) {
          state.pendingFlash = ["Password saved. Sign in with it now."];
        } else {
          store.set("bankstack.key", r.token);
          state.pendingFlash = [`Signed in${r.company ? ` to ${r.company}` : ""}.`];
        }
        updateNav();
        location.hash = "dashboard";
      } catch (err) {
        form.querySelectorAll("button, input").forEach((el) => (el.disabled = false));
        showMsg(msg, err.message, true);
        if (err.status === 409 || /expired|already used/.test(err.message)) {
          form.querySelector("button[type=submit]").outerHTML = `<a class="btn btn-lg" href="#dashboard">Go to sign in</a>`;
          state.authLink = null;
        }
      }
    });
    document.getElementById("a-linkpw")?.focus();
  }

  // ---- Site statistics: one beacon per page view, no cookies ----
  // Where this visit came from, read once as the page loads (before sign-in links tidy the address bar).
  const landingSource = (() => {
    const q = new URLSearchParams(location.search);
    let r = null;
    try { if (document.referrer && new URL(document.referrer).hostname !== location.hostname) r = document.referrer; } catch { /* none */ }
    return { r, us: q.get("utm_source"), um: q.get("utm_medium"), uc: q.get("utm_campaign") };
  })();
  let firstHit = true, landingPage = null;
  // Visitors who ask not to be tracked aren't counted at all, and neither is the site owner.
  const privacySignal = () => navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1";
  function pageOf(h) {
    if (h.startsWith("job-")) return { p: "job", j: Number(h.slice(4)) || undefined };
    if (h.startsWith("claim-")) return { p: "claim" };
    if (h.startsWith("edit-")) return { p: "edit" };
    return { p: /^[a-z][a-z0-9-]{0,29}$/.test(h) ? h : "other" };
  }
  function track(h) {
    if (state.demo || adminKey() || privacySignal()) return;
    const page = pageOf(h);
    const body = { ...page, ...(firstHit ? { l: 1, ...landingSource } : {}) };
    if (firstHit) landingPage = page.p;
    firstHit = false;
    const data = JSON.stringify(body);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon("/api/hit", data)) return;
    } catch { /* fall through */ }
    fetch("/api/hit", { method: "POST", body: data, keepalive: true, headers: { "content-type": "text/plain" } }).catch(() => {});
  }
  // Sent with a sign-up so the account records which link or campaign brought it.
  const signupSourceInfo = () => ({ ...landingSource, lp: landingPage });

  // ---- Admin: site traffic ----
  const PAGE_NAMES = {
    home: "Home", jobs: "Current positions", job: "Job pages", "new-grads": "New grads", internships: "Internships",
    post: "Post a job", dashboard: "Employer dashboard", edit: "Edit a posting", claim: "Claim your listings",
    profile: "Candidate profile", matches: "Matches", saved: "Saved jobs", applications: "My applications",
    contact: "Contact us", welcome: "Welcome (after checkout)", "email-link": "Email sign-in link", other: "Other",
  };
  const sourceOf = (src) => !src ? "—" : [src.utm_source || src.ref || "Direct, email or bookmark", src.utm_campaign ? `“${src.utm_campaign}”` : ""].filter(Boolean).join(" · ");
  const placeOf = (src) => !src ? "—" : [src.city, src.region, src.country && src.country !== "US" ? src.country : ""].filter(Boolean).join(", ") || "—";
  async function loadTraffic(days) {
    const box = document.getElementById("admin-traffic");
    if (!box) return;
    let t;
    try { t = await api(`/api/admin/traffic?days=${days}`, { admin: true }); }
    catch (err) { box.innerHTML = `<h2>Site traffic</h2><p class="msg error">${esc(err.message)}</p>`; return; }
    const max = Math.max(1, ...t.daily.map((d) => d.visitors));
    const w = 100 / t.daily.length;
    const bars = t.daily.map((d, i) => {
      const h = Math.round((d.visitors / max) * 100);
      return `<rect x="${(i * w + w * 0.15).toFixed(2)}%" y="${100 - h}%" width="${(w * 0.7).toFixed(2)}%" height="${Math.max(h, d.visitors ? 1 : 0)}%" rx="1"><title>${esc(fmtDate(d.day + "T12:00:00"))}: ${d.visitors} visitor${d.visitors === 1 ? "" : "s"}, ${d.views} page view${d.views === 1 ? "" : "s"}</title></rect>`;
    }).join("");
    const table = (title, head, rows, empty = "No data yet.") => `<div class="traffic-card"><h3>${title}</h3>${rows.length
      ? `<table class="mini"><thead><tr>${head.map((x, i) => `<th${i ? ' class="num"' : ""}>${x}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="num"' : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`
      : `<p class="source-note">${empty}</p>`}</div>`;
    const c = t.conversions;
    box.innerHTML = `
      <div class="traffic-head"><h2>Site traffic</h2>
        <div class="seg-btns" role="group" aria-label="Date range">${[7, 30, 90].map((n) => `<button type="button" class="seg-btn" data-days="${n}" aria-pressed="${n === t.days}">${n} days</button>`).join("")}</div></div>
      <div class="figures-grid admin-figures traffic-figures">
        <div><strong>${t.totals.visitors.toLocaleString()}</strong><span>visitors (daily uniques, added up)</span></div>
        <div><strong>${t.totals.views.toLocaleString()}</strong><span>page views</span></div>
        <div><strong>${c.employer_signups}</strong><span>employer sign-ups</span></div>
        <div><strong>${c.candidate_signups}</strong><span>candidate sign-ups</span></div>
        <div><strong>${c.applications}</strong><span>applications</span></div>
        <div><strong>${c.postings}</strong><span>postings published</span></div>
      </div>
      <figure class="traffic-chart"><figcaption class="source-note">Visitors per day, last ${t.days} days (hover a bar for the numbers)</figcaption>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Visitors per day">${bars}</svg>
        <div class="traffic-axis"><span>${esc(fmtDate(t.daily[0].day + "T12:00:00"))}</span><span>${esc(fmtDate(t.daily.at(-1).day + "T12:00:00"))}</span></div></figure>
      <div class="traffic-grid">
        ${table("Where visitors come from", ["Source", "Visits"], t.sources.map((r) => [esc(r.source), r.visits]))}
        ${table("Campaigns (utm_campaign)", ["Campaign", "Visits"], t.campaigns.map((r) => [`${esc(r.campaign)}${r.source ? ` <span class="source-note">${esc(r.source)}</span>` : ""}`, r.visits]), "None yet. Tag your email and ad links (see below) to see them here.")}
        ${table("Top pages", ["Page", "Views"], t.pages.map((r) => [esc(PAGE_NAMES[r.path] || r.path), r.views]))}
        ${table("Most-viewed jobs", ["Job", "Views"], t.jobs.map((r) => [r.title ? `${esc(r.title)} <span class="source-note">${esc(r.company)}</span>` : `#${r.job_id}`, r.views]))}
        ${table("States", ["State", "Visitors"], t.states.map((r) => [esc(r.country === "US" || r.country === "?" ? r.region : `${r.region}, ${r.country}`), r.visitors]))}
        ${table("Cities", ["City", "Visitors"], t.cities.map((r) => [esc([r.city, r.region].filter(Boolean).join(", ")), r.visitors]))}
        ${table("Devices", ["Device", "Visitors"], t.devices.map((r) => [esc(r.device[0].toUpperCase() + r.device.slice(1)), r.visitors]))}
        ${table("Where candidates came from", ["Source", "Sign-ups"], t.candidate_sources.map((r) => [esc(r.source), r.signups]))}
      </div>
      <h3>Employer sign-ups: who, and where they came from</h3>
      ${t.signups.length ? `<div class="table-wrap"><table class="stack-table">
        <thead><tr><th>Institution</th><th>Contact</th><th>Came from</th><th>Location</th><th>Signed up</th></tr></thead>
        <tbody>${t.signups.map((e) => `<tr>
          <td data-label="Institution"><b>${esc(e.company)}</b></td>
          <td data-label="Contact">${esc(e.contact_name || "")}${e.contact_title ? `, ${esc(e.contact_title)}` : ""}<br><a href="mailto:${esc(e.email)}">${esc(e.email)}</a></td>
          <td data-label="Came from">${esc(sourceOf(e.signup_source))}${e.signup_source?.landing ? `<br><span class="source-note">landed on ${esc(PAGE_NAMES[e.signup_source.landing] || e.signup_source.landing)}</span>` : ""}</td>
          <td data-label="Location">${esc(placeOf(e.signup_source))}</td>
          <td data-label="Signed up">${esc(fmtDate(e.created_at))}</td></tr>`).join("")}</tbody></table></div>`
        : `<p class="source-note">No employer sign-ups in this period.</p>`}
      <details class="utm-help"><summary>How to see which emails and ads work</summary>
        <p>Add a tag to the end of every link you send, and visits from it show under <i>Campaigns</i> and on each sign-up above. For example:</p>
        <p><code>https://bankjobz.com/?utm_source=email&amp;utm_campaign=hr-intro-nov</code><br>
        <code>https://bankjobz.com/?utm_source=linkedin&amp;utm_campaign=internships-ad</code><br>
        <code>https://bankjobz.com/?utm_source=career-center&amp;utm_campaign=una#new-grads</code></p>
        <p class="source-note">No cookies are used. Visitors are counted with a code that changes every day, so "visitors" over a range adds up each day's. People whose browser sends Do Not Track or Global Privacy Control, bots, and your own visits while signed in to this console aren't counted.</p>
      </details>`;
    box.querySelectorAll("[data-days]").forEach((b) => b.addEventListener("click", () => loadTraffic(Number(b.dataset.days))));
  }

  // ---- Claim your listings ----
  async function viewClaim(slug) {
    view.innerHTML = `<div class="wrap narrow"><p>Loading…</p></div>`;
    if (state.demo) { view.innerHTML = `<div class="wrap narrow"><p class="msg">Preview mode: claiming works once the site is deployed with its database.</p></div>`; return; }
    let info;
    try { info = await api(`/api/claim/${encodeURIComponent(slug)}`, { auth: true }); }
    catch (err) {
      view.innerHTML = `<div class="wrap narrow"><p class="msg error">${esc(err.status === 404 ? "We couldn't find that institution. It may have merged or changed names." : err.message)}</p><a href="/banks">Browse the directory</a></div>`;
      return;
    }
    const I = info.institution, n = info.jobs.length;
    const where = [I.city, I.state].filter(Boolean).join(", ");
    const head = `<header class="claim-head">
        <p class="eyebrow">Claim your listings</p>
        <h1>${esc(I.name)}</h1>
        <p class="lede">${n ? `We list <b>${n} opening${n === 1 ? "" : "s"}</b> from ${esc(I.name)}'s careers site${where ? ` (${esc(where)})` : ""}. Claim ${n === 1 ? "it" : "them"} to manage ${n === 1 ? "it" : "them"} from your own dashboard.` : `${esc(I.name)} has no gathered listings on BankJobz right now. Claim the page and your first posting is free.`}</p>
      </header>`;
    const perks = `<ul class="claim-perks">
        <li><b>Free for ${info.trial_days} days.</b> No card needed. Afterward ${fmtMoney(PLAN.base_cents)}/month for up to ${PLAN.base_limit} postings, only if you choose to keep going.</li>
        <li><b>Marked Direct</b> and listed above gathered listings, with your institution's name on them.</li>
        <li><b>Edit, close or add postings</b> any time, and see views and applicants in one place.</li>
        <li><b>Applicants keep applying on your careers site.</b> To collect applications and résumés here instead, edit a posting and clear its apply link.</li>
      </ul>`;
    const list = n ? `<fieldset class="claim-jobs"><legend>Listings to claim</legend>
        ${info.jobs.map((j) => `<label class="claim-job"><input type="checkbox" name="job_ids" value="${j.id}" checked>
          <span><b>${esc(j.title)}</b><small>${esc(j.location)}${salary(j) ? ` · ${esc(salary(j))}` : ""}</small></span></label>`).join("")}
      </fieldset>` : "";

    if (info.claimed && !info.claimed_by_you) {
      view.innerHTML = `<div class="wrap narrow claim-page">${head}
        <section class="panel"><p><b>${esc(I.name)} is already managed by another account.</b> Ask your colleague to add your postings, or <a href="#contact">contact us</a> if that's not right.</p></section></div>`;
      return;
    }
    if (info.your_claim === "pending") {
      view.innerHTML = `<div class="wrap narrow claim-page">${head}
        <section class="panel"><h2>Your claim is being reviewed</h2><p>Your sign-in email isn't on ${I.domain ? `<b>${esc(I.domain)}</b>` : "the institution's web domain"}, so we're confirming by hand, usually within one business day. We'll email you as soon as it's approved.</p>
        <p class="source-note">Have a work email on ${esc(I.domain || "the institution's domain")}? Create an account with it and your claim is approved instantly.</p></section></div>`;
      return;
    }
    if (!key()) {
      state.signupPrefill = { company: I.name, institution_type: I.institution_type };
      view.innerHTML = `<div class="wrap claim-page">${head}
        <div class="claim-grid"><div>${perks}${list ? `<section class="panel">${list.replace(/<input type="checkbox"/g, '<input type="checkbox" disabled')}</section>` : ""}</div>
        <div><p class="claim-step"><b>Step 1:</b> create your employer account${I.domain ? ` with your work email on <b>${esc(I.domain)}</b> and your claim is approved instantly` : ""}. Already have one? Sign in.</p>${authCard("signup")}</div></div></div>`;
      bindAuth(() => { state.signupPrefill = null; location.hash = `claim-${slug}`; route(); });
      return;
    }
    view.innerHTML = `<div class="wrap claim-page">${head}
      <div class="claim-grid"><div>${perks}</div>
      <form class="panel form" id="claim-form" novalidate>
        ${list}
        <p class="${info.instant ? "claim-instant" : "source-note"}">${info.instant
          ? `Your sign-in email is on <b>${esc(I.domain)}</b>, so this is approved instantly.`
          : `Your sign-in email isn't on ${I.domain ? `<b>${esc(I.domain)}</b>` : "the institution's web domain"}, so we'll confirm by hand, usually within one business day.`}</p>
        <button class="btn btn-lg" type="submit">${n ? `Claim ${n === 1 ? "this listing" : "these listings"}` : "Claim this page"}</button>
        <div class="msg" id="claim-msg" hidden></div>
      </form></div></div>`;
    const form = document.getElementById("claim-form");
    const btn = form.querySelector("button[type=submit]");
    form.addEventListener("change", () => {
      const k = form.querySelectorAll('input[name="job_ids"]:checked').length;
      if (n) { btn.textContent = k ? `Claim ${k} listing${k === 1 ? "" : "s"}` : "Pick at least one listing"; btn.disabled = !k; }
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const ids = [...form.querySelectorAll('input[name="job_ids"]:checked')].map((x) => Number(x.value));
      if (n && !ids.length) return;
      btn.disabled = true;
      try {
        const r = await api(`/api/claim/${encodeURIComponent(slug)}`, { method: "POST", auth: true, body: JSON.stringify({ job_ids: ids }) });
        if (r.status === "pending") { route(); return; }
        await loadJobs();
        state.pendingFlash = [r.live
          ? `${r.live} listing${r.live === 1 ? " is" : "s are"} now yours and live.${r.trial_end ? ` Free until ${fmtDate(r.trial_end)}.` : ""}`
          : r.needs_confirm ? `${r.converted} listing${r.converted === 1 ? " is" : "s are"} now in your dashboard. Publishing them moves your plan to ${fmtMoney(r.to_cents)}/${perWord(r.interval)}: publish from Postings when you're ready.`
          : r.needs_plan ? `${r.converted} listing${r.converted === 1 ? " is" : "s are"} now in your dashboard, saved. Publish one to start your plan.`
          : `You now manage ${I.name} on BankJobz.`];
        state.dashTab = "postings";
        location.hash = "dashboard";
      } catch (err) {
        if (err.status === 401) return signedOut(err.message);
        showMsg(document.getElementById("claim-msg"), err.message, true);
        btn.disabled = false;
      }
    });
  }

  // ---- Contact us ----
  const CONTACT_TO = "administrator@bankjobz.com";
  const CONTACT_TOPICS = {
    general: "General question",
    employer: "Posting jobs or my employer account",
    billing: "Billing and my plan",
    candidate: "Job seeker help",
    listing: "A listing that's wrong or should come down",
    partnership: "Partnerships and advertising",
  };

  function viewContact() {
    const mailto = `mailto:${CONTACT_TO}?subject=${encodeURIComponent("Question for BankJobz")}`;
    const preset = key() ? "employer" : "";
    view.innerHTML = `
      <div class="wrap contact-page">
        <header class="contact-head">
          <h1>Contact us</h1>
          <p class="lede">Questions about posting jobs, your plan, a listing or your job search? Send us a message and we'll reply by email.</p>
          <div class="cta-row">
            <a class="btn secondary" id="contact-mailto" href="${mailto}">Email ${CONTACT_TO}</a>
            <a class="btn secondary li-link" id="contact-linkedin" href="https://www.linkedin.com/company/bankjobz" target="_blank" rel="noopener"><svg class="li-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect width="24" height="24" rx="4" fill="currentColor"/><path style="fill:var(--surface,#fff)" d="M6.5 9.5h2.6V18H6.5zM7.8 5.4a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zM10.7 9.5h2.5v1.2c.4-.7 1.3-1.4 2.7-1.4 2.8 0 3.3 1.8 3.3 4.2V18h-2.6v-4c0-1 0-2.2-1.3-2.2s-1.6 1-1.6 2.1V18h-2.6z"/></svg>Follow us on LinkedIn</a>
          </div>
          <p class="vet-note"><b>Veteran-owned small business.</b> A percentage of every sale goes to help veterans in need.</p>
        </header>

        <div class="contact-cards">
          <div class="contact-card"><h2>Banks &amp; credit unions</h2>
            <p>$99 a month covers up to 5 live postings. <a href="#post">Post a job</a> or <a href="#dashboard">sign in</a> to manage your plan.</p></div>
          <div class="contact-card"><h2>Job seekers</h2>
            <p>Browse <a href="#jobs">current positions</a>. Questions about an application go to the employer named on the posting.</p></div>
          <div class="contact-card"><h2>Listing corrections</h2>
            <p>To claim, correct or remove a listing, pick that topic below or email <a href="mailto:listings@bankjobz.com">listings@bankjobz.com</a>.</p></div>
        </div>

        <form class="panel form contact-form" id="contact-form" novalidate>
          <h2>Send a message</h2>
          <div class="row-2">
            <div class="field"><label for="c-name">Your name</label><input id="c-name" name="name" autocomplete="name" maxlength="120" required></div>
            <div class="field"><label for="c-email">Email</label><input id="c-email" name="email" type="email" autocomplete="email" maxlength="200" required><span class="hint">We reply to this address.</span></div>
          </div>
          <div class="row-2">
            <div class="field"><label for="c-org">Bank, credit union or company (optional)</label><input id="c-org" name="organization" autocomplete="organization" maxlength="160"></div>
            <div class="field"><label for="c-topic">What's this about?</label><select id="c-topic" name="topic" required>
              <option value="" ${preset ? "" : "selected"} disabled>Choose a topic</option>
              ${Object.entries(CONTACT_TOPICS).map(([k, v]) => `<option value="${k}" ${k === preset ? "selected" : ""}>${esc(v)}</option>`).join("")}
            </select></div>
          </div>
          <div class="field"><label for="c-message">Message</label><textarea id="c-message" name="message" rows="7" maxlength="5000" required></textarea>
            <span class="hint" id="c-count">Up to 5,000 characters.</span></div>
          ${honeypot}
          <div class="cta-row">
            <button class="btn" type="submit">Send message</button>
            <span class="source-note">Sends to ${CONTACT_TO}</span>
          </div>
          <div class="msg" id="contact-msg" hidden></div>
        </form>
      </div>`;

    const form = document.getElementById("contact-form");
    const box = document.getElementById("c-message");
    const count = document.getElementById("c-count");
    box.addEventListener("input", () => {
      const n = box.value.length;
      count.textContent = n > 4500 ? `${(5000 - n).toLocaleString()} characters left.` : "Up to 5,000 characters.";
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("contact-msg");
      const data = Object.fromEntries(new FormData(form));
      const problem = !data.name.trim() ? ["c-name", "Add your name."]
        : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim()) ? ["c-email", "Add an email address we can reply to."]
        : !data.topic ? ["c-topic", "Pick what your message is about."]
        : data.message.trim().length < 10 ? ["c-message", "Add a little more detail to your message."] : null;
      if (problem) { showMsg(msg, problem[1], true); document.getElementById(problem[0]).focus(); return; }
      msg.hidden = true;
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true; btn.textContent = "Sending…";
      try {
        await api("/api/contact", { method: "POST", body: JSON.stringify(data) });
        form.innerHTML = `<h2>Message sent</h2>
          <p>Thanks, ${esc(data.name.trim())}. We'll reply to <b>${esc(data.email.trim())}</b>.</p>
          <p class="source-note">Need to add something? Email <a href="${mailto}">${CONTACT_TO}</a>.</p>`;
        form.setAttribute("aria-live", "polite");
      } catch (err) {
        showMsg(msg, err.message, true);
        btn.disabled = false; btn.textContent = "Send message";
      }
    });
  }

  async function viewWelcome() {
    const sessionId = new URLSearchParams(location.search).get("session_id");
    view.innerHTML = `<div class="wrap narrow"><section class="panel" id="welcome"><p>Confirming your payment…</p></section></div>`;
    const box = document.getElementById("welcome");
    if (!sessionId) {
      box.innerHTML = `<p>There's no payment to confirm. <a href="#post">Post a job</a> to get started.</p>`;
      return;
    }
    try {
      const r = await api("/api/session?session_id=" + encodeURIComponent(sessionId));
      history.replaceState(null, "", "/#welcome");
      await loadJobs();
      const live = r.job && r.job.status === "open";
      box.innerHTML = `
        <h2>Thanks, ${esc(r.company)}. ${live ? "Your job is live." : "Payment received."}</h2>
        ${r.job ? `<p><b>${esc(r.job.title)}</b> ${live ? "is now listed as a Direct posting." : "will appear as soon as Stripe confirms the payment."}</p>` : ""}
        ${r.plan ? `<p>Your hiring plan is active. New postings go live right away from now on, and it renews until you cancel it from your dashboard.</p>` : ""}
        <p>Applicants will arrive in your dashboard and by email. Sign in from any device with your email and password.</p>
        <div class="cta-row">
          <a class="btn" href="#dashboard">Go to dashboard</a>
          ${live ? `<a class="btn secondary" href="${jobHref(r.job.id)}">View your posting</a>` : ""}
        </div>`;
      updateNav();
    } catch (err) {
      box.innerHTML = `<p class="msg error">${esc(err.message)}</p><p>If you were charged, refresh this page in a minute.</p>`;
    }
  }

  // ---------- dashboard ----------
  function jobStatus(j) {
    if (j.status === "pending") return { label: "Not live yet", bad: true };
    if (j.status === "closed") return { label: j.closed_by === "admin" ? "Taken down" : "Closed", bad: true };
    if (j.cancel_at_period_end) return { label: `Ends ${fmtDate(j.paid_through)}`, bad: true };
    return { label: "Live", bad: false };
  }

  function signedOut(message) {
    store.del("bankstack.key");
    updateNav();
    view.innerHTML = `<div class="wrap post">
      <section class="post-intro"><p class="eyebrow">Employers</p><h1>Sign in to your dashboard</h1>
        <p class="lede">Your postings, applicants and billing, from any device.</p>
        ${message ? `<p class="msg error">${esc(message)}</p>` : ""}</section>
      ${authCard("signin")}</div>`;
    bindAuth(() => { location.hash = "dashboard"; route(); });
  }

  async function downloadAuthed(path, name, btn) {
    if (btn) btn.disabled = true;
    try {
      const res = await fetch(path, { headers: { authorization: "Bearer " + key() } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Download failed.");
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: name || "download" });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) { const m = document.getElementById("act-msg"); if (m) m.textContent = err.message; }
    if (btn) btn.disabled = false;
  }
  const downloadResume = (appId, name, btn) => downloadAuthed(`/api/employer/applications/${appId}/resume`, name || "resume", btn);

  const DASH_TABS = [["overview", "Overview"], ["postings", "Postings"], ["applicants", "Applicants"], ["talent", "Talent pool"], ["onboarding", "Onboarding"], ["billing", "Plan & billing"], ["account", "Account & security"]];
  const stars = (n) => [1, 2, 3, 4, 5].map((i) => `<span aria-hidden="true">${i <= (n || 0) ? "★" : "☆"}</span>`).join("");

  // The candidate's offer letter: read it, then accept by typing their name, or decline.
  async function viewOffer(token) {
    view.innerHTML = `<div class="wrap narrow"><p>Loading your offer…</p></div>`;
    let o;
    try { o = await api(`/api/offer/${encodeURIComponent(token)}`); }
    catch (err) { view.innerHTML = `<div class="wrap narrow offer-page"><h1>Offer letter</h1><p class="msg error">${esc(err.message)}</p></div>`; return; }
    const draw = () => {
      const answered = o.status !== "sent";
      view.innerHTML = `<div class="wrap narrow offer-page">
        <p class="eyebrow">Offer letter</p>
        <h1>${esc(o.title)} at ${esc(o.company)}</h1>
        ${o.status === "accepted" ? `<p class="msg ok">You accepted this offer${o.signature_name ? `, signed “${esc(o.signature_name)}”` : ""}. A copy is in your email. Congratulations!</p>`
          : o.status === "declined" ? `<p class="msg">You declined this offer.</p>`
          : o.status === "expired" ? `<p class="msg error">This offer expired. Reply to the offer email to ask for a new one.</p>`
          : o.status === "withdrawn" ? `<p class="msg error">This offer was replaced or withdrawn. Check your email for the latest one.</p>` : ""}
        <article class="panel offer-letter">${o.body.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("")}</article>
        ${answered ? "" : `
          <form class="panel form offer-accept" id="offer-accept">
            <h2>Accept this offer</h2>
            <label>Type your full name to sign<input id="offer-sig" autocomplete="name" maxlength="120" placeholder="${esc(o.name)}" required></label>
            <p class="source-note">Typing your name and clicking Accept is your electronic signature on this letter.</p>
            <div class="msg" id="offer-msg" hidden></div>
            <div class="cta-row"><button class="btn" type="submit">Accept offer</button>
              <button class="linkish" type="button" id="offer-decline-open">Decline</button></div>
            <div id="offer-decline" hidden>
              <label>Anything you'd like to tell them? (optional)<textarea id="offer-reason" rows="3" maxlength="500"></textarea></label>
              <div class="cta-row"><button class="btn secondary" type="button" id="offer-decline-send">Decline offer</button></div>
            </div>
          </form>`}
      </div>`;
      if (answered) return;
      const msg = document.getElementById("offer-msg");
      const send = async (payload, btn) => {
        btn.disabled = true;
        try { o = await api(`/api/offer/${encodeURIComponent(token)}`, { method: "POST", body: JSON.stringify(payload) }); draw(); window.scrollTo(0, 0); }
        catch (err) { showMsg(msg, err.message, true); btn.disabled = false; }
      };
      document.getElementById("offer-accept").addEventListener("submit", (e) => {
        e.preventDefault();
        send({ decision: "accept", signature: document.getElementById("offer-sig").value }, e.currentTarget.querySelector("button[type=submit]"));
      });
      document.getElementById("offer-decline-open").addEventListener("click", () => { document.getElementById("offer-decline").hidden = false; });
      document.getElementById("offer-decline-send").addEventListener("click", (e) =>
        send({ decision: "decline", reason: document.getElementById("offer-reason").value }, e.currentTarget));
    };
    draw();
  }

  async function viewDashboard(tab) {
    if (!key()) return signedOut();
    if (tab) state.dashTab = tab;
    state.dashTab ||= "overview";
    view.innerHTML = `<div class="wrap dash"><p>Loading your dashboard…</p></div>`;
    let d;
    try { d = await api("/api/employer", { auth: true }); }
    catch (err) { return err.status === 401 ? signedOut(err.message) : (view.innerHTML = `<div class="wrap dash"><p class="msg error">${esc(err.message)}</p></div>`); }
    state.dash = d;
    const first = d.account?.contact_name ? d.account.contact_name.split(" ")[0] : "";

    view.innerHTML = `
      <div class="wrap dash">
        <div class="dash-head">
          <div style="display:grid;gap:0.25rem">
            <p class="eyebrow" style="margin:0">Employer dashboard</p>
            <h1 style="font-size:1.8rem">${esc(d.company)}</h1>
            <span class="source-note">${d.account?.contact_name ? `${esc(d.account.contact_name)}${d.account.contact_title ? `, ${esc(d.account.contact_title)}` : ""} · ` : ""}${esc(d.email)}</span>
          </div>
          <div class="cta-row">
            <a class="btn" href="#post">${d.jobs.length ? "Post a job" : "Post your first job"}</a>
            ${d.account?.has_billing ? `<button class="btn secondary" id="billing" type="button">Cards &amp; invoices</button>` : ""}
            <button class="linkish" id="signout" type="button">Sign out</button>
          </div>
        </div>
        <nav class="profile-tabs dash-tabs" aria-label="Dashboard sections">
          ${DASH_TABS.map(([k, v]) => `<button type="button" data-dtab="${k}"${k === state.dashTab ? ' aria-current="page"' : ""}>${v}${k === "applicants" && d.stats.new_applicants ? ` <span class="new-dot">${d.stats.new_applicants}</span>` : ""}</button>`).join("")}
        </nav>
        <p class="source-note" id="act-msg" aria-live="polite"></p>
        <div id="dash-body"></div>
      </div>`;

    const say = (t) => (document.getElementById("act-msg").textContent = t);
    document.getElementById("signout").addEventListener("click", async () => {
      try { await api("/api/auth/logout", { method: "POST", auth: true }); } catch { /* signing out locally regardless */ }
      store.del("bankstack.key"); updateNav(); location.hash = "home";
    });
    document.getElementById("billing")?.addEventListener("click", async (e) => {
      e.target.disabled = true;
      try { const r = await api("/api/employer/billing", { method: "POST", auth: true }); location.href = r.url; }
      catch (err) { e.target.disabled = false; say(err.message); }
    });
    view.querySelectorAll("[data-dtab]").forEach((b) => b.addEventListener("click", () => {
      state.dashTab = b.dataset.dtab;
      view.querySelectorAll("[data-dtab]").forEach((x) => (x.dataset.dtab === state.dashTab ? x.setAttribute("aria-current", "page") : x.removeAttribute("aria-current")));
      say("");
      renderTab();
    }));
    const goTab = (t, filters = {}) => {
      Object.assign(state, filters);
      view.querySelector(`[data-dtab="${t}"]`).click();
      window.scrollTo({ top: 0 });
    };

    const renderTab = () => {
      const body = document.getElementById("dash-body");
      ({ overview: tabOverview, postings: tabPostings, applicants: tabApplicants, talent: tabTalent, onboarding: tabOnboarding, billing: tabBilling, account: tabAccount })[state.dashTab](body);
    };

    // ----- Overview -----
    function tabOverview(body) {
      const s = d.stats;
      const totalPipe = Object.values(d.pipeline).reduce((a, b) => a + b, 0);
      body.innerHTML = `
        ${d.jobs.length ? "" : `
        <section class="panel first-run">
          <h2>Welcome${first ? `, ${esc(first)}` : ""}</h2>
          <p>This is where your postings, applicants and billing live. Post your first job — the AI assistant can write it from just the title — and applications show up here and in your inbox.</p>
          <p class="source-note">${esc(planSentence())}</p>
          <a class="btn btn-lg" href="#post">Post your first job</a>
        </section>`}
        <div class="kpis">
          <div class="kpi"><strong>${s.live_postings}</strong><span>live ${s.live_postings === 1 ? "posting" : "postings"}</span></div>
          <div class="kpi"><strong>${s.applicants}</strong><span>applicants${s.new_applicants ? ` · <b>${s.new_applicants} new</b>` : ""}</span></div>
          <div class="kpi"><strong>${s.applicants_7d}</strong><span>in the last 7 days</span></div>
          <div class="kpi"><strong>${s.views.toLocaleString()}</strong><span>views of live postings</span></div>
          <div class="kpi"><strong>${d.plan.live ? fmtMoney(s.monthly_cents) : "—"}</strong><span>${d.plan.live ? (d.plan.cancel_at_period_end ? "plan ending" : `next bill · ${esc(fmtDate(d.plan.paid_through))}`) : "no active plan"}</span></div>
        </div>
        ${d.attention.length ? `<section class="panel attention">
          <h2 class="dash-title">Needs your attention</h2>
          <ul>${d.attention.map((a) => `<li><b>${esc(a.title)}</b> — ${esc(a.text)} <button class="linkish" data-goto-postings type="button">Manage</button></li>`).join("")}</ul>
        </section>` : ""}
        <section>
          <h2 class="dash-title">Hiring pipeline</h2>
          ${totalPipe ? `<div class="pipeline">${Object.entries(d.pipeline).map(([k, n]) => `
            <button type="button" class="pipe-step${n ? "" : " empty"}" data-goto-stage="${k}">
              <strong>${n}</strong><span>${esc(STAGES[k])}</span>
              <i style="width:${Math.max(n ? 6 : 0, Math.round((n / totalPipe) * 100))}%"></i>
            </button>`).join("")}</div>`
            : `<p class="source-note">Your pipeline fills in as candidates apply. Move them through stages from the Applicants tab.</p>`}
        </section>
        <section>
          <div class="dash-row"><h2 class="dash-title">Latest applicants</h2>${d.applications.length ? `<button class="linkish" data-goto-applicants type="button">See all ${d.applications.length} →</button>` : ""}</div>
          ${d.applications.length ? `<ul class="recent-apps">${d.applications.slice(0, 5).map((a) => `
            <li${a.status === "new" ? ' class="is-new"' : ""}><b>${esc(a.name)}</b> <span class="source-note">for ${esc(a.job_title)} · ${esc(fmtDate(a.created_at))}</span>
              <span class="status-pill${a.status === "rejected" ? " bad" : ""}">${esc(STAGES[a.status])}</span></li>`).join("")}</ul>`
            : `<p class="source-note">No applicants yet. They'll appear here, and in your inbox, as they apply.</p>`}
        </section>
        ${d.account.mfa_method === "email" ? `<p class="source-note tip">Tip: for stronger sign-in security, add an authenticator app under <button class="linkish" data-goto-account type="button">Account &amp; security</button>.</p>` : ""}`;
      body.querySelectorAll("[data-goto-stage]").forEach((b) => b.addEventListener("click", () => goTab("applicants", { appStage: b.dataset.gotoStage, appFilter: "" })));
      body.querySelectorAll("[data-goto-applicants]").forEach((b) => b.addEventListener("click", () => goTab("applicants", { appStage: "", appFilter: "" })));
      body.querySelectorAll("[data-goto-postings]").forEach((b) => b.addEventListener("click", () => goTab("postings")));
      body.querySelectorAll("[data-goto-account]").forEach((b) => b.addEventListener("click", () => goTab("account")));
    }

    // ----- Postings -----
    // The hiring plan: where they are on the price ladder, what's billed, and end/keep.
    function planPanel() {
      const p = d.plan;
      if (!p.live) {
        return `<section class="panel plan-panel"><div><h2 class="dash-title">Hiring plan</h2>
          <p>No active plan. ${p.trial_available
            ? `<b>Your next posting starts a ${p.trial_days || 30}-day free trial</b>, no card needed.`
            : `Your next posting starts one: monthly or yearly, paid by card or invoice.`} ${esc(planSentence())}${esc(yearlyNote())}</p></div>${planLadder()}</section>`;
      }
      const T = p.tiers || PLAN;
      const word = perWord(p.interval), unit = perUnit(p.interval);
      const cap = p.active_postings <= T.base_limit ? T.base_limit : p.active_postings <= T.plus_limit ? T.plus_limit : null;
      const how = `${p.interval === "year" ? "Yearly" : "Monthly"} · ${p.collection === "invoice" ? "paid by invoice" : "paid by card"}`;
      const status = p.trialing
        ? `<p class="trial-note"><b>Free trial until ${esc(fmtDate(p.trial_end))}.</b> After that, ${fmtMoney(p.next_bill_cents)}/${word} for your ${p.active_postings || 1} posting${p.active_postings === 1 ? "" : "s"}${p.collection === "invoice"
            ? ", invoiced to your billing contact."
            : ". To keep going, add a card under <i>Cards &amp; invoices</i> or switch to invoice billing. Without either, the trial simply ends and your postings come down: no charge."}</p>`
        : `<p class="source-note">Paid this ${word}: ${fmtMoney(p.this_month_cents)}${p.paid_postings > p.active_postings ? ` (covers up to ${p.paid_postings} postings until ${esc(fmtDate(p.paid_through))})` : ""}.
            ${p.cancel_at_period_end ? `<b>Ends ${esc(fmtDate(p.paid_through))}</b>; your postings come down then.` : `Next ${p.collection === "invoice" ? "invoice" : "bill"} ${fmtMoney(p.next_bill_cents)} on ${esc(fmtDate(p.paid_through))}.`}</p>`;
      const acts = [];
      if (p.interval !== "year" && p.yearly) acts.push(`<button class="btn secondary" type="button" data-billing="year">Switch to yearly · 2 months free</button>`);
      if (p.collection === "invoice") acts.push(`<button class="linkish" type="button" data-billing="card">Pay by card instead</button>`);
      else acts.push(`<button class="linkish" type="button" data-billing="invoice">Pay by invoice instead</button>`);
      acts.push(p.cancel_at_period_end
        ? `<button class="btn secondary" type="button" data-plan="resume">Keep my plan</button>`
        : `<button class="btn secondary btn-danger" type="button" data-plan="cancel">${p.trialing ? "End free trial" : "Cancel plan"}</button>`);
      return `<section class="panel plan-panel"><div>
          <h2 class="dash-title">Hiring plan <span class="plan-how">${esc(how)}</span></h2>
          <p class="plan-use"><b>${p.active_postings}${cap ? ` of ${cap}` : ""}</b> live postings</p>
          ${status}
          <div class="cta-row">${acts.join("")}</div>
          ${p.cancel_at_period_end ? "" : `<p class="hint cancel-hint">${p.trialing
            ? "Ending the trial costs nothing. Your postings stay up until the trial's last day."
            : `Cancel any time, no fees. Your plan runs until ${esc(fmtDate(p.paid_through))}, then your postings come down, and you aren't billed again.`}</p>`}
          <form class="invoice-switch" hidden novalidate>
            <div class="row-2">
              <div class="field"><label for="sw-billing-email">Send invoices to</label><input id="sw-billing-email" name="billing_email" type="email" placeholder="ap@yourbank.com"><span class="hint">Leave blank to keep the current billing email.</span></div>
              <div class="field"><label for="sw-po">PO number (optional)</label><input id="sw-po" name="po_number" maxlength="40"></div>
            </div>
            <div class="cta-row"><button class="btn" type="submit">Switch to invoice billing</button><button class="linkish" type="button" data-cancel-switch>Never mind</button></div>
          </form>
        </div>${planLadder(p.active_postings, { ...T, interval: p.interval })}</section>`;
    }

    function tabPostings(body) {
      body.innerHTML = `
        ${planPanel()}
        <div class="table-wrap"><table class="stack-table">
          <thead><tr><th>Job</th><th>Status</th><th class="num">Views</th><th class="num">Applicants</th><th class="num">Apply rate</th><th>Actions</th></tr></thead>
          <tbody>${d.jobs.some((j) => !j.removed) ? d.jobs.filter((j) => !j.removed).map((j) => {
            const s = jobStatus(j);
            const acts = [];
            if (j.status === "open") acts.push(`<a href="${jobHref(j.id)}">View</a>`);
            if (j.status !== "closed") acts.push(`<a href="#edit-${j.id}">Edit</a>`);
            acts.push(`<button class="linkish" data-dup="${j.id}" type="button">Duplicate</button>`);
            if (j.applications) acts.push(`<button class="linkish" data-see-apps="${j.id}" type="button">Applicants</button>`);
            if (j.status === "pending") acts.push(`<button class="linkish" data-act="publish" data-id="${j.id}" type="button">Publish</button>`);
            else if (j.status === "open") acts.push(`<button class="linkish danger" data-act="close" data-id="${j.id}" type="button">Close</button>`);
            else if (j.status === "closed" && j.closed_by !== "admin") acts.push(`<button class="linkish" data-act="publish" data-id="${j.id}" type="button">Reopen</button>`);
            if (j.status === "pending" && !j.applications) acts.push(`<button class="linkish danger" data-act="remove" data-kind="delete" data-id="${j.id}" type="button">Delete</button>`);
            else if (j.status !== "open") acts.push(`<button class="linkish danger" data-act="remove" data-kind="hide" data-apps="${j.applications}" data-id="${j.id}" type="button">Remove</button>`);
            const rate = j.views ? Math.round((j.applications / j.views) * 1000) / 10 + "%" : "—";
            return `<tr>
              <td data-label="Job"><b>${esc(j.title)}</b><br><span class="source-note">${esc(j.location)} · posted ${esc(fmtDate(j.posted_at))}</span></td>
              <td data-label="Status"><span class="status-pill${s.bad ? " bad" : ""}">${esc(s.label)}</span></td>
              <td data-label="Views" class="num">${j.views.toLocaleString()}</td>
              <td data-label="Applicants" class="num">${j.applications}${j.new_applications ? ` <span class="new-dot">${j.new_applications} new</span>` : ""}</td>
              <td data-label="Apply rate" class="num">${rate}</td>
              <td data-label="Actions" class="acts">${acts.join(" ")}</td></tr>`;
          }).join("") : `<tr><td colspan="6" class="source-note">No postings yet. <a href="#post">Post your first job</a>.</td></tr>`}</tbody>
        </table></div>
        <p class="source-note">${esc(planSentence())} <b>Close</b> takes a posting down right away; your next bill adjusts automatically and this month isn't refunded, so reopening or posting a replacement this month costs nothing more. <b>Duplicate</b> starts a new posting pre-filled from an old one. <b>Delete</b> gets rid of a draft; <b>Remove</b> takes a closed posting off this list and keeps its applicants.</p>`;
      body.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", async () => {
        if (b.dataset.act === "close" && !confirmInline(b, "Close this posting? It comes off the site now. Your next bill drops to match; this month isn't refunded.")) return;
        if (b.dataset.act === "remove") {
          const apps = Number(b.dataset.apps || 0);
          if (!confirmInline(b, b.dataset.kind === "delete" ? "Delete this draft for good? This can't be undone."
            : `Remove this posting from your list?${apps ? ` Its ${apps} applicant${apps === 1 ? "" : "s"} stay in the Applicants tab.` : ""} This can't be undone.`)) return;
          b.disabled = true;
          try {
            const r = await api(`/api/employer/jobs/${b.dataset.id}/remove`, { method: "POST", auth: true });
            state.pendingFlash = [r.deleted ? "Draft deleted." : "Posting removed from your list."];
            await viewDashboard("postings");
            if (state.pendingFlash) { const [t] = state.pendingFlash; state.pendingFlash = null; flash(t); }
          } catch (err) { b.disabled = false; say(err.message); }
          return;
        }
        const confirm = b.dataset.upgradeArmed === "1";
        b.disabled = true;
        try {
          const r = await api(`/api/employer/jobs/${b.dataset.id}/${b.dataset.act}`, { method: "POST", auth: true, body: JSON.stringify({ confirm }) });
          if (r.url) { location.href = r.url; return; }
          if (r.needs_confirm) {
            // Moving up a tier: say what it costs, and make the next click the confirmation.
            b.disabled = false;
            b.dataset.upgradeArmed = "1";
            b.textContent = `Confirm: publish at ${fmtMoney(r.to_cents)}${perUnit(r.interval)}`;
            say(`This makes ${r.count} live postings, so your plan moves from ${fmtMoney(r.from_cents)} to ${fmtMoney(r.to_cents)}/${perWord(r.interval)}. ${r.trialing ? "Nothing is charged during your free trial." : `The prorated difference for the rest of this ${perWord(r.interval)} is ${r.invoice ? "invoiced" : "charged"} today.`} Click again to confirm.`);
            return;
          }
          await loadJobs();
          state.pendingFlash = r.trial ? ["Published. Your free trial has started."] : r.invoice ? ["Published. Stripe will email your invoice shortly."]
            : r.upgraded ? [`Published. Your plan is now ${fmtMoney(r.monthly_cents)}/${perWord(r.interval)}.`] : null;
          viewDashboard("postings");
          if (state.pendingFlash) { const [t] = state.pendingFlash; state.pendingFlash = null; flash(t); }
        } catch (err) { b.disabled = false; say(err.message); }
      }));
      body.querySelectorAll("[data-plan]").forEach((b) => b.addEventListener("click", async () => {
        if (b.dataset.plan === "cancel" && !confirmInline(b, d.plan.trialing ? `End your free trial? Your postings stay up until ${fmtDate(d.plan.trial_end)}, then come down. No charge.` : `Cancel your plan? It runs until ${fmtDate(d.plan.paid_through)}, then all your postings come down.`)) return;
        b.disabled = true;
        try {
          await api(`/api/employer/plan/${b.dataset.plan}`, { method: "POST", auth: true });
          viewDashboard("postings");
        } catch (err) { b.disabled = false; say(err.message); }
      }));
      const switchBilling = async (payload, b) => {
        if (b) b.disabled = true;
        try {
          await api("/api/employer/plan/billing", { method: "POST", auth: true, body: JSON.stringify(payload) });
          state.pendingFlash = [payload.interval === "year" ? (d.plan.trialing ? "Switched to yearly. Nothing is charged until your free trial ends." : "Switched to yearly. Stripe has billed the year, less credit for the unused part of this month.")
            : payload.collection === "invoice" ? "Switched to invoice billing. Stripe will email invoices to your billing contact."
            : "Switched to card billing. Add or check your card under Cards & invoices."];
          await viewDashboard("postings");
        } catch (err) { if (b) b.disabled = false; say(err.message); }
      };
      body.querySelectorAll("[data-billing]").forEach((b) => b.addEventListener("click", () => {
        const what = b.dataset.billing;
        if (what === "invoice") { body.querySelector(".invoice-switch").hidden = false; body.querySelector("#sw-billing-email").focus(); return; }
        if (what === "year" && !confirmInline(b, d.plan.trialing
          ? `Switch to yearly: ${fmtMoney(planCost(Math.max(1, d.plan.active_postings), PLAN.yearly || PLAN))}/year after your trial. Nothing is charged now. Click again to confirm.`
          : `Switch to yearly: ${fmtMoney(planCost(Math.max(1, d.plan.active_postings), PLAN.yearly || PLAN))} for the year, ${d.plan.collection === "invoice" ? "invoiced" : "charged"} today, less credit for the rest of this month. Click again to confirm.`)) return;
        switchBilling(what === "year" ? { interval: "year" } : { collection: "card" }, b);
      }));
      const inv = body.querySelector(".invoice-switch");
      if (inv) {
        inv.querySelector("[data-cancel-switch]").addEventListener("click", () => { inv.hidden = true; });
        inv.addEventListener("submit", (e) => {
          e.preventDefault();
          const fd = new FormData(inv);
          const email = String(fd.get("billing_email") || "").trim();
          if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return say("Check the email address for invoices.");
          switchBilling({ collection: "invoice", billing_email: email, po_number: fd.get("po_number") }, inv.querySelector("button[type=submit]"));
        });
      }
      body.querySelectorAll("[data-dup]").forEach((b) => b.addEventListener("click", () => { state.duplicateFrom = b.dataset.dup; location.hash = "post"; }));
      body.querySelectorAll("[data-see-apps]").forEach((b) => b.addEventListener("click", () => goTab("applicants", { appFilter: b.dataset.seeApps, appStage: "" })));
    }

    // A second click confirms a destructive action, instead of a browser pop-up.
    function confirmInline(btn, text) {
      if (btn.dataset.armed) return true;
      btn.dataset.armed = "1";
      const original = btn.textContent;
      btn.textContent = "Click again to confirm";
      say(text);
      setTimeout(() => { delete btn.dataset.armed; btn.textContent = original; }, 5000);
      return false;
    }

    // ----- Applicants -----
    function tabApplicants(body) {
      state.appSearch ||= "";
      body.innerHTML = `
        <div class="filters app-filters">
          <input id="ap-q" type="search" placeholder="Search name or email" aria-label="Search applicants" value="${esc(state.appSearch)}">
          <select id="ap-job" aria-label="Posting"><option value="">All postings</option>${d.jobs.map((j) => `<option value="${j.id}"${String(j.id) === String(state.appFilter || "") ? " selected" : ""}>${esc(j.title)}</option>`).join("")}</select>
          <select id="ap-stage" aria-label="Stage"><option value="">All stages</option>${options(STAGES, state.appStage || "")}</select>
          <select id="ap-sort" aria-label="Sort"><option value="new">Newest first</option><option value="rating"${state.appSort === "rating" ? " selected" : ""}>Highest rated</option></select>
          <button class="btn secondary" id="ap-export" type="button">Export CSV</button>
        </div>
        <label class="check-line agent-line"><input type="checkbox" id="ap-notify"${state.appNotify === false ? "" : " checked"}>
          Hiring Agent: email candidates when I move them to Reviewing, Interview or Not selected</label>
        <p class="source-note" id="ap-count"></p>
        <div id="ap-list" class="app-list"></div>`;
      const draw = () => {
        const q = state.appSearch.toLowerCase();
        let list = d.applications.filter((a) =>
          (!state.appFilter || String(a.job_id) === String(state.appFilter)) &&
          (!state.appStage || a.status === state.appStage) &&
          (!q || `${a.name} ${a.email}`.toLowerCase().includes(q)));
        if (state.appSort === "rating") list = [...list].sort((a, b) => (b.rating || 0) - (a.rating || 0));
        document.getElementById("ap-count").textContent = d.applications.length
          ? `${list.length} of ${d.applications.length} applicants` : "";
        document.getElementById("ap-list").innerHTML = list.length ? list.map((a) => `
          <article class="app-card${a.status === "new" ? " is-new" : ""}" data-app-card="${a.id}">
            <div class="app-top">
              <div><b class="app-name">${esc(a.name)}</b> <span class="source-note">applied for ${esc(a.job_title)} · ${esc(fmtDate(a.created_at))}</span>
                ${replyClock(a)}</div>
              <div class="app-controls">
                <div class="stars" role="group" aria-label="Rating">${[1, 2, 3, 4, 5].map((i) => `<button type="button" data-rate="${i}" aria-label="${i} star${i > 1 ? "s" : ""}" class="${i <= (a.rating || 0) ? "on" : ""}">★</button>`).join("")}</div>
                <select class="stage" data-app="${a.id}" aria-label="Stage for ${esc(a.name)}">${options(STAGES, a.status)}</select>
              </div>
            </div>
            <div class="app-contact">
              <a href="mailto:${esc(a.email)}">${esc(a.email)}</a>${a.phone ? ` · <a href="tel:${esc(a.phone)}">${esc(a.phone)}</a>` : ""}
              ${a.linkedin_url ? ` · <a href="${esc(a.linkedin_url)}" target="_blank" rel="noopener">LinkedIn</a>` : ""}
              ${a.has_resume ? ` · <button class="linkish" data-resume="${a.id}" data-name="${esc(a.resume_name)}" type="button">Résumé (${esc(a.resume_name || "file")}${a.resume_size ? `, ${fmtSize(a.resume_size)}` : ""})</button>` : ""}
              ${a.resume_url ? ` · <a href="${esc(a.resume_url)}" target="_blank" rel="noopener">Résumé link</a>` : ""}
            </div>
            ${a.nmls_id ? `<div class="app-nmls">${nmlsBadge(a.nmls_id, a.nmls_status)}</div>` : ""}
            ${a.cover_note ? `<details><summary>Their note</summary><p class="prose">${esc(a.cover_note)}</p></details>` : ""}
            <details class="reply-box" data-reply-box><summary>Reply to ${esc(firstWord(a.name))}${a.last_reply_at ? ` <span class="source-note">(last replied ${esc(fmtDate(a.last_reply_at))})</span>` : ""}</summary>
              <div class="cta-row"><button class="btn secondary" data-draft type="button">Draft reply</button>
                <span class="source-note">The Hiring Agent drafts a reply for this stage. Edit anything, then send.</span></div>
              <div class="field"><label>Subject<input data-reply-subject maxlength="150"></label></div>
              <div class="field"><label>Message<textarea data-reply-message rows="7" maxlength="5000"></textarea></label></div>
              <div class="cta-row"><button class="btn" data-send-reply type="button">Send to ${esc(firstWord(a.name))}</button>
                <span class="source-note">Sent from BankJobz with your email as reply-to, so answers come to you.</span></div>
            </details>
            <details${a.notes ? " open" : ""}><summary>Your private notes${a.notes ? "" : " (only your team sees these)"}</summary>
              <textarea data-notes rows="3" maxlength="5000" placeholder="Interview notes, follow-ups…">${esc(a.notes || "")}</textarea>
              <button class="btn secondary" data-save-notes type="button">Save notes</button>
            </details>
          </article>`).join("")
          : `<p class="source-note">${d.applications.length ? "No applicants match those filters." : "Applicants show up here, and in your inbox, as they apply."}</p>`;
        bindCards();
      };
      const saveNotes = async (card, patch) => {
        const app = d.applications.find((x) => String(x.id) === card.dataset.appCard);
        const next = { notes: app.notes || "", rating: app.rating ?? null, ...patch };
        await api(`/api/employer/applications/${app.id}/notes`, { method: "POST", auth: true, body: JSON.stringify(next) });
        Object.assign(app, next);
      };
      const bindCards = () => {
        body.querySelectorAll("[data-resume]").forEach((b) => b.addEventListener("click", () => downloadResume(b.dataset.resume, b.dataset.name, b)));
        body.querySelectorAll("select.stage").forEach((s) => s.addEventListener("change", async () => {
          s.disabled = true;
          try {
            const notify = document.getElementById("ap-notify")?.checked !== false;
            const r = await api(`/api/employer/applications/${s.dataset.app}/status`, { method: "POST", auth: true, body: JSON.stringify({ status: s.value, notify }) });
            const app = d.applications.find((x) => String(x.id) === s.dataset.app);
            d.pipeline[app.status]--; d.pipeline[s.value]++;
            app.status = s.value;
            if (s.value !== "new") app.first_response_at ||= new Date().toISOString();
            const card = s.closest(".app-card");
            card.classList.toggle("is-new", s.value === "new");
            card.querySelector(".reply-clock")?.remove();
            say(`${app.name} moved to ${STAGES[s.value]}.${r.notified ? " The Hiring Agent emailed them the update." : ""}`);
          } catch (err) { say(err.message); }
          s.disabled = false;
        }));
        body.querySelectorAll("[data-reply-box]").forEach((box) => {
          const card = box.closest("[data-app-card]");
          const app = d.applications.find((x) => String(x.id) === card.dataset.appCard);
          const subj = box.querySelector("[data-reply-subject]"), msgEl = box.querySelector("[data-reply-message]");
          const draft = async (b) => {
            b.disabled = true; b.textContent = "Drafting…";
            try {
              const r = await api(`/api/employer/applications/${app.id}/draft`, { method: "POST", auth: true, body: JSON.stringify({ stage: app.status }) });
              subj.value = r.subject; msgEl.value = r.message;
            } catch (err) { say(err.message); }
            b.disabled = false; b.textContent = "Draft again";
          };
          box.addEventListener("toggle", () => { if (box.open && !msgEl.value) draft(box.querySelector("[data-draft]")); });
          box.querySelector("[data-draft]").addEventListener("click", (e) => draft(e.currentTarget));
          box.querySelector("[data-send-reply]").addEventListener("click", async (e) => {
            const b = e.currentTarget;
            b.disabled = true;
            try {
              await api(`/api/employer/applications/${app.id}/reply`, { method: "POST", auth: true, body: JSON.stringify({ subject: subj.value, message: msgEl.value }) });
              app.first_response_at ||= new Date().toISOString();
              app.last_reply_at = new Date().toISOString();
              card.querySelector(".reply-clock")?.remove();
              box.open = false; msgEl.value = "";
              say(`Reply sent to ${app.name}.`);
            } catch (err) { say(err.message); }
            b.disabled = false;
          });
        });
        document.getElementById("ap-notify")?.addEventListener("change", (e) => { state.appNotify = e.target.checked; });
        body.querySelectorAll("[data-rate]").forEach((b) => b.addEventListener("click", async () => {
          const card = b.closest("[data-app-card]");
          const app = d.applications.find((x) => String(x.id) === card.dataset.appCard);
          const val = Number(b.dataset.rate) === app.rating ? null : Number(b.dataset.rate); // click again to clear
          try {
            await saveNotes(card, { rating: val });
            card.querySelectorAll("[data-rate]").forEach((x) => x.classList.toggle("on", Number(x.dataset.rate) <= (val || 0)));
            say(val ? `Rated ${app.name} ${val}/5.` : `Cleared ${app.name}'s rating.`);
          } catch (err) { say(err.message); }
        }));
        body.querySelectorAll("[data-save-notes]").forEach((b) => b.addEventListener("click", async () => {
          const card = b.closest("[data-app-card]");
          b.disabled = true;
          try { await saveNotes(card, { notes: card.querySelector("[data-notes]").value }); say("Notes saved."); }
          catch (err) { say(err.message); }
          b.disabled = false;
        }));
      };
      document.getElementById("ap-q").addEventListener("input", (e) => { state.appSearch = e.target.value; draw(); });
      document.getElementById("ap-job").addEventListener("change", (e) => { state.appFilter = e.target.value; draw(); });
      document.getElementById("ap-stage").addEventListener("change", (e) => { state.appStage = e.target.value; draw(); });
      document.getElementById("ap-sort").addEventListener("change", (e) => { state.appSort = e.target.value; draw(); });
      document.getElementById("ap-export").addEventListener("click", (e) => {
        const p = new URLSearchParams();
        if (state.appFilter) p.set("job_id", state.appFilter);
        if (state.appStage) p.set("status", state.appStage);
        downloadAuthed(`/api/employer/applications.csv?${p}`, `bankjobz-applicants-${new Date().toISOString().slice(0, 10)}.csv`, e.target);
      });
      draw();
    }

    // ----- Talent pool -----
    function tabTalent(body) {
      body.innerHTML = `
        <p class="source-note">Candidates who opted in, shown anonymously — no names or contact details. Invite one to a posting and they get an email with your role; you only learn who they are if they apply. Included while you have a live posting.</p>
        <div class="filters talent-filters">
          <select id="t-cat" aria-label="Department"><option value="">Any department</option>${options(CATEGORIES, "")}</select>
          <input id="t-state" maxlength="2" placeholder="State, e.g. AL" aria-label="State" style="text-transform:uppercase">
          <select id="t-core" aria-label="Core system"><option value="">Any core system</option>${options(CORE_SYSTEMS, "")}</select>
          <select id="t-lic" aria-label="License"><option value="">Any license</option>${options(LICENSES, "")}</select>
          <label class="chip-check t-nmls"><input type="checkbox" id="t-nmls"><span>NMLS verified only</span></label>
          <button class="btn secondary" id="t-load" type="button">Browse candidates</button>
        </div>
        <div id="talent-list" class="talent-list"></div>`;
      document.getElementById("t-load").addEventListener("click", async () => {
        const list = document.getElementById("talent-list");
        list.innerHTML = `<p class="source-note">Looking through the pool…</p>`;
        const params = new URLSearchParams();
        const cat = document.getElementById("t-cat").value, st = document.getElementById("t-state").value.trim();
        const core = document.getElementById("t-core").value, lic = document.getElementById("t-lic").value;
        if (cat) params.set("category", cat);
        if (st) params.set("state", st);
        if (core) params.set("core_system", core);
        if (lic) params.set("license", lic);
        if (document.getElementById("t-nmls").checked) params.set("nmls", "verified");
        let r;
        try { r = await api("/api/employer/talent?" + params, { auth: true }); }
        catch (err) { list.innerHTML = `<p class="msg error">${esc(err.message)}</p>`; return; }
        if (!r.candidates.length) {
          list.innerHTML = `<p class="source-note">No candidates match those filters yet. The pool grows as job seekers opt in — try fewer filters or check back.</p>`;
          return;
        }
        list.innerHTML = r.candidates.map((c) => `
          <div class="talent-card">
            <div class="t-main">
              <b>${esc(c.location || "Location not given")}</b> · ${esc({ any: "Any arrangement", onsite: "On-site", hybrid: "Hybrid", remote: "Remote" }[c.work_mode_pref] || "")}${c.has_resume ? " · Résumé on file" : ""}
              <span class="tags">${c.nmls_verified ? nmlsBadge(null, "verified", { link: false }) : ""}${(c.categories || []).map((k) => `<span class="tag">${esc(CATEGORIES[k] || k)}</span>`).join("")}
                ${(c.core_systems || []).map((k) => `<span class="tag direct">${esc(CORE_SYSTEMS[k] || k)}</span>`).join("")}
                ${(c.licenses || []).map((k) => `<span class="tag">${esc(LICENSES[k] || k)}</span>`).join("")}</span>
              ${c.summary ? `<p class="t-summary">${esc(c.summary)}</p>` : ""}
            </div>
            <div class="t-invite">
              <select data-tjob aria-label="Posting to invite them to">${r.jobs.map((j) => `<option value="${j.id}"${(c.invited_job_ids || []).includes(j.id) ? " disabled" : ""}>${esc(j.title)}</option>`).join("")}</select>
              <input data-tnote maxlength="200" placeholder="Optional note to the candidate">
              <button class="btn" data-invite="${c.id}" type="button">Invite to apply</button>
            </div>
          </div>`).join("");
        list.querySelectorAll("[data-invite]").forEach((b) => b.addEventListener("click", async () => {
          const card = b.closest(".talent-card");
          b.disabled = true;
          b.textContent = "Inviting…";
          try {
            const res = await api(`/api/employer/talent/${b.dataset.invite}/invite`, { method: "POST", auth: true,
              body: JSON.stringify({ job_id: card.querySelector("[data-tjob]").value, note: card.querySelector("[data-tnote]").value }) });
            card.querySelector(".t-invite").innerHTML = `<span class="status-pill">${res.duplicate ? "Already invited" : "Invited — they'll get an email"}</span>`;
          } catch (err) {
            b.disabled = false;
            b.textContent = "Invite to apply";
            say(err.message);
          }
        }));
      });
    }

    // ----- Account & security -----
    // Plan & billing, on the Account tab: where people look to cancel. Shown in every state.
    function billingPanel() {
      const p = d.plan || {};
      const portal = d.account?.has_billing
        ? `<button class="btn secondary" type="button" data-portal>Cards &amp; invoices</button>` : "";
      let text, acts = [];
      if (!p.live) {
        text = `<p>No active plan, so there's nothing to cancel and you aren't being billed.${d.account?.has_billing ? " Past invoices and saved cards are under Cards &amp; invoices." : ""}</p>`;
      } else if (p.cancel_at_period_end) {
        text = `<p><b>Your plan is cancelled.</b> It runs until ${esc(fmtDate(p.paid_through))}, then your postings come down. You won't be billed again.</p>`;
        acts.push(`<button class="btn secondary" type="button" data-plan="resume">Keep my plan</button>`);
      } else {
        const how = `${p.interval === "year" ? "Yearly" : "Monthly"} plan, ${p.collection === "invoice" ? "paid by invoice" : "paid by card"}`;
        text = p.trialing
          ? `<p>${how}. <b>Free trial until ${esc(fmtDate(p.trial_end))}.</b> Ending the trial costs nothing; your postings stay up until its last day.</p>`
          : `<p>${how}. Next ${p.collection === "invoice" ? "invoice" : "bill"}: ${fmtMoney(p.next_bill_cents)} on ${esc(fmtDate(p.paid_through))}. Cancel any time, no fees: the plan runs until then, your postings come down, and you aren't billed again.</p>`;
        acts.push(`<button class="btn secondary btn-danger" type="button" data-plan="cancel">${p.trialing ? "End free trial" : "Cancel plan"}</button>`);
      }
      if (portal) acts.push(portal);
      return `<section class="panel billing-panel" id="billing-panel"><h2 class="dash-title">Plan &amp; billing</h2>${text}
        ${acts.length ? `<div class="cta-row">${acts.join("")}</div>` : ""}<div class="msg" id="billing-msg" hidden></div></section>`;
    }

    // ----- Plan & billing -----
    // ---- Onboarding: offer letter, background check, first-day details, welcome email, checklist
    async function tabOnboarding(body) {
      body.innerHTML = `<p class="source-note">Loading…</p>`;
      let o;
      try { o = await api("/api/employer/onboarding", { auth: true }); }
      catch (err) { body.innerHTML = `<p class="msg error">${esc(err.message)}</p>`; return; }
      const notice = new URLSearchParams(location.search).get("checkr");
      if (notice) {
        history.replaceState(null, "", location.pathname + location.hash);
        say({ connected: "Checkr is connected. You can order background checks from each hire below.",
          pending: "Checkr is connected. Checkr is reviewing your account; ordering opens as soon as it's approved, usually within a business day.",
          expired: "That Checkr link expired. Click Connect again.", "in-use": "That Checkr account is already connected to another BankJobz account.",
          error: "Checkr didn't finish connecting. Try again." }[notice] || "");
      }
      const ck = o.checkr;
      const checkrPanel = !ck.available ? "" : `
        <section class="panel checkr-panel">
          <div class="dash-head"><h2>Background and credit checks</h2>
            ${ck.connected ? `<span class="tag ${ck.credentialed ? "promise" : ""}">${ck.credentialed ? "Checkr connected" : "Checkr reviewing your account"}</span>` : ""}</div>
          ${ck.connected ? `<p class="source-note">Order checks from each hire below. Checkr emails the candidate to give consent and their details, and bills your Checkr account. Reports and any adverse action steps are in your <a href="${esc(ck.dashboard)}" target="_blank" rel="noopener">Checkr dashboard</a>.
              <button class="linkish" id="ck-off" type="button">Disconnect</button></p>`
            : `<p>Run criminal, credit and employment checks through <b>Checkr</b>, right from here. Checkr handles the candidate's consent and the FCRA paperwork, and bills you directly. BankJobz never sees Social Security numbers or report details.</p>
              <div class="cta-row"><button class="btn" id="ck-signup" type="button">Create a Checkr account</button>
                <button class="btn secondary" id="ck-signin" type="button">I already use Checkr</button></div>`}
          <details class="ck-law"><summary>Before you order</summary>
            <p class="source-note">Some states and cities only allow a criminal background check after a conditional offer, so send the offer letter first. Some also limit employment credit checks, though most have exceptions for financial institutions. Check what applies where the job is. This isn't legal advice.</p></details>
        </section>`;
      const stageLabel = { offer: "Offer", hired: "Hired" };
      const offerLine = (f) => !f ? "Not sent yet."
        : f.status === "accepted" ? `Accepted ${esc(fmtDate(f.responded_at))}, signed “${esc(f.signature_name)}”.`
        : f.status === "declined" ? `Declined ${esc(fmtDate(f.responded_at))}.${f.decline_reason ? ` Their note: “${esc(f.decline_reason)}”` : ""}`
        : f.status === "withdrawn" ? "Withdrawn." : f.status === "expired" ? `Expired ${esc(fmtDate(f.expires_at))} without a reply.`
        : `Sent ${esc(fmtDate(f.sent_at))}${f.viewed_at ? ", opened" : ""}. Waiting for a reply (expires ${esc(fmtDate(f.expires_at))}).`;
      const checkLine = (c) => `${esc(c.package_name || c.package)}: <b>${esc({ invited: "invitation sent to the candidate", pending: "in progress",
        complete: c.result === "clear" ? "Clear" : c.result === "consider" ? "Consider (review in Checkr)" : "complete", suspended: "on hold (Checkr needs something)",
        dispute: "disputed by the candidate", canceled: "canceled", expired: "invitation expired" }[c.status] || c.status)}</b> · ordered ${esc(fmtDate(c.created_at))}`;
      const card = (h) => {
        const done = h.items.filter((i) => i.done_at).length;
        return `<article class="panel hire-card" data-hire="${h.id}">
          <div class="hire-top"><div><b class="app-name">${esc(h.name)}</b> <span class="source-note">${esc(h.title)} · ${esc(h.location)}</span></div>
            <div><span class="tag">${stageLabel[h.status]}</span> <span class="hire-progress">${done} of ${h.items.length} done</span></div></div>
          <div class="progress-bar" aria-hidden="true"><span style="width:${Math.round((done / h.items.length) * 100)}%"></span></div>

          <details class="hire-sec" data-sec="details"${h.start_date ? "" : " open"}><summary>First-day details${h.start_date ? ` <span class="source-note">· starts ${esc(fmtDate(h.start_date + "T12:00:00Z"))}</span>` : ""}</summary>
            <form class="form hire-form" data-details>
              <div class="grid2">
                <label>Start date<input type="date" name="start_date" value="${esc(h.start_date || "")}"></label>
                <label>Start time<input name="start_time" maxlength="40" placeholder="8:30 a.m." value="${esc(h.start_time || "")}"></label>
              </div>
              <label>Where to report<input name="report_location" maxlength="300" placeholder="Main branch, 201 Court St, Florence, AL" value="${esc(h.report_location || "")}"></label>
              <div class="grid2">
                <label>Ask for<input name="report_to" maxlength="120" placeholder="Morgan Hale, Branch Manager" value="${esc(h.report_to || "")}"></label>
                <label>Department<input name="department" maxlength="120" placeholder="Retail banking" value="${esc(h.department || "")}"></label>
              </div>
              <label>What to bring<textarea name="what_to_bring" rows="2" maxlength="600" placeholder="Two forms of ID for your I-9, a voided check for direct deposit">${esc(h.what_to_bring || "")}</textarea></label>
              <div class="grid2">
                <label>Pay<input name="pay_rate" inputmode="decimal" placeholder="52000 or 19.50" value="${h.pay_rate ?? ""}"></label>
                <label>Per<select name="pay_basis"><option value="year"${h.pay_basis !== "hour" ? " selected" : ""}>Year</option><option value="hour"${h.pay_basis === "hour" ? " selected" : ""}>Hour</option></select></label>
              </div>
              <div class="cta-row"><button class="btn" type="submit">Save details</button></div>
            </form>
          </details>

          <details class="hire-sec" data-sec="offer"${h.offer?.status === "accepted" ? "" : ""}><summary>Offer letter <span class="source-note">· ${offerLine(h.offer)}</span></summary>
            ${h.offer?.status === "accepted" ? `<p class="source-note">${offerLine(h.offer)}</p>` : `
              <p class="source-note">The candidate gets a private link to read the letter and accept it by typing their name. You'll get an email when they answer.</p>
              <div class="cta-row"><button class="btn secondary" type="button" data-offer-draft>${h.offer ? "Write a new letter" : "Write offer letter"}</button>
                ${h.offer?.status === "sent" ? `<button class="linkish danger" type="button" data-offer-withdraw>Withdraw offer</button>` : ""}</div>
              <div class="offer-edit" hidden>
                <label class="field">Letter<textarea data-offer-body rows="16" maxlength="12000"></textarea></label>
                <div class="cta-row"><button class="btn" type="button" data-offer-send>Send to ${esc(h.name.split(/\s+/)[0])}</button>
                  <span class="source-note">Sent from BankJobz with your email as reply-to.</span></div>
              </div>`}
          </details>

          ${ck.available ? `<details class="hire-sec" data-sec="check"><summary>Background check <span class="source-note">· ${h.checks.length ? checkLine(h.checks[0]).replace(/<[^>]+>/g, "") : "none yet"}</span></summary>
            ${h.checks.length ? `<ul class="check-list">${h.checks.map((c) => `<li>${checkLine(c)} · <a href="${esc(ck.dashboard)}/candidates/${esc(c.checkr_candidate_id)}" target="_blank" rel="noopener">Open in Checkr</a></li>`).join("")}</ul>` : ""}
            ${!ck.connected ? `<p class="source-note">Connect Checkr above to order checks.</p>`
              : !ck.credentialed ? `<p class="source-note">Ordering opens when Checkr approves your account.</p>`
              : `<div class="cta-row order-row"><select data-pkg aria-label="Checkr package"><option value="">Loading your Checkr packages…</option></select>
                  <button class="btn" type="button" data-order disabled>Order check</button></div>
                <p class="source-note">Checkr emails ${esc(h.name.split(/\s+/)[0])} to give consent and enter their details. Results usually take one to three business days.</p>`}
          </details>` : ""}

          <details class="hire-sec" data-sec="welcome"><summary>Welcome email <span class="source-note">· ${h.welcome_sent_at ? `sent ${esc(fmtDate(h.welcome_sent_at))}${h.reminder_sent_at ? ", reminder sent" : ", reminder goes the day before"}` : "not sent"}</span></summary>
            <p class="source-note">Sends ${esc(h.name.split(/\s+/)[0])} their start date and time, where to go, who to ask for and what to bring. BankJobz sends a reminder the day before they start.</p>
            <div class="cta-row"><button class="btn secondary" type="button" data-welcome${h.start_date ? "" : " disabled"}>${h.welcome_sent_at ? "Send again" : "Send welcome email"}</button>
              ${h.start_date ? "" : `<span class="source-note">Save a start date first.</span>`}</div>
          </details>

          <details class="hire-sec" data-sec="checklist" open><summary>Checklist</summary>
            <ul class="hire-checklist">${h.items.map((i) => `<li>
              <label class="check-line"><input type="checkbox" data-item="${i.key}"${i.done_at ? " checked" : ""}${i.auto ? " disabled" : ""}>
                <span><b>${esc(i.label)}</b>${i.done_at ? ` <span class="source-note">· ${esc(fmtDate(i.done_at))}</span>` : ""}<br>
                <span class="source-note">${esc(i.help)}${i.link ? ` <a href="${esc(i.link)}" target="_blank" rel="noopener">Look up</a>` : ""}</span></span></label></li>`).join("")}</ul>
          </details>
        </article>`;
      };
      body.innerHTML = `
        <div class="dash-head"><h2 class="dash-title">Onboarding</h2>
          ${o.hires.length ? `<button class="btn secondary" id="ob-export" type="button">Download new-hire file</button>` : ""}</div>
        <p class="source-note">Everyone at the Offer or Hired stage. ${o.hires.length ? "The new-hire file is a CSV you can import into ADP, Paylocity, Paycom, UKG or most payroll and HR systems." : ""}</p>
        ${checkrPanel}
        ${o.hires.length ? o.hires.map(card).join("") : `<div class="panel empty-state"><p><b>No hires yet.</b> When you move an applicant to <i>Offer</i> on the Applicants tab, they show up here with an offer letter, background check, first-day details and a checklist.</p></div>`}`;
      // Keep sections the manager had open across redraws.
      const reopen = state.obOpen || {};
      body.querySelectorAll(".hire-card").forEach((c) => (reopen[c.dataset.hire] || []).forEach((s) => { const d = c.querySelector(`[data-sec="${s}"]`); if (d) d.open = true; }));
      const redraw = (hireId) => {
        const c = body.querySelector(`[data-hire="${hireId}"]`);
        if (c) state.obOpen = { ...(state.obOpen || {}), [hireId]: [...c.querySelectorAll(".hire-sec[open]")].map((d) => d.dataset.sec) };
        tabOnboarding(body);
      };
      const act = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (err) { say(err.message); btn.disabled = false; } };

      document.getElementById("ob-export")?.addEventListener("click", (e) =>
        downloadAuthed("/api/employer/onboarding.csv", `bankjobz-new-hires-${new Date().toISOString().slice(0, 10)}.csv`, e.target));
      const connect = (mode) => async (e) => act(e.currentTarget, async () => {
        const r = await api("/api/employer/checkr/connect", { method: "POST", auth: true, body: JSON.stringify({ mode }) });
        location.href = r.url;
      });
      document.getElementById("ck-signup")?.addEventListener("click", connect("signup"));
      document.getElementById("ck-signin")?.addEventListener("click", connect("signin"));
      document.getElementById("ck-off")?.addEventListener("click", (e) => {
        if (!confirmInline(e.currentTarget, "Click again to disconnect Checkr")) return;
        act(e.currentTarget, async () => { await api("/api/employer/checkr/disconnect", { method: "POST", auth: true }); say("Checkr disconnected."); tabOnboarding(body); });
      });

      let pkgs = null;
      const pkgSelects = body.querySelectorAll("[data-pkg]");
      if (pkgSelects.length) {
        api("/api/employer/checkr/packages", { auth: true }).then((r) => {
          pkgs = r.packages;
          pkgSelects.forEach((sel) => {
            sel.innerHTML = pkgs.length ? `<option value="">Choose a package…</option>` + pkgs.map((p, i) => `<option value="${i}">${esc(p.name)}${p.node_name ? ` (${esc(p.node_name)})` : ""}</option>`).join("")
              : `<option value="">No packages in your Checkr account yet</option>`;
            sel.addEventListener("change", () => { sel.closest(".order-row").querySelector("[data-order]").disabled = sel.value === ""; });
          });
        }).catch((err) => pkgSelects.forEach((sel) => { sel.innerHTML = `<option value="">${esc(err.message)}</option>`; }));
      }

      body.querySelectorAll(".hire-card").forEach((c) => {
        const id = c.dataset.hire;
        const base = `/api/employer/onboarding/${id}`;
        c.querySelector("[data-details]").addEventListener("submit", (e) => {
          e.preventDefault();
          const btn = e.currentTarget.querySelector("button[type=submit]");
          const f = Object.fromEntries(new FormData(e.currentTarget));
          act(btn, async () => { await api(base, { method: "PUT", auth: true, body: JSON.stringify(f) }); say("First-day details saved."); redraw(id); });
        });
        c.querySelector("[data-offer-draft]")?.addEventListener("click", (e) => act(e.currentTarget, async () => {
          const r = await api(`${base}/offer-draft`, { method: "POST", auth: true, body: "{}" });
          const box = c.querySelector(".offer-edit");
          box.hidden = false; box.querySelector("[data-offer-body]").value = r.body; box.querySelector("[data-offer-body]").focus();
          e.target.disabled = false;
        }));
        c.querySelector("[data-offer-send]")?.addEventListener("click", (e) => act(e.currentTarget, async () => {
          await api(`${base}/offer`, { method: "POST", auth: true, body: JSON.stringify({ body: c.querySelector("[data-offer-body]").value }) });
          say("Offer letter sent."); redraw(id);
        }));
        c.querySelector("[data-offer-withdraw]")?.addEventListener("click", (e) => {
          if (!confirmInline(e.currentTarget, "Click again to withdraw")) return;
          act(e.currentTarget, async () => { await api(`${base}/offer/withdraw`, { method: "POST", auth: true }); say("Offer withdrawn."); redraw(id); });
        });
        c.querySelector("[data-order]")?.addEventListener("click", (e) => act(e.currentTarget, async () => {
          const p = pkgs[Number(c.querySelector("[data-pkg]").value)];
          await api(`${base}/check`, { method: "POST", auth: true, body: JSON.stringify({ package: p.slug, package_name: p.name, node: p.node || null }) });
          say(`Background check ordered. Checkr is emailing the candidate.`); redraw(id);
        }));
        c.querySelector("[data-welcome]")?.addEventListener("click", (e) => act(e.currentTarget, async () => {
          await api(`${base}/welcome`, { method: "POST", auth: true }); say("Welcome email sent."); redraw(id);
        }));
        c.querySelectorAll("[data-item]").forEach((box) => box.addEventListener("change", async () => {
          try { await api(`${base}/checklist`, { method: "POST", auth: true, body: JSON.stringify({ key: box.dataset.item, done: box.checked }) }); redraw(id); }
          catch (err) { box.checked = !box.checked; say(err.message); }
        }));
      });
    }

    function tabBilling(body) {
      body.innerHTML = `${billingPanel()}
        <p class="source-note">To switch between monthly and yearly, or between card and invoice, use the Hiring plan box on
          <button class="linkish" type="button" data-goto-postings>Postings</button>. Questions about a bill: administrator@bankjobz.com.</p>`;
      body.querySelector("[data-goto-postings]").addEventListener("click", () => goTab("postings"));
      body.querySelector("[data-portal]")?.addEventListener("click", () => document.getElementById("billing")?.click());
      body.querySelectorAll("#billing-panel [data-plan]").forEach((b) => b.addEventListener("click", async () => {
        if (b.dataset.plan === "cancel" && !confirmInline(b, d.plan.trialing ? `End your free trial? Your postings stay up until ${fmtDate(d.plan.trial_end)}, then come down. No charge.` : `Cancel your plan? It runs until ${fmtDate(d.plan.paid_through)}, then all your postings come down.`)) return;
        b.disabled = true;
        try {
          await api(`/api/employer/plan/${b.dataset.plan}`, { method: "POST", auth: true });
          await viewDashboard("billing");
          flash(b.dataset.plan === "cancel" ? "Plan cancelled. You won't be billed again." : "Your plan will keep renewing.");
        } catch (err) { b.disabled = false; showMsg(document.getElementById("billing-msg"), err.message, true); }
      }));
    }

    async function tabAccount(body) {
      body.innerHTML = `
        <div class="acct-grid">
          <form class="panel form" id="account-form" novalidate>
            <h2 class="dash-title">Your details</h2>
            <div class="row-2">
              <div class="field"><label for="ac-name">Your name</label><input id="ac-name" name="contact_name" value="${esc(d.account?.contact_name || "")}" required></div>
              <div class="field"><label for="ac-title">Your title</label><input id="ac-title" name="contact_title" value="${esc(d.account?.contact_title || "")}" placeholder="HR Manager"></div>
            </div>
            <div class="row-2">
              <div class="field"><label for="ac-company">Institution name</label><input id="ac-company" name="company" value="${esc(d.account?.company || d.company)}" required>
                <span class="hint">Applies to new postings; live ones keep the name they were posted under.</span></div>
              <div class="field"><label for="ac-type">Type</label><select id="ac-type" name="institution_type">${options(INST, d.account?.institution_type || "bank")}</select></div>
            </div>
            <div class="row-2">
              <div class="field"><label for="ac-phone">Phone (optional)</label><input id="ac-phone" name="phone" type="tel" value="${esc(d.account?.phone || "")}"></div>
              <div class="field"><label>Sign-in &amp; notification email</label><input value="${esc(d.email)}" disabled></div>
            </div>
            <div class="cta-row"><button class="btn secondary" type="submit">Save details</button></div>
            <div class="msg" id="account-msg" hidden></div>
          </form>
          <div id="security-box" class="panel"><p class="source-note">Loading security settings…</p></div>
        </div>`;
      document.getElementById("account-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const msg = document.getElementById("account-msg");
        const data = Object.fromEntries(new FormData(e.currentTarget));
        if (!data.contact_name.trim() || !data.company.trim()) return showMsg(msg, "Your name and institution are required.", true);
        try {
          await api("/api/employer/account", { method: "PUT", auth: true, body: JSON.stringify(data) });
          Object.assign(d.account, data);
          showMsg(msg, "Details saved.", false);
        } catch (err) { showMsg(msg, err.message, true); }
      });
      await drawSecurity();
    }

    async function drawSecurity() {
      const box = document.getElementById("security-box");
      if (!box) return;
      let s;
      try { s = await api("/api/employer/security", { auth: true }); }
      catch (err) { if (err.status === 401) return signedOut(err.message); box.innerHTML = `<p class="msg error">${esc(err.message)}</p>`; return; }
      const app = s.mfa_method === "totp";
      const device = (ua) => {
        const u = String(ua || "");
        const browser = /Edg\//.test(u) ? "Edge" : /Chrome\//.test(u) ? "Chrome" : /Firefox\//.test(u) ? "Firefox" : /Safari\//.test(u) ? "Safari" : "Browser";
        const os = /iPhone|iPad/.test(u) ? "iPhone/iPad" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS X/.test(u) ? "Mac" : /Linux/.test(u) ? "Linux" : "device";
        return `${browser} on ${os}`;
      };
      box.innerHTML = `
        <h2 class="dash-title">Sign-in &amp; security</h2>
        <div class="sec-block">
          <h3>Second step at sign-in</h3>
          <p>${app ? `<span class="status-pill">Authenticator app</span> New devices ask for a code from your app. ${s.recovery_codes_left} recovery ${s.recovery_codes_left === 1 ? "code" : "codes"} left.`
            : `<span class="status-pill">Email code</span> New devices get a 6-digit code by email. An authenticator app (Microsoft or Google Authenticator) is stronger and works offline.`}</p>
          <div class="cta-row">${app
            ? `<button class="btn secondary" id="sec-newcodes" type="button">New recovery codes</button><button class="linkish danger" id="sec-totp-off" type="button">Turn off app, use email codes</button>`
            : `<button class="btn" id="sec-totp-on" type="button">Set up authenticator app</button>`}</div>
          <div id="sec-mfa-area"></div>
        </div>
        <div class="sec-block">
          <h3>Password</h3>
          <p class="source-note">${s.password_changed_at ? `Last changed ${esc(fmtDate(s.password_changed_at))}.` : ""} Changing it signs out your other devices.</p>
          <form class="form" id="sec-pw" novalidate>
            <div class="row-2">${pwField("a-curpw", "Current password", "current-password")}${pwField("a-nextpw", "New password", "new-password", "At least 10 characters.")}</div>
            <div class="cta-row"><button class="btn secondary" type="submit">Change password</button></div>
          </form>
        </div>
        <div class="sec-block">
          <h3>Where you're signed in</h3>
          <ul class="sessions">${s.sessions.map((x) => `<li>
            <span><b>${esc(device(x.user_agent))}</b>${x.current ? ' <span class="status-pill">This device</span>' : ""}<br>
            <span class="source-note">Signed in ${esc(fmtDate(x.created_at))} · last active ${esc(fmtDate(x.last_seen_at))}${x.ip ? ` · ${esc(x.ip)}` : ""}</span></span>
            ${x.current ? "" : `<button class="linkish danger" data-revoke="${x.id}" type="button">Sign out</button>`}</li>`).join("")}</ul>
          <div class="cta-row">
            ${s.sessions.length > 1 ? `<button class="btn secondary" id="sec-revoke-all" type="button">Sign out everywhere else</button>` : ""}
            ${s.trusted_devices ? `<button class="linkish" id="sec-forget" type="button">Forget ${s.trusted_devices} trusted ${s.trusted_devices === 1 ? "device" : "devices"} (ask for codes again)</button>` : ""}
          </div>
        </div>
        <div class="sec-block">
          <h3>Notifications</h3>
          <label class="check-line"><input type="checkbox" id="sec-notify"${s.notify_each_applicant ? " checked" : ""}> Email me each time someone applies</label>
          <p class="source-note">Off means applicants still arrive in your dashboard — you just won't get an email for each one.</p>
          <label class="check-line"><input type="checkbox" id="sec-agent"${s.agent_reminders === false ? "" : " checked"}> Hiring Agent reminders and weekly report</label>
          <p class="source-note">A nudge when applicants have waited 3 and 8 days, a check-in on quiet postings, and a Monday summary of views and applicants.</p>
        </div>
        <div class="msg" id="sec-msg" hidden></div>`;
      const msg = () => document.getElementById("sec-msg");
      box.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", () => {
        const input = document.getElementById(b.dataset.toggle);
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        b.textContent = show ? "Hide" : "Show";
      }));
      const askPassword = (area, label, onOk) => {
        area.innerHTML = `<form class="form inline-confirm" novalidate>${pwField("a-confirmpw", `Current password — ${label}`, "current-password")}
          <div class="cta-row"><button class="btn secondary" type="submit">Confirm</button><button class="linkish" type="button" data-cancel>Cancel</button></div></form>`;
        const f = area.querySelector("form");
        area.querySelector("[data-cancel]").addEventListener("click", () => (area.innerHTML = ""));
        area.querySelector("[data-toggle]").addEventListener("click", (e) => {
          const i = document.getElementById("a-confirmpw"); i.type = i.type === "password" ? "text" : "password";
          e.target.textContent = i.type === "password" ? "Show" : "Hide";
        });
        document.getElementById("a-confirmpw").focus();
        f.addEventListener("submit", async (e) => {
          e.preventDefault();
          try { await onOk(document.getElementById("a-confirmpw").value); }
          catch (err) { showMsg(msg(), err.message, true); }
        });
      };
      const showCodes = (area, codes) => {
        const text = `BankJobz recovery codes for ${d.email}\nEach works once, if you can't use your authenticator app.\n\n${codes.join("\n")}\n`;
        area.innerHTML = `<div class="codes-box">
          <p><b>Save these recovery codes now.</b> Each one works once if you lose your phone. They won't be shown again.</p>
          <ol class="codes">${codes.map((c) => `<li><code>${esc(c)}</code></li>`).join("")}</ol>
          <div class="cta-row"><button class="btn secondary" id="codes-dl" type="button">Download .txt</button><button class="linkish" id="codes-copy" type="button">Copy</button><button class="btn" id="codes-done" type="button">I've saved them</button></div></div>`;
        document.getElementById("codes-dl").addEventListener("click", () => {
          const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
          const a = Object.assign(document.createElement("a"), { href: url, download: "bankjobz-recovery-codes.txt" });
          document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
        });
        document.getElementById("codes-copy").addEventListener("click", async (e) => {
          try { await navigator.clipboard.writeText(text); e.target.textContent = "Copied"; } catch { e.target.textContent = "Select and copy the codes above"; }
        });
        document.getElementById("codes-done").addEventListener("click", () => drawSecurity());
      };
      const area = document.getElementById("sec-mfa-area");

      document.getElementById("sec-totp-on")?.addEventListener("click", () => askPassword(area, "to set up an authenticator app", async (pw) => {
          const r = await api("/api/employer/security/totp/start", { method: "POST", auth: true, body: JSON.stringify({ current_password: pw }) });
          area.innerHTML = `<div class="totp-setup">
            <div class="qr">${r.qr_svg}</div>
            <ol>
              <li>Open Microsoft Authenticator, Google Authenticator, 1Password or similar.</li>
              <li>Add an account and scan this QR code. Can't scan? Enter this key: <code class="secret">${esc(r.secret.match(/.{1,4}/g).join(" "))}</code></li>
              <li>Enter the 6-digit code it shows:</li>
            </ol>
            <form class="form" id="totp-confirm" novalidate>
              <div class="field"><label for="totp-code">Code from the app</label><input id="totp-code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></div>
              <div class="cta-row"><button class="btn" type="submit">Turn on</button><button class="linkish" type="button" id="totp-cancel">Cancel</button></div>
            </form></div>`;
          document.getElementById("totp-cancel").addEventListener("click", () => drawSecurity());
          document.getElementById("totp-code").focus();
          document.getElementById("totp-confirm").addEventListener("submit", async (ev) => {
            ev.preventDefault();
            try {
              const res = await api("/api/employer/security/totp/confirm", { method: "POST", auth: true,
                body: JSON.stringify({ code: document.getElementById("totp-code").value.trim() }) });
              d.account.mfa_method = "totp";
              const block = area.closest(".sec-block");
              block.querySelector("p").innerHTML = `<span class="status-pill">Authenticator app</span> Turned on. New devices will ask for a code from your app.`;
              block.querySelector(".cta-row").remove();
              showCodes(area, res.recovery_codes);
            } catch (err) { showMsg(msg(), err.message, true); }
          });
      }));
      document.getElementById("sec-newcodes")?.addEventListener("click", () => askPassword(area, "to make new recovery codes", async (pw) => {
        const r = await api("/api/employer/security/recovery-codes", { method: "POST", auth: true, body: JSON.stringify({ current_password: pw }) });
        showCodes(area, r.recovery_codes);
      }));
      document.getElementById("sec-totp-off")?.addEventListener("click", () => askPassword(area, "to turn off the app", async (pw) => {
        await api("/api/employer/security/totp/disable", { method: "POST", auth: true, body: JSON.stringify({ current_password: pw }) });
        d.account.mfa_method = "email";
        await drawSecurity();
        showMsg(msg(), "Authenticator turned off. Sign-in codes now come by email.", false);
      }));
      document.getElementById("sec-pw").addEventListener("submit", async (e) => {
        e.preventDefault();
        const cur = document.getElementById("a-curpw").value, next = document.getElementById("a-nextpw").value;
        if (!cur || next.length < 10) return showMsg(msg(), "Enter your current password and a new one of at least 10 characters.", true);
        try {
          await api("/api/employer/security/password", { method: "POST", auth: true, body: JSON.stringify({ current_password: cur, new_password: next }) });
          await drawSecurity();
          showMsg(msg(), "Password changed. Your other devices were signed out.", false);
        } catch (err) { showMsg(msg(), err.message, true); }
      });
      box.querySelectorAll("[data-revoke]").forEach((b) => b.addEventListener("click", async () => {
        try { await api(`/api/employer/security/sessions/${b.dataset.revoke}/revoke`, { method: "POST", auth: true }); await drawSecurity(); }
        catch (err) { showMsg(msg(), err.message, true); }
      }));
      document.getElementById("sec-revoke-all")?.addEventListener("click", async () => {
        try { await api("/api/employer/security/sessions/revoke-others", { method: "POST", auth: true }); await drawSecurity(); showMsg(msg(), "Signed out everywhere else.", false); }
        catch (err) { showMsg(msg(), err.message, true); }
      });
      document.getElementById("sec-forget")?.addEventListener("click", async () => {
        try {
          await api("/api/employer/security/devices/forget", { method: "POST", auth: true });
          store.del("bankjobz.device");
          await drawSecurity();
          showMsg(msg(), "Trusted devices forgotten. Each will ask for a code next sign-in.", false);
        } catch (err) { showMsg(msg(), err.message, true); }
      });
      document.getElementById("sec-notify").addEventListener("change", async (e) => {
        try {
          await api("/api/employer/security/notifications", { method: "POST", auth: true, body: JSON.stringify({ notify_each_applicant: e.target.checked }) });
          showMsg(msg(), e.target.checked ? "You'll get an email for each applicant." : "Applicant emails off. They'll still appear in your dashboard.", false);
        } catch (err) { e.target.checked = !e.target.checked; showMsg(msg(), err.message, true); }
      });
      document.getElementById("sec-agent").addEventListener("change", async (e) => {
        try {
          await api("/api/employer/security/notifications", { method: "POST", auth: true, body: JSON.stringify({ agent_reminders: e.target.checked }) });
          showMsg(msg(), e.target.checked ? "Hiring Agent reminders on." : "Hiring Agent reminders off. Candidates still get their own updates.", false);
        } catch (err) { e.target.checked = !e.target.checked; showMsg(msg(), err.message, true); }
      });
    }

    renderTab();
  }

  async function viewEdit(id) {
    if (!key()) return signedOut();
    view.innerHTML = `<div class="wrap narrow"><p>Loading the posting…</p></div>`;
    let j;
    try { j = await api(`/api/employer/jobs/${id}`, { auth: true }); }
    catch (err) { return err.status === 401 ? signedOut(err.message) : (view.innerHTML = `<div class="wrap narrow"><p class="msg error">${esc(err.message)}</p><a href="#dashboard">Back to dashboard</a></div>`); }
    view.innerHTML = `
      <div class="wrap post-page">
        <a class="back" href="#dashboard">← Dashboard</a>
        <form class="panel form post-form" id="edit-form" novalidate style="margin-top:1rem">
          <h1 style="font-size:1.5rem">Edit posting</h1>
          <p class="source-note">${esc(j.company)} · ${jobCode(j.id)}. Changes show on the board right away; billing doesn't change.</p>
          ${roleFields(j, "e", aiDraftBox(), true)}
          <div class="cta-row"><button class="btn" type="submit">Save changes</button><a class="btn secondary" href="#dashboard">Cancel</a></div>
          <div class="msg" id="edit-msg" hidden></div>
        </form>
      </div>`;
    bindAiDraft("e", () => ({ company: j.company, institution_type: j.institution_type }));
    bindPayLaw("e", document.getElementById("edit-form"));
    document.getElementById("edit-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const efd = new FormData(form);
      const data = Object.fromEntries(efd);
      data.core_systems = efd.getAll("core_systems");
      data.licenses = efd.getAll("licenses");
      const msg = document.getElementById("edit-msg");
      if (!data.title.trim() || !data.location.trim() || !data.summary.trim()) return showMsg(msg, "Add a job title, location and summary.", true);
      const btn = form.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        await api(`/api/employer/jobs/${j.id}`, { method: "PUT", auth: true, body: JSON.stringify(data) });
        await loadJobs();
        state.pendingFlash = ["Posting updated."];
        location.hash = "dashboard";
      } catch (err) { showMsg(msg, err.message, true); btn.disabled = false; }
    });
  }

  // ---------- admin (site owner) ----------
  async function viewAdmin() {
    if (!adminKey()) {
      view.innerHTML = `<div class="wrap narrow"><form class="panel form" id="admin-key-form" novalidate>
        <h1 style="font-size:1.5rem">Admin console</h1>
        <div class="field"><label for="ad-key">Admin key</label><input id="ad-key" type="password" autocomplete="off"><span class="hint">The ADMIN_TOKEN value from your Netlify environment variables.</span></div>
        <button class="btn" type="submit">Open console</button></form></div>`;
      document.getElementById("admin-key-form").addEventListener("submit", (e) => {
        e.preventDefault();
        store.set("bankstack.admin", document.getElementById("ad-key").value.trim());
        viewAdmin();
      });
      return;
    }
    view.innerHTML = `<div class="wrap dash"><p>Loading…</p></div>`;
    let d;
    try { d = await api("/api/admin", { admin: true }); }
    catch (err) {
      if (err.status === 401) store.del("bankstack.admin");
      view.innerHTML = `<div class="wrap narrow"><p class="msg error">${esc(err.message)}</p><a href="#admin" id="admin-retry">Try again</a></div>`;
      document.getElementById("admin-retry").addEventListener("click", (e) => { e.preventDefault(); viewAdmin(); });
      return;
    }
    view.innerHTML = `
      <div class="wrap dash">
        <div class="dash-head">
          <h1 style="font-size:1.8rem">Admin console</h1>
          <div class="cta-row">
            <button class="btn secondary" id="run-maint" type="button">Check links &amp; expire now</button>
            <button class="linkish" id="admin-out" type="button">Sign out</button>
          </div>
        </div>
        <p class="source-note" id="act-msg" aria-live="polite"></p>
        <div class="figures-grid admin-figures">
          <div><strong>${fmtMoney(d.mrr_cents)}</strong><span>monthly recurring revenue</span></div>
          <div><strong>${d.live_plans}</strong><span>paying plans (${d.renewing_plans} renewing)${d.trial_plans ? ` · ${d.trial_plans} on free trial` : ""}</span></div>
          <div><strong>${d.paid_live}</strong><span>employer postings live</span></div>
          <div><strong>${d.unpaid}</strong><span>saved, not published</span></div>
          <div><strong>${d.sourced_live}</strong><span>sourced listings live</span></div>
          <div><strong>${d.employer_count}</strong><span>paying employers</span></div>
          <div><strong>${d.applications_7d}</strong><span>applications this week (${d.applications} total)</span></div>
          <div><strong>${d.alert_subscribers}</strong><span>alert subscribers</span></div>
          <div><strong>${d.open_jobs}</strong><span>jobs on the board</span></div>
          <div><strong>${((d.directory?.banks || 0) + (d.directory?.credit_unions || 0)).toLocaleString()}</strong><span>institutions in the directory (${d.directory?.banks || 0} banks, ${d.directory?.credit_unions || 0} CUs)</span></div>
        </div>
          <section class="panel" id="admin-traffic"><h2>Site traffic</h2><p class="source-note">Loading…</p></section>
        <section class="panel" id="admin-imports">
          <div class="dash-head"><h2>Job importer</h2><button class="btn" id="run-import" type="button">Import now</button></div>
          <p class="source-note">Every hour, BankJobz reads the open positions on these banks' and credit unions' own job boards: new openings are added, and listings they take down are closed. Each board is read about once a day.</p>
          <div id="import-table"><p class="source-note">Loading…</p></div>
        </section>
        <section class="panel" id="admin-claims">
          <h2>Claims to review</h2>
          ${(d.claims || []).length ? `<ul class="inbox">${d.claims.map((c) => `<li>
            <div class="inbox-head"><b>${esc(c.institution)}</b>${c.city ? ` · ${esc(c.city)}, ${esc(c.state)}` : ""}
              <span class="source-note">${esc(fmtDate(c.created_at))} · ${c.job_count ? `${c.job_count} listing${c.job_count === 1 ? "" : "s"}` : "all listings"}</span></div>
            <div>${esc(c.contact_name || "")}${c.contact_title ? `, ${esc(c.contact_title)}` : ""} · <a href="mailto:${esc(c.email)}">${esc(c.email)}</a> · account “${esc(c.company)}”</div>
            <div class="source-note">Their email isn't on the website domain${c.website ? ` (<a href="${esc(/^https?:/.test(c.website) ? c.website : "https://" + c.website)}" target="_blank" rel="noopener">${esc(c.website)}</a>)` : " (no website on file)"}. Check they work there: their LinkedIn, a call to the main number, or an email to their work address.</div>
            <div class="cta-row"><button class="btn" type="button" data-claim="${c.id}" data-decide="approve">Approve</button>
              <button class="linkish danger" type="button" data-claim="${c.id}" data-decide="reject">Reject</button></div>
          </li>`).join("")}</ul>` : `<p class="source-note">Nothing waiting. Claims from a work email on the institution's own domain are approved automatically.</p>`}
        </section>
        <section class="panel" id="admin-nmls">
          <h2>NMLS IDs to verify</h2>
          <p class="source-note">Open each record on NMLS Consumer Access, then check that it's an individual whose name matches the candidate. NMLS's terms don't allow automated lookups, so this is done by hand.</p>
          ${(d.nmls || []).length ? `<ul class="inbox">${d.nmls.map((c) => `<li>
            <div class="inbox-head"><b>${esc(c.name || "(no name)")}</b> · NMLS #${esc(c.nmls_id)} <a href="${nmlsUrl(c.nmls_id)}" target="_blank" rel="noopener">Open on NMLS ↗</a>
              <span class="source-note">${esc(c.location || "")}</span></div>
            <div class="cta-row"><button class="btn" type="button" data-nmls="${c.id}" data-decide="verify">Name matches · verify</button>
              <button class="linkish danger" type="button" data-nmls="${c.id}" data-decide="reject">Doesn't match</button></div>
          </li>`).join("")}</ul>` : `<p class="source-note">Nothing waiting.</p>`}
        </section>
        <section class="panel billing-setup">
          <h2>Billing setup</h2>
          ${d.billing?.plan ? `<p>Hiring plan in Stripe: <b>${fmtMoney(d.billing.plan.base_cents)}</b>/month up to ${d.billing.plan.base_limit} postings, <b>${fmtMoney(d.billing.plan.plus_cents)}</b> up to ${d.billing.plan.plus_limit}, and <b>+${fmtMoney(d.billing.plan.extra_cents)}</b> for each posting over ${d.billing.plan.plus_limit}.</p>
            ${d.billing.yearly ? `<p>Yearly: <b>${fmtMoney(d.billing.yearly.base_cents)}</b>/year up to ${d.billing.yearly.base_limit}, <b>${fmtMoney(d.billing.yearly.plus_cents)}</b> up to ${d.billing.yearly.plus_limit}, <b>+${fmtMoney(d.billing.yearly.extra_cents)}</b> each over ${d.billing.yearly.plus_limit} (two months free).</p>`
              : `<p class="msg error">No yearly price yet, so employers only see monthly billing. Click <i>Create a new plan price</i> below (same amount is fine) to add the yearly price.</p>`}`
            : `<p class="msg error">Billing isn't set up yet, so employers can't post. Choose the price for each posting over 10 and create the plan in Stripe.</p>`}
          ${d.billing?.error ? `<p class="msg error">Stripe: ${esc(d.billing.error)}</p>` : ""}
          <form class="form inline-form" id="billing-form" novalidate>
            <div class="field"><label for="bill-extra">${d.billing?.plan ? "Change the" : "The"} monthly price for each posting over 10 (USD)</label>
              <input id="bill-extra" type="number" min="1" max="1000" step="0.01" inputmode="decimal" value="${d.billing?.plan ? (d.billing.plan.extra_cents / 100).toFixed(2) : ""}" required></div>
            <button class="btn${d.billing?.plan ? " secondary" : ""}" type="submit">${d.billing?.plan ? "Create a new plan price" : "Create the plan in Stripe"}</button>
          </form>
          <p class="source-note">${d.billing?.plan ? "This creates a new monthly price and a matching yearly price (ten months' cost). New plans use them; existing plans keep the price they started with." : "This creates a monthly price in your Stripe account ($99 for up to 5 postings, $159.99 for up to 10, plus this amount for each one over 10) and a yearly price at ten months' cost."}</p>
        </section>
        <div class="cta-row" style="margin:0.5rem 0 1rem">
          <button class="btn secondary" id="sync-dir" type="button">${(d.directory?.banks || 0) ? "Refresh" : "Load"} the institution directory (FDIC + NCUA)</button>
          <span class="source-note">Pulls every active US bank and credit union from public data. Takes a few minutes; leave the tab open.</span>
        </div>
        <section>
          <h2 class="dash-title">Listings</h2>
          <div class="table-wrap"><table class="stack-table">
            <thead><tr><th>Job</th><th>Type</th><th>Status</th><th style="text-align:right">Applicants</th><th>Expires</th><th></th></tr></thead>
            <tbody>${d.jobs.map((j) => `<tr>
              <td data-label="Job">${j.status === "open" ? `<a href="${jobHref(j.id)}">${esc(j.title)}</a>` : esc(j.title)}<br><span class="source-note">${esc(j.company)}</span></td>
              <td data-label="Type">${j.direct ? '<span class="tag direct">Paid</span>' : `<span class="source-note">${esc(j.source_name || "Sourced")}</span>`}</td>
              <td data-label="Status"><span class="status-pill${j.status === "open" ? "" : " bad"}">${esc(j.status)}${j.cancel_at_period_end ? " · ending" : ""}</span></td>
              <td data-label="Applicants" class="num">${j.applications}</td>
              <td data-label="Expires" class="num">${esc(fmtDate(j.expires_at))}</td>
              <td data-label="" class="acts">${j.status === "open" ? `<button class="linkish" data-admin="close" data-id="${j.id}" data-direct="${j.direct}" type="button">Take down</button>`
                : !j.direct ? `<button class="linkish" data-admin="reopen" data-id="${j.id}" type="button">Reopen</button>` : ""}</td></tr>`).join("")}</tbody>
          </table></div>
        </section>
        <div class="dash-grid">
          <form class="panel form" id="admin-add" novalidate>
            <h2>Add a sourced listing</h2>
            <p class="source-note">For a real opening you found elsewhere. It links to the original and stays up 30 days.</p>
            <div class="row-2">
              <div class="field"><label for="s-company">Employer</label><input id="s-company" name="company" required></div>
              <div class="field"><label for="s-type">Type</label><select id="s-type" name="institution_type">${options(INST, "bank")}</select></div>
            </div>
            <div class="row-2">
              <div class="field"><label for="s-url">Original posting link</label><input id="s-url" name="source_url" type="url" required placeholder="https://"><span class="hint">Must be the bank\'s own careers or ATS page (iCIMS, Workday, Paylocity, applytojob…). Links on third-party job boards are refused — they go stale, break for candidates, and their terms often forbid reuse.</span></div>
              <div class="field"><label for="s-src">Found on</label><input id="s-src" name="source_name" placeholder="Bank careers site"></div>
            </div>
            ${roleFields({}, "s")}
            <button class="btn" type="submit">Add listing</button>
            <div class="msg" id="add-msg" hidden></div>
          </form>
          <section class="panel">
            <h2>Employers</h2>
            <div class="table-wrap"><table class="stack-table">
              <thead><tr><th>Employer</th><th style="text-align:right">Live</th><th>Plan</th><th>Since</th></tr></thead>
              <tbody>${d.employers.length ? d.employers.map((e) => `<tr><td>${esc(e.company)}<br><span class="source-note">${esc(e.email)}</span></td><td class="num">${e.live_postings}</td>
                <td>${e.plan ? (e.plan.trial_end ? `Free trial to ${esc(fmtDate(e.plan.trial_end))}` : `${e.plan.monthly_cents != null ? fmtMoney(e.plan.monthly_cents) + "/mo" : "Live"}${e.plan.interval === "year" ? " (yearly)" : ""}${e.plan.invoice ? " · invoice" : ""}`) + (e.plan.renewing ? "" : " · ending") : `<span class="source-note">None</span>`}</td>
                <td class="num">${esc(fmtDate(e.created_at))}</td></tr>`).join("")
                : `<tr><td colspan="4" class="source-note">No employers yet.</td></tr>`}</tbody>
            </table></div>
          </section>
          <section class="panel" id="admin-claimable">
            <h2>Institutions to pitch: unclaimed listings</h2>
            <p class="source-note">Banks and credit unions with listings we gathered and nobody has claimed. Send each one its claim link (from your own outreach mailbox): "We already list your openings. Claim them free."</p>
            ${(d.claimable || []).length ? `<div class="table-wrap"><table class="stack-table">
              <thead><tr><th>Institution</th><th class="num">Listings</th><th>Claim link</th></tr></thead>
              <tbody>${d.claimable.map((c) => `<tr>
                <td data-label="Institution"><b>${esc(c.name)}</b><br><span class="source-note">${esc([c.city, c.state].filter(Boolean).join(", "))}</span></td>
                <td data-label="Listings" class="num">${c.listings}</td>
                <td data-label="Claim link"><code class="claim-link">${esc(location.origin)}/#claim-${esc(c.slug)}</code> <button class="linkish" type="button" data-copy="${esc(location.origin)}/#claim-${esc(c.slug)}">Copy</button></td></tr>`).join("")}</tbody>
            </table></div>` : `<p class="source-note">None right now. Load the institution directory, then gathered listings are matched to institutions automatically.</p>`}
          </section>
          <section class="panel" id="admin-messages">
            <h2>Contact messages</h2>
            ${(d.messages || []).length ? `<ul class="inbox">${d.messages.map((m) => `<li>
              <div class="inbox-head"><b>${esc(m.name)}</b>${m.organization ? ` · ${esc(m.organization)}` : ""}
                <span class="source-note">${esc(fmtDate(m.created_at))}${m.emailed ? "" : " · not emailed"}</span></div>
              <div class="source-note">${esc(CONTACT_TOPICS[m.topic] || m.topic)}</div>
              <p class="inbox-body">${esc(m.message)}</p>
              <a href="mailto:${esc(m.email)}?subject=${encodeURIComponent("Re: your BankJobz message")}">Reply to ${esc(m.email)}</a>
            </li>`).join("")}</ul>` : `<p class="source-note">No messages yet.</p>`}
          </section>
        </div>
      </div>`;

    const say = (t) => (document.getElementById("act-msg").textContent = t);
    document.getElementById("admin-out").addEventListener("click", () => { store.del("bankstack.admin"); location.hash = "home"; });
    document.getElementById("sync-dir").addEventListener("click", async (e) => {
      e.target.disabled = true;
      const totals = {};
      for (const source of ["fdic", "ncua"]) {
        let offset = 0;
        totals[source] = 0;
        try {
          while (offset !== null) {
            say(`Syncing ${source.toUpperCase()}… ${totals[source].toLocaleString()} imported so far.`);
            const r = await api("/api/admin/institutions/sync", { method: "POST", admin: true, body: JSON.stringify({ source, offset }) });
            totals[source] += r.imported;
            offset = r.next_offset;
          }
        } catch (err) {
          say(`${source.toUpperCase()} sync stopped: ${err.message}. ${totals[source]} rows made it in — run it again to continue.`);
          e.target.disabled = false;
          return;
        }
      }
      await viewAdmin();
      document.getElementById("act-msg").textContent =
        `Directory synced: ${totals.fdic.toLocaleString()} banks and ${totals.ncua.toLocaleString()} credit unions imported or refreshed.`;
    });
    document.getElementById("billing-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const extra = Number(document.getElementById("bill-extra").value);
      if (!(extra >= 1 && extra <= 1000)) return say("Enter a price between $1 and $1,000.");
      const btn = e.currentTarget.querySelector("button");
      btn.disabled = true;
      try {
        await api("/api/admin/billing/plan", { method: "POST", admin: true, body: JSON.stringify({ extra_dollars: extra }) });
        await loadPlan(); await viewAdmin();
        say("Plan price created in Stripe. Employers can post now.");
      } catch (err) { btn.disabled = false; say(err.message); }
    });
    loadTraffic(30);
    document.querySelectorAll("[data-claim]").forEach((b) => b.addEventListener("click", async () => {
      const approve = b.dataset.decide === "approve";
      let note = "";
      if (!approve) {
        if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Click again to reject"; return; }
      }
      b.disabled = true;
      try {
        const r = await api(`/api/admin/claims/${b.dataset.claim}/${b.dataset.decide}`, { method: "POST", admin: true, body: JSON.stringify({ note }) });
        await viewAdmin();
        say(approve ? `Approved. ${r.live ? `${r.live} listing${r.live === 1 ? "" : "s"} moved and live.` : r.converted ? `${r.converted} listing${r.converted === 1 ? "" : "s"} moved.` : ""} They've been emailed.` : "Rejected. They've been emailed.");
      } catch (err) { b.disabled = false; say(err.message); }
    }));
    document.querySelectorAll("[data-nmls]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        await api(`/api/admin/candidates/${b.dataset.nmls}/nmls/${b.dataset.decide}`, { method: "POST", admin: true, body: JSON.stringify({}) });
        await viewAdmin();
        say(b.dataset.decide === "verify" ? "Verified. The candidate has been emailed." : "Marked as not matching. The candidate has been emailed.");
      } catch (err) { b.disabled = false; say(err.message); }
    }));
    document.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = "Copied"; } catch { b.textContent = "Select and copy"; }
    }));
    const showImports = async () => {
      const box = document.getElementById("import-table");
      if (!box) return;
      try {
        const { sources } = await api("/api/admin/imports", { admin: true });
        const live = sources.reduce((a, s) => a + s.live, 0);
        box.innerHTML = `<p><b>${live}</b> imported listings live from <b>${sources.filter((s) => s.live).length}</b> of ${sources.length} job boards.</p>
          <div class="table-wrap"><table class="stack-table"><thead><tr><th>Institution</th><th>Board</th><th>Live</th><th>Last read</th><th>Status</th></tr></thead><tbody>
          ${sources.map((s) => `<tr data-import-row="${esc(s.key)}"><td>${esc(s.company)}</td><td>${esc(s.ats)}</td><td>${s.live}</td>
            <td>${s.last_run_at ? esc(fmtDate(s.last_run_at)) : "Not yet"}</td>
            <td>${s.last_error ? `<span class="danger">${esc(s.last_error)}</span>` : s.last_ok_at ? `OK · ${s.found} open` : "Waiting"}</td></tr>`).join("")}
          </tbody></table></div>`;
      } catch (err) { box.innerHTML = `<p class="msg error">${esc(err.message)}</p>`; }
    };
    showImports();
    document.getElementById("run-import").addEventListener("click", async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      let added = 0, closed = 0, errors = 0, rounds = 0;
      try {
        for (;;) {
          const r = await api("/api/admin/import", { method: "POST", admin: true });
          added += r.added; closed += r.closed; errors += r.errors; rounds++;
          say(`Importing… ${added} added, ${closed} closed so far${r.remaining ? `, ${r.remaining} boards to go` : ""}.`);
          if (!r.remaining || !r.sources_run || rounds > 40) break;
        }
        await loadJobs(); await showImports();
        say(`Import done: ${added} new listings, ${closed} closed${errors ? `, ${errors} board${errors === 1 ? "" : "s"} couldn't be read (see the table)` : ""}.`);
      } catch (err) { say(err.message); }
      b.disabled = false;
    });
    document.getElementById("run-maint").addEventListener("click", async (e) => {
      e.target.disabled = true; say("Checking listings. This can take up to a minute…");
      try {
        const r = await api("/api/admin/maintenance", { method: "POST", admin: true });
        await loadJobs(); await viewAdmin();
        say(`Checked ${r.checked} sourced links: closed ${r.closed.length} dead, ${r.expired} expired.`);
      } catch (err) { say(err.message); e.target.disabled = false; }
    });
    view.querySelectorAll("[data-admin]").forEach((b) => {
      let armed = false;
      b.addEventListener("click", async () => {
        if (b.dataset.admin === "close" && !armed) {
          armed = true;
          b.textContent = "Confirm take down";
          return;
        }
        b.disabled = true;
        try { await api(`/api/admin/jobs/${b.dataset.id}/${b.dataset.admin}`, { method: "POST", admin: true }); await loadJobs(); viewAdmin(); }
        catch (err) { say(err.message); b.disabled = false; }
      });
    });
    document.getElementById("admin-add").addEventListener("submit", async (e) => {
      e.preventDefault();
      const afd = new FormData(e.currentTarget);
      const data = Object.fromEntries(afd);
      data.core_systems = afd.getAll("core_systems");
      data.licenses = afd.getAll("licenses");
      const msg = document.getElementById("add-msg");
      try {
        await api("/api/admin/jobs", { method: "POST", admin: true, body: JSON.stringify(data) });
        await loadJobs(); await viewAdmin();
        say(`Added "${data.title}".`);
      } catch (err) { showMsg(msg, err.message, true); }
    });
  }


  // ---------- candidate profile, matches, saved jobs and quick apply ----------
  function profileTabs(active) {
    return `<nav class="profile-tabs" aria-label="Your profile">
      ${[["profile", "Profile"], ["matches", "Matches"], ["saved", "Saved jobs"], ["applications", "Applications"]]
        .map(([k, v]) => `<a href="#${k}"${k === active ? ' aria-current="page"' : ""}>${v}</a>`).join("")}
    </nav>`;
  }

  async function toggleSave(jobId, wantSaved) {
    return api("/api/candidate/save", { method: "POST", cauth: true, body: JSON.stringify({ job_id: jobId, saved: wantSaved }) });
  }

  function candidateSignedOut(message) {
    view.innerHTML = `
      <div class="wrap post">
        <section class="post-intro">
          <p class="eyebrow">For job seekers</p>
          <h1>One profile. Every bank job, ranked for you.</h1>
          <p class="lede">Create a free profile and upload your résumé. We rank every opening at banks and credit unions by how well it fits your experience, and you apply to any of them in one click.</p>
          ${message ? `<p class="msg error">${esc(message)}</p>` : ""}
        </section>
        <form class="panel form" id="cstart-form" novalidate>
          <h2>Create your profile or sign in</h2>
          <div class="field"><label for="cs-name">Full name</label><input id="cs-name" name="name" autocomplete="name"></div>
          <div class="field"><label for="cs-email">Email</label><input id="cs-email" name="email" type="email" autocomplete="email" required><span class="hint">We email you a sign-in link. No password to remember.</span></div>
          ${honeypot}
          <button class="btn" type="submit">Email me a sign-in link</button>
          <div class="msg" id="cs-msg" hidden></div>
        </form>
      </div>`;
    document.getElementById("cstart-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const msg = document.getElementById("cs-msg");
      const fd = new FormData(e.currentTarget);
      const email = String(fd.get("email") || "").trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) return showMsg(msg, "Enter a valid email address.", true);
      if (state.demo) return showMsg(msg, "Preview mode: on the live site this emails you a sign-in link.", false);
      try {
        await api("/api/candidate-auth/request", { method: "POST", body: JSON.stringify({ email, name: fd.get("name"), company_website: fd.get("company_website"), source: signupSourceInfo() }) });
        showMsg(msg, `Check ${email} for your sign-in link. It works for 30 minutes.`, false);
      } catch (err) { showMsg(msg, err.message, true); }
    });
  }

  function candidateExpired(err) {
    store.del("bankjobz.ck");
    candidateSignedOut(err && err.status === 401 ? "Your sign-in expired. Enter your email for a new link." : err?.message);
  }

  async function viewProfile() {
    if (!ckey()) return candidateSignedOut();
    view.innerHTML = `<div class="wrap narrow"><p>Loading your profile…</p></div>`;
    let d;
    try { d = await api("/api/candidate", { cauth: true }); }
    catch (err) { return candidateExpired(err); }
    const me = d.candidate;
    view.innerHTML = `
      <div class="wrap">${profileTabs("profile")}</div>
      <div class="wrap post">
        <section class="post-intro">
          <p class="eyebrow">Your profile</p>
          <h1>${esc(me.name || "Welcome")}</h1>
          <p class="lede">The more your profile says, the sharper your matches. Your résumé stays private: a bank only sees it when you apply.</p>
          <div class="cta-row"><a class="btn" href="#matches">See my matches</a><button class="linkish" id="c-signout" type="button">Sign out</button></div>
          <p class="source-note">${d.applications.length ? `You've applied to ${d.applications.length} ${d.applications.length === 1 ? "job" : "jobs"} — see <a href="#applications">Applications</a>.` : ""}
          ${d.saved.length ? ` ${d.saved.length} saved ${d.saved.length === 1 ? "job" : "jobs"} under <a href="#saved">Saved jobs</a>.` : ""}</p>
        </section>
        <form class="panel form" id="profile-form" novalidate>
          <h2>About you</h2>
          <div class="row-2">
            <div class="field"><label for="pr-name">Full name</label><input id="pr-name" name="name" autocomplete="name" value="${esc(me.name || "")}" required></div>
            <div class="field"><label for="pr-phone">Phone (optional)</label><input id="pr-phone" name="phone" type="tel" autocomplete="tel" value="${esc(me.phone || "")}"></div>
          </div>
          <div class="row-2">
            <div class="field"><label for="pr-location">City &amp; state</label><input id="pr-location" name="location" placeholder="Florence, AL" value="${esc(me.location || "")}"></div>
            <div class="field"><label for="pr-mode">Work preference</label><select id="pr-mode" name="work_mode_pref">${options({ any: "Anything", onsite: "On-site", hybrid: "Hybrid", remote: "Remote" }, me.work_mode_pref || "any")}</select></div>
          </div>
          <div class="field"><label for="pr-linkedin">LinkedIn (optional)</label><input id="pr-linkedin" name="linkedin_url" type="url" placeholder="https://linkedin.com/in/…" value="${esc(me.linkedin_url || "")}"></div>
          <div class="field"><label>Departments you'd work in</label>
            <div class="chip-set">${Object.entries(CATEGORIES).map(([k, v]) => `<label class="chip-check"><input type="checkbox" name="categories" value="${k}"${(me.categories || []).includes(k) ? " checked" : ""}><span>${esc(v)}</span></label>`).join("")}</div>
          </div>
          <div class="field"><label>Core banking systems you've worked on</label>
            <div class="chip-set">${chipChecks("core_systems", CORE_SYSTEMS, me.core_systems)}</div>
            <span class="hint">Experience on an employer's exact core is one of the strongest signals in banking. Uploading a résumé ticks these automatically when we spot them.</span></div>
          <div class="field"><label>Licenses &amp; certifications you hold</label>
            <div class="chip-set">${chipChecks("licenses", LICENSES, me.licenses)}</div></div>
          <div class="field nmls-field"><label for="pr-nmls">NMLS ID (mortgage loan originators, optional)</label>
            <input id="pr-nmls" name="nmls_id" inputmode="numeric" maxlength="12" placeholder="e.g. 1234567" value="${esc(me.nmls_id || "")}">
            <span class="hint" id="pr-nmls-status">${me.nmls_status === "verified" ? `${nmlsBadge(me.nmls_id, "verified", { link: false })} Checked ${esc(fmtDate(me.nmls_checked_at))}. Employers see the badge on your applications and talent-pool card.`
              : me.nmls_status === "pending" ? "<b>Being checked.</b> We look your ID up on the public NMLS record and match it to your name, usually within one business day."
              : me.nmls_status === "rejected" ? `<b>We couldn't verify this ID</b>${me.nmls_note ? ` (${esc(me.nmls_note)})` : ""}. Check the number, and that your name above matches your NMLS record, then save again.`
              : "Add it and we'll check it against the public NMLS record. Verified IDs get a badge employers can see."}</span></div>
          <div class="field"><label for="pr-summary">Experience in your own words (optional)</label><textarea id="pr-summary" name="summary" rows="4" placeholder="15 years in consumer lending; NMLS; led a team of six processors…">${esc(me.summary || "")}</textarea><span class="hint">Used for matching alongside your résumé${me.pool_visible ? ", and shown on your anonymous talent-pool card" : ""}.</span></div>
          <h2>Talent pool</h2>
          <p class="source-note">Opt in and hiring banks see an anonymous card: departments, systems, licenses, location and your summary — never your name, contact details or résumé. If a role fits, they invite you by email and you decide whether to respond.</p>
          <label class="chip-check"><input type="checkbox" name="pool_visible"${me.pool_visible ? " checked" : ""}><span>Show me in the talent pool, anonymously</span></label>
          <div class="field" style="margin-top:0.6rem"><label for="pr-blocked">Hide me from these employers (optional)</label><input id="pr-blocked" name="blocked_employers" placeholder="Your current employer's name — separate several with commas" value="${esc(me.blocked_employers || "")}"><span class="hint">Institutions named here never see your card and can't invite you. Job-hunting quietly? Put your employer here.</span></div>
          <h2>Résumé</h2>
          ${me.resume_name
            ? `<p class="source-note">On file: <b>${esc(me.resume_name)}</b>${me.resume_size ? ` (${fmtSize(me.resume_size)})` : ""}.${me.text_ok ? "" : " We couldn't read text from this file, so matches lean on your profile details."} Choose a new file to replace it.</p>`
            : `<p class="source-note">No résumé yet. Matching works best once one is on file.</p>`}
          <div class="field"><label for="pr-file">Résumé file</label><input id="pr-file" name="resume" type="file" accept=".pdf,.doc,.docx"><span class="hint">PDF or Word, up to 5 MB.</span></div>
          <button class="btn" type="submit">Save profile</button>
          <div class="msg" id="pr-msg" hidden></div>
        </form>
      </div>`;
    document.getElementById("c-signout").addEventListener("click", () => { store.del("bankjobz.ck"); location.hash = "home"; });
    document.getElementById("profile-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const formEl = e.currentTarget;
      const msg = document.getElementById("pr-msg");
      const fd = new FormData(formEl);
      if (!String(fd.get("name")).trim()) return showMsg(msg, "Enter your name.", true);
      const file = fd.get("resume");
      if (file && file.size > 5 * 1024 * 1024) return showMsg(msg, "Résumés can be up to 5 MB.", true);
      if (file && file.size && !/\.(pdf|docx?)$/i.test(file.name)) return showMsg(msg, "Upload your résumé as a PDF or Word document.", true);
      const nmls = String(fd.get("nmls_id") || "").replace(/[\s#-]/g, "").replace(/^nmls/i, "");
      if (nmls && !/^\d{1,10}$/.test(nmls)) return showMsg(msg, "An NMLS ID is a number of up to 10 digits.", true);
      const btn = formEl.querySelector("button[type=submit]");
      btn.disabled = true;
      try {
        await api("/api/candidate", { method: "PUT", cauth: true, body: JSON.stringify({
          name: fd.get("name"), phone: fd.get("phone"), location: fd.get("location"),
          work_mode_pref: fd.get("work_mode_pref"), linkedin_url: fd.get("linkedin_url"),
          summary: fd.get("summary"), categories: fd.getAll("categories"),
          core_systems: fd.getAll("core_systems"), licenses: fd.getAll("licenses"),
          pool_visible: !!fd.get("pool_visible"), blocked_employers: fd.get("blocked_employers"), nmls_id: fd.get("nmls_id") }) });
        let note = "Profile saved.";
        if (file && file.size) {
          const rf = new FormData();
          rf.append("resume", file);
          const r = await api("/api/candidate/resume", { method: "POST", cauth: true, body: rf });
          note = r.text_extracted ? "Profile and résumé saved." : "Saved. We couldn't read text from that file, so matches lean on your profile details.";
          const found = [...(r.detected?.core_systems || []).map((s) => CORE_SYSTEMS[s]), ...(r.detected?.licenses || []).map((l) => LICENSES[l])].filter(Boolean);
          if (found.length && !fd.getAll("core_systems").length && !fd.getAll("licenses").length) {
            note += ` We spotted ${found.slice(0, 4).join(", ")} in your résumé and added ${found.length === 1 ? "it" : "them"} to your profile.`;
          }
        }
        state.pendingFlash = [note + " Here are your matches."];
        location.hash = "matches";
      } catch (err) { showMsg(msg, err.message, true); btn.disabled = false; }
    });
  }

  async function viewMatches() {
    if (!ckey()) return candidateSignedOut();
    if (state.demo) {
      view.innerHTML = `<div class="wrap narrow"><p class="msg">Preview mode: matching runs once the site is deployed with its database.</p></div>`;
      return;
    }
    view.innerHTML = `<div class="wrap narrow"><p>Ranking every open job against your profile…</p></div>`;
    let d;
    try { d = await api("/api/candidate/matches", { cauth: true }); }
    catch (err) { return candidateExpired(err); }
    const TIER = { strong: "Strong match", good: "Good match", possible: "Worth a look" };
    view.innerHTML = `
      <div class="wrap">${profileTabs("matches")}</div>
      <div class="wrap dash">
        <div class="dash-head">
          <div style="display:grid;gap:0.3rem">
            <h1 style="font-size:1.8rem">Your matches</h1>
            <span class="source-note">${d.matches.length} open ${d.matches.length === 1 ? "job" : "jobs"}, ranked against ${d.basis === "resume" ? "your résumé and profile" : "your profile"}.${d.basis === "resume" ? "" : ` <a href="#profile">Upload a résumé</a> for sharper rankings.`}</span>
          </div>
          <div class="cta-row"><a class="btn secondary" href="#profile">Edit profile</a></div>
        </div>
        <p class="source-note" id="act-msg" aria-live="polite"></p>
        <ul class="ledger match-list">
          ${d.matches.map((m) => `<li class="match-row${m.applied ? " is-applied" : ""}">
            <div class="match-score tier-${m.tier}"><b>${m.score}</b><span>${TIER[m.tier] || ""}</span></div>
            <div class="job-main">
              <a class="job-title" href="${jobHref(m.id)}">${esc(m.title)}</a>
              <span class="job-meta">${esc(m.company)} · ${esc(m.location)}${salary(m) ? " · " + esc(salary(m)) : ""}</span>
              <span class="tags">${m.direct ? '<span class="tag direct">Direct</span>' : ""}<span class="tag">${esc(CATEGORIES[m.category] || m.category)}</span><span class="tag">${esc(MODES[m.work_mode] || m.work_mode)}</span></span>
              ${m.reasons.length ? `<span class="source-note">${esc(m.reasons.join(" · "))}</span>` : ""}
            </div>
            <div class="match-act">${m.applied ? `<span class="status-pill">Applied</span>` : m.direct ? `<button class="btn" data-qa="${m.id}" type="button">Quick apply</button>` : `<a class="btn secondary" href="${jobHref(m.id)}">View &amp; apply</a>`}
              <button class="linkish save-link" data-save="${m.id}" data-on="${m.saved ? 1 : 0}" type="button">${m.saved ? "★ Saved" : "☆ Save"}</button></div>
          </li>`).join("")}
        </ul>
      </div>`;
    view.querySelectorAll("[data-qa]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      b.textContent = "Applying…";
      try {
        const r = await api("/api/candidate/apply", { method: "POST", cauth: true, body: JSON.stringify({ job_id: b.dataset.qa }) });
        b.closest(".match-act").innerHTML = `<span class="status-pill">Applied</span>`;
        document.getElementById("act-msg").textContent = r.duplicate
          ? "You had already applied to that one."
          : "Application sent with your résumé attached. The bank also gets it by email.";
      } catch (err) {
        b.disabled = false;
        b.textContent = "Quick apply";
        document.getElementById("act-msg").textContent = err.message;
      }
    }));
    view.querySelectorAll("[data-save]").forEach((b) => b.addEventListener("click", async () => {
      const want = b.dataset.on !== "1";
      b.disabled = true;
      try {
        await toggleSave(b.dataset.save, want);
        b.dataset.on = want ? "1" : "0";
        b.textContent = want ? "★ Saved" : "☆ Save";
      } catch (err) { document.getElementById("act-msg").textContent = err.message; }
      b.disabled = false;
    }));
  }

  async function viewSaved() {
    if (!ckey()) return candidateSignedOut();
    if (state.demo) {
      view.innerHTML = `<div class="wrap narrow"><p class="msg">Preview mode: saved jobs work once the site is deployed with its database.</p></div>`;
      return;
    }
    view.innerHTML = `<div class="wrap narrow"><p>Loading your saved jobs…</p></div>`;
    let d;
    try { d = await api("/api/candidate", { cauth: true }); }
    catch (err) { return candidateExpired(err); }
    const appliedIds = new Set(d.applications.map((a) => String(a.job_id)));
    view.innerHTML = `
      <div class="wrap">${profileTabs("saved")}</div>
      <div class="wrap dash">
        <div class="dash-head">
          <div style="display:grid;gap:0.3rem">
            <h1 style="font-size:1.8rem">Saved jobs</h1>
            <span class="source-note">${d.saved.length ? `${d.saved.length} ${d.saved.length === 1 ? "job" : "jobs"} you've bookmarked. Closed roles stay here until you remove them.` : ""}</span>
          </div>
        </div>
        <p class="source-note" id="act-msg" aria-live="polite"></p>
        ${d.saved.length ? `<ul class="ledger match-list">
          ${d.saved.map((s) => `<li class="match-row${s.open ? "" : " is-closed"}">
            <div class="job-main">
              ${s.open ? `<a class="job-title" href="${jobHref(s.job_id)}">${esc(s.title)}</a>` : `<span class="job-title">${esc(s.title)}</span>`}
              <span class="job-meta">${esc(s.company)} · ${esc(s.location)}${salary(s) ? " · " + esc(salary(s)) : ""}</span>
              <span class="tags">${s.direct ? '<span class="tag direct">Direct</span>' : ""}<span class="tag">${esc(CATEGORIES[s.category] || s.category)}</span><span class="tag">${esc(MODES[s.work_mode] || s.work_mode)}</span>${s.open ? "" : '<span class="tag">No longer open</span>'}</span>
              <span class="source-note">Saved ${esc(fmtDate(s.saved_at))}</span>
            </div>
            <div class="match-act">
              ${appliedIds.has(String(s.job_id)) ? `<span class="status-pill">Applied</span>` : s.open ? `<a class="btn secondary" href="${jobHref(s.job_id)}">View &amp; apply</a>` : ""}
              <button class="linkish save-link" data-unsave="${s.job_id}" type="button">Remove</button>
            </div>
          </li>`).join("")}
        </ul>`
        : `<div class="panel"><p>Nothing saved yet. On any job page, or next to a match, use <b>☆ Save</b> to keep a role here while you decide.</p>
           <div class="cta-row"><a class="btn" href="#matches">See my matches</a><a class="btn secondary" href="#jobs">Browse all positions</a></div></div>`}
      </div>`;
    view.querySelectorAll("[data-unsave]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try { await toggleSave(b.dataset.unsave, false); b.closest("li").remove(); }
      catch (err) { document.getElementById("act-msg").textContent = err.message; b.disabled = false; }
    }));
  }

  async function viewApplications() {
    if (!ckey()) return candidateSignedOut();
    if (state.demo) {
      view.innerHTML = `<div class="wrap narrow"><p class="msg">Preview mode: applications work once the site is deployed with its database.</p></div>`;
      return;
    }
    view.innerHTML = `<div class="wrap narrow"><p>Loading your applications…</p></div>`;
    let d;
    try { d = await api("/api/candidate", { cauth: true }); }
    catch (err) { return candidateExpired(err); }
    view.innerHTML = `
      <div class="wrap">${profileTabs("applications")}</div>
      <div class="wrap dash">
        <div class="dash-head">
          <div style="display:grid;gap:0.3rem">
            <h1 style="font-size:1.8rem">Your applications</h1>
            <span class="source-note">${d.applications.length ? `${d.applications.length} ${d.applications.length === 1 ? "application" : "applications"}. The hiring team contacts you directly if they'd like to talk.` : ""}</span>
          </div>
        </div>
        ${d.invites.length ? `<section style="margin-bottom:1.5rem">
          <h2 class="dash-title">Invites from banks</h2>
          <p class="source-note">These employers saw your anonymous talent-pool card and asked you to apply. They haven't seen your name or contact details.</p>
          <div class="table-wrap"><table class="stack-table">
            <thead><tr><th>Job</th><th>Employer</th><th>Received</th><th></th></tr></thead>
            <tbody>${d.invites.map((v) => `<tr>
              <td data-label="Job">${v.open ? `<a href="${jobHref(v.job_id)}">${esc(v.job_title)}</a>` : esc(v.job_title)}${v.note ? `<details><summary>Their note</summary><p class="prose">${esc(v.note)}</p></details>` : ""}</td>
              <td data-label="Employer">${esc(v.company)}</td>
              <td data-label="Received" class="num">${esc(fmtDate(v.created_at))}</td>
              <td data-label="" class="acts">${v.open ? `<a href="${jobHref(v.job_id)}">View &amp; apply</a>` : '<span class="source-note">Closed</span>'}</td>
            </tr>`).join("")}</tbody>
          </table></div>
        </section>` : ""}
        ${d.applications.length ? `<div class="table-wrap"><table class="stack-table">
          <thead><tr><th>Job</th><th>Employer</th><th>Applied</th><th>Posting</th></tr></thead>
          <tbody>${d.applications.map((a) => `<tr>
            <td data-label="Job">${a.status === "open" ? `<a href="${jobHref(a.job_id)}">${esc(a.job_title)}</a>` : esc(a.job_title)}</td>
            <td data-label="Employer">${esc(a.company)}</td>
            <td data-label="Applied" class="num">${esc(fmtDate(a.created_at))}</td>
            <td data-label="Posting"><span class="status-pill${a.status === "open" ? "" : " bad"}">${a.status === "open" ? "Still open" : "Closed"}</span></td>
          </tr>`).join("")}</tbody>
        </table></div>`
        : `<div class="panel"><p>No applications yet. Your matches are ranked by how well each role fits your résumé — a good place to start.</p>
           <div class="cta-row"><a class="btn" href="#matches">See my matches</a><a class="btn secondary" href="#jobs">Browse all positions</a></div></div>`}
      </div>`;
  }

  // On a job page: wires the Save button and, for Direct roles, the one-click apply box.
  async function initCandidateBits(j) {
    const saveBtn = document.getElementById("save-job");
    if (state.demo) {
      if (saveBtn) saveBtn.addEventListener("click", () => flash("Preview mode: saving jobs works on the live site."));
      return;
    }
    if (!ckey()) {
      if (saveBtn) saveBtn.addEventListener("click", () => {
        state.pendingFlash = ["Create a free profile to save jobs and apply in one click."];
        location.hash = "profile";
      });
      return;
    }
    let d;
    try { d = await api("/api/candidate", { cauth: true }); } catch { return; }
    if (saveBtn) {
      let on = d.saved.some((s) => String(s.job_id) === String(j.id));
      const paint = () => (saveBtn.textContent = on ? "★ Saved" : "☆ Save job");
      paint();
      saveBtn.addEventListener("click", async () => {
        saveBtn.disabled = true;
        try { await toggleSave(j.id, !on); on = !on; paint(); }
        catch (err) { flash(err.message, true); }
        saveBtn.disabled = false;
      });
    }
    maybeQuickApply(j, d);
  }

  function maybeQuickApply(j, d) {
    const slot = document.getElementById("qa-slot");
    if (!slot || !j.direct || j.apply_url || !d) return;
    const me = d.candidate;
    const prior = d.applications.find((a) => String(a.job_id) === String(j.id));
    if (prior) {
      slot.innerHTML = `<p class="msg">You applied to this role on ${esc(fmtDate(prior.created_at))}.</p>`;
      return;
    }
    if (!me.resume_name) {
      slot.innerHTML = `<p class="source-note">Signed in as ${esc(me.name || me.email)}. <a href="#profile">Add a résumé</a> to apply in one click.</p>`;
      return;
    }
    const canTailor = state.ai && (me.text_ok || me.summary);
    slot.innerHTML = `
      <div class="qa-box">
        <button class="btn" id="qa-btn" type="button">Quick apply as ${esc(me.name || me.email)}</button>
        ${canTailor ? `<button class="btn secondary" id="qa-tailor" type="button">✨ Tailor my application</button>` : ""}
        <span class="hint">Sends your profile and ${esc(me.resume_name)}. Or use the form below.</span>
      </div>`;
    const tailorBtn = document.getElementById("qa-tailor");
    if (tailorBtn) tailorBtn.addEventListener("click", async () => {
      tailorBtn.disabled = true;
      tailorBtn.textContent = "Writing from your résumé…";
      try {
        const r = await api("/api/ai/apply-assist", { method: "POST", cauth: true, body: JSON.stringify({ job_id: j.id }) });
        slot.innerHTML = `
          <div class="qa-box">
            <label class="hint" for="qa-note"><b>Your tailored note</b> — written only from what's in your résumé. Edit anything before sending.</label>
            <textarea id="qa-note" rows="8" maxlength="4000">${esc(r.cover_note)}</textarea>
            ${r.tips.length ? `<div class="ai-tips"><b>Angle your résumé for this one:</b><ul>${r.tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}
            <button class="btn" id="qa-send" type="button">Send application with this note</button>
            <span class="hint">Sends your profile, ${esc(me.resume_name)} and the note above.</span>
          </div>`;
        document.getElementById("qa-send").addEventListener("click", async (e2) => {
          e2.target.disabled = true;
          e2.target.textContent = "Sending…";
          try {
            await api("/api/candidate/apply", { method: "POST", cauth: true, body: JSON.stringify({
              job_id: j.id, cover_note: document.getElementById("qa-note").value }) });
            document.querySelector(".detail .panel").innerHTML =
              `<h2>Apply for this role</h2><p class="msg">Application sent to ${esc(j.company)} with your résumé and note. A confirmation is on its way to your inbox.</p>`;
          } catch (err) {
            e2.target.disabled = false;
            e2.target.textContent = "Send application with this note";
            flash(err.message, true);
          }
        });
      } catch (err) {
        tailorBtn.disabled = false;
        tailorBtn.textContent = "✨ Tailor my application";
        flash(err.message, true);
      }
    });
    document.getElementById("qa-btn").addEventListener("click", async (e) => {
      e.target.disabled = true;
      e.target.textContent = "Applying…";
      try {
        await api("/api/candidate/apply", { method: "POST", cauth: true, body: JSON.stringify({ job_id: j.id }) });
        document.querySelector(".detail .panel").innerHTML =
          `<h2>Apply for this role</h2><p class="msg">Application sent to ${esc(j.company)} with your résumé. A confirmation is on its way to your inbox.</p>`;
      } catch (err) {
        slot.insertAdjacentHTML("beforeend", `<p class="msg error">${esc(err.message)}</p>`);
        e.target.disabled = false;
        e.target.textContent = "Quick apply as " + (me.name || me.email);
      }
    });
  }

  // ---------- router ----------
  function updateNav() {
    // Always visible: signed-in employers see their Dashboard; everyone else gets a clear way back in.
    document.getElementById("nav-dashboard").textContent = key() ? "Dashboard" : "Employer sign in";
  }

  function route() {
    // A real /jobs/123 URL (served by the job page function) shows that job until another view is picked.
    const pathJob = location.pathname.match(/^\/jobs\/(\d+)\/?$/);
    // An email button pasted into a tab that's already open arrives as a hash change.
    const linkInHash = location.hash.match(/^#auth=(bsl_[0-9a-f]{48})$/)?.[1];
    if (linkInHash) { state.authLink = { link: linkInHash }; history.replaceState(null, "", location.pathname + "#email-link"); }
    let h = location.hash.replace(/^#/, "");
    if (pathJob && h) history.replaceState(null, "", "/#" + h);
    if (!h) h = pathJob ? `job-${pathJob[1]}` : "home";
    if (h === "employers") h = "post";
    const section = h.startsWith("job-") || h === "new-grads" || h === "internships" ? "jobs" : h.startsWith("edit-") ? "dashboard"
      : ["matches", "saved", "applications"].includes(h) ? "profile" : h;
    document.querySelectorAll("[data-nav]").forEach((a) => {
      if (a.dataset.nav === section) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    updateNav();
    // Pages built from the job list or plan prices wait for them (a placeholder shows meanwhile); the
    // home page draws at once and fills in its numbers when they arrive.
    const needsData = h.startsWith("job-") || h.startsWith("claim-") || h.startsWith("edit-") || ["jobs", "new-grads", "internships", "post"].includes(h);
    if (needsData && !state.loaded) {
      view.innerHTML = `<div class="wrap narrow boot-wait"><span class="skel-line"></span><span class="skel-line"></span><span class="skel-line short"></span></div>`;
      const at = location.href;
      state.dataReady.then(() => { if (location.href === at) route(); });
      return;
    }
    track(h);
    // A one-time notice shows with the page it belongs to (not on the placeholder above).
    document.getElementById("flash").hidden = true;
    if (state.pendingFlash) { const [t, bad] = state.pendingFlash; state.pendingFlash = null; setTimeout(() => flash(t, bad), 0); }
    if (h.startsWith("job-")) viewJob(h.slice(4));
    else if (h.startsWith("edit-")) viewEdit(h.slice(5));
    else if (h.startsWith("claim-")) viewClaim(h.slice(6));
    else if (h === "jobs") viewJobs();
    else if (h === "new-grads" || h === "internships") viewJobs(h);
    else if (h === "post") viewPost();
    else if (h === "welcome") viewWelcome();
    else if (h === "email-link") viewEmailLink();
    else if (h === "dashboard") viewDashboard();
    else if (h === "onboarding") { history.replaceState(null, "", location.pathname + location.search + "#dashboard"); viewDashboard("onboarding"); }
    else if (h.startsWith("offer/")) viewOffer(h.slice(6));
    else if (h === "profile") viewProfile();
    else if (h === "matches") viewMatches();
    else if (h === "saved") viewSaved();
    else if (h === "applications") viewApplications();
    else if (h === "admin") viewAdmin();
    else if (h === "contact") viewContact();
    else viewHome();
    window.scrollTo(0, 0);
  }

  // Links that arrive by email: ?clogin= (candidate sign-in) and ?alerts= (job alert confirm/unsubscribe).
  // Employers sign in with a password and a code, so an old emailed ?login= link just opens the sign-in page.
  async function handleEmailLinks() {
    const params = new URLSearchParams(location.search);
    const login = params.get("login");
    const clogin = params.get("clogin");
    const alerts = params.get("alerts");
    // The button in a sign-in email: #auth=<secret>. (In the #fragment, so it never reaches a server log.)
    const authLink = location.hash.match(/^#auth=(bsl_[0-9a-f]{48})$/)?.[1];
    if (authLink) {
      // Kept in memory only; the secret leaves the address bar (and history) right away.
      state.authLink = { link: authLink };
      history.replaceState(null, "", location.pathname + "#email-link");
      return;
    }
    if (!login && !clogin && !alerts) return;
    history.replaceState(null, "", location.pathname + location.hash);
    if (login) {
      if (!location.hash) history.replaceState(null, "", location.pathname + "#dashboard");
      state.pendingFlash = ["Sign-in links have been replaced by your email and password. If you haven't set a password yet, choose \u201cForgot or set password.\u201d"];
    }
    if (clogin) {
      try {
        const r = await api("/api/candidate-auth/verify", { method: "POST", body: JSON.stringify({ token: clogin }) });
        store.set("bankjobz.ck", r.token);
        if (!location.hash) history.replaceState(null, "", location.pathname + "#profile");
        state.pendingFlash = [`Signed in${r.name ? " as " + r.name : ""}.${r.has_resume ? "" : " Add your résumé to unlock ranked matches."}`];
      } catch (err) { state.pendingFlash = [err.message, true]; }
    }
    if (alerts) {
      const text = { confirmed: "You're subscribed. New roles will arrive weekly.", unsubscribed: "You're unsubscribed from job alerts.", invalid: "That alert link isn't valid anymore." }[alerts];
      if (text) state.pendingFlash = [text, alerts === "invalid"];
    }
  }

  window.addEventListener("hashchange", route);
  window.addEventListener("resize", () => {
    const c = document.getElementById("guilloche");
    if (!c) return;
    if (c.closest(".home-hero")) drawGuilloche(c, { x: 0.86, scale: 0.7, max: 300, alpha: 0.11 });
    else drawGuilloche(c);
  });
  // Start loading data, but draw the page right away rather than waiting for it.
  state.dataReady = Promise.all([loadJobs({ cached: true }), loadPlan()]).then(() => { state.loaded = true; });
  handleEmailLinks().catch(() => {}).then(() => {
    route();
    state.dataReady.then(() => {
      const h = location.hash.replace(/^#/, "");
      const onHome = (!h || h === "home") && !/^\/jobs\/\d+/.test(location.pathname);
      if (!onHome || !document.querySelector(".home-hero")) return;
      // Redraw the home page with the numbers, keeping anything typed into its search boxes.
      const typed = [...view.querySelectorAll("form[data-early] input")].map((i) => i.value);
      const focused = document.activeElement?.closest?.("form[data-early]")?.dataset.early;
      const y = window.scrollY;
      viewHome();
      view.querySelectorAll("form[data-early] input").forEach((i, k) => { if (typed[k]) i.value = typed[k]; });
      if (focused) view.querySelector(`form[data-early="${focused}"] input`)?.focus();
      window.scrollTo(0, y);
    });
  });
})();
