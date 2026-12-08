// Stand-ins for the public job-board APIs the importer reads (Workday, Greenhouse, Lever,
// SmartRecruiters, Ashby), shaped like the real responses. `boards` is mutable so tests can
// add and remove openings between runs.
const day = 864e5;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * day).toISOString();

export const FAKE_SOURCES = [
  { ats: "workday", company: "Shoals Community Bank", type: "bank", tenant: "shoals", wd: "wd5", site: "Careers", max: 3 },
  { ats: "greenhouse", company: "Tennessee Valley Credit Union", type: "credit-union", board: "tvcu" },
  { ats: "lever", company: "River City National Bank", type: "bank", board: "rivercity" },
  { ats: "smartrecruiters", company: "Prairie Federal Credit Union", type: "credit-union", board: "PrairieFCU" },
  { ats: "ashby", company: "Muscle Shoals National Bank", type: "bank", board: "msnb" },
  { ats: "greenhouse", company: "Broken Board Bank", type: "bank", board: "broken" },
];

export function makeBoards() {
  return {
    workday: [
      { path: "/job/Florence-AL/Teller_R-100", title: "Teller", loc: "Florence, AL", posted: "Posted Today", time: "Part time",
        desc: "<p>Process deposits and withdrawals at the Florence branch.</p><p>Pay range: $16.50 - $19.00 per hour.</p>" },
      { path: "/job/Muscle-Shoals-AL/Commercial-Credit-Analyst_R-101", title: "Commercial Credit Analyst", loc: "AL - Muscle Shoals", posted: "Posted 3 Days Ago", time: "Full time",
        desc: "<p>Spread financial statements and write credit memos for commercial loans. Base salary $62,000 - $78,000.</p>" },
      { path: "/job/Toronto/Teller_R-102", title: "Teller", loc: "Toronto, Ontario, Canada", posted: "Posted Today", time: "Full time", desc: "<p>Canada role.</p>" },
      { path: "/job/Florence-AL/Old-Job_R-103", title: "BSA Analyst", loc: "Florence, AL", posted: "Posted 30+ Days Ago", time: "Full time", desc: "<p>Old.</p>" },
      { path: "/job/Remote/Software-Engineer_R-104", title: "Software Engineer II", loc: "2 Locations", detailLoc: "Remote", posted: "Posted Yesterday", time: "Full time", remote: "Remote",
        desc: "<p>Build our online banking platform. Experience with Jack Henry SilverLake a plus.</p>" },
      { path: "/job/Sheffield-AL/Universal-Banker_R-105", title: "Universal Banker", loc: "Sheffield, AL", posted: "Posted 2 Days Ago", time: "Full time", desc: "<p>Open accounts.</p>" },
    ],
    greenhouse: [
      { id: 501, title: "Member Service Representative", location: { name: "Muscle Shoals, Alabama, United States" },
        absolute_url: "https://job-boards.greenhouse.io/tvcu/jobs/501", first_published: iso(2),
        content: "&lt;p&gt;Help members at our Muscle Shoals branch. &lt;strong&gt;Hourly Pay Range: $17.00 - $20.00&lt;/strong&gt;&lt;/p&gt;&lt;p&gt;You&amp;#39;ll open accounts.&lt;/p&gt;" },
      { id: 502, title: "Mortgage Loan Officer", location: { name: "Florence, AL" },
        absolute_url: "https://job-boards.greenhouse.io/tvcu/jobs/502", first_published: iso(5),
        content: "&lt;p&gt;Originate mortgage loans. NMLS registration required.&lt;/p&gt;" },
    ],
    lever: [
      { id: "aa-1", text: "Collections Representative", categories: { location: "Decatur, AL", commitment: "Full-Time" }, workplaceType: "onsite",
        hostedUrl: "https://jobs.lever.co/rivercity/aa-1", applyUrl: "https://jobs.lever.co/rivercity/aa-1/apply", createdAt: Date.now() - 4 * day,
        descriptionPlain: "Work with members on past-due loans.", lists: [{ text: "What you'll do", content: "<li>Call members</li>" }],
        salaryRange: { min: 18, max: 22, currency: "USD", interval: "per-hour-wage" } },
      { id: "aa-2", text: "Summer Intern - Finance", categories: { location: "Decatur, AL", commitment: "Intern" }, workplaceType: "hybrid",
        hostedUrl: "https://jobs.lever.co/rivercity/aa-2", createdAt: Date.now() - 1 * day, descriptionPlain: "Help the finance team." },
    ],
    smartrecruiters: [
      { id: "7440001", name: "Financial Services Representative", releasedDate: iso(1), location: { city: "Springfield", region: "IL", country: "us" },
        typeOfEmployment: { label: "Full-time" },
        detail: { applyUrl: "https://jobs.smartrecruiters.com/PrairieFCU/7440001-financial-services-representative?oga=true",
          jobAd: { sections: { jobDescription: { text: "<p>Serve members in the branch and process consumer loans.</p>" }, qualifications: { text: "<p>One year of cash handling.</p>" } } } } },
    ],
    ashby: [
      { id: "x1", title: "Compliance Analyst", location: "", isRemote: true, workplaceType: "Remote", employmentType: "FullTime", publishedAt: iso(3),
        jobUrl: "https://jobs.ashbyhq.com/msnb/x1", applyUrl: "https://jobs.ashbyhq.com/msnb/x1/application", isListed: true,
        descriptionPlain: "Test BSA/AML controls and help with exams.", compensation: { compensationTierSummary: "$70K – $85K" } },
      { id: "x2", title: "Unlisted Role", location: "Muscle Shoals, AL", isListed: false, publishedAt: iso(1), jobUrl: "https://jobs.ashbyhq.com/msnb/x2", descriptionPlain: "Hidden." },
    ],
  };
}

export function makeFakeFetch(boards) {
  const calls = [];
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    calls.push(`${opts.method || "GET"} ${u.host}${u.pathname}`);
    if (!/^BankJobzImporter/.test(opts.headers?.["user-agent"] || "")) return reply({ error: "no user agent" }, 400);
    if (u.host === "shoals.wd5.myworkdayjobs.com") {
      const base = "/wday/cxs/shoals/Careers";
      if (u.pathname === `${base}/jobs` && opts.method === "POST") {
        const { offset, limit } = JSON.parse(opts.body);
        const page = boards.workday.slice(offset, offset + limit);
        return reply({ total: boards.workday.length, jobPostings: page.map((j) => ({ title: j.title, externalPath: j.path, locationsText: j.loc, postedOn: j.posted })) });
      }
      const j = boards.workday.find((x) => `${base}${x.path}` === u.pathname);
      if (j) return reply({ jobPostingInfo: { title: j.title, jobDescription: j.desc, location: j.detailLoc || j.loc, timeType: j.time, remoteType: j.remote,
        externalUrl: `https://shoals.wd5.myworkdayjobs.com/Careers${j.path}` } });
      return reply({}, 404);
    }
    if (u.host === "boards-api.greenhouse.io") {
      if (u.pathname === "/v1/boards/tvcu/jobs" && u.searchParams.get("content") === "true") return reply({ jobs: boards.greenhouse, meta: { total: boards.greenhouse.length } });
      if (u.pathname === "/v1/boards/broken/jobs") return reply({ error: "down" }, 503);
    }
    if (u.host === "api.lever.co" && u.pathname === "/v0/postings/rivercity") return reply(boards.lever);
    if (u.host === "api.smartrecruiters.com") {
      if (u.pathname === "/v1/companies/PrairieFCU/postings") return reply({ totalFound: boards.smartrecruiters.length, content: boards.smartrecruiters.map(({ detail, ...p }) => p) });
      const p = boards.smartrecruiters.find((x) => u.pathname === `/v1/companies/PrairieFCU/postings/${x.id}`);
      if (p) return reply({ id: p.id, ...p.detail });
    }
    if (u.host === "api.ashbyhq.com" && u.pathname === "/posting-api/job-board/msnb") return reply({ jobs: boards.ashby });
    return reply({ error: "not found" }, 404);
  };
  return { fetchImpl, calls };
}
