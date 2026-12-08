// Banks and credit unions whose own job boards publish a public list of openings.
// The importer (netlify/lib/importer.mjs) reads these every day, so every imported listing is open
// on the institution's own site the day it lands, and links back to that posting.
//
// Rules for adding one:
//  - It must be the institution's own board (its own Workday, Greenhouse, Lever, SmartRecruiters or
//    Ashby account). Never a staffing agency or a third-party job board.
//  - Copy the identifiers from the board's real address. Don't guess them: a wrong one just imports nothing.
//      Workday:         https://<tenant>.<wd>.myworkdayjobs.com/<site>        → { ats: "workday", tenant, wd, site }
//      Greenhouse:      https://job-boards.greenhouse.io/<board>              → { ats: "greenhouse", board }
//      Lever:           https://jobs.lever.co/<board>                         → { ats: "lever", board }
//      SmartRecruiters: https://jobs.smartrecruiters.com/<board>/…            → { ats: "smartrecruiters", board }
//      Ashby:           https://jobs.ashbyhq.com/<board>                      → { ats: "ashby", board }
//  - `max` caps how many of the newest openings are taken from a big bank, so one employer can't flood the board.
const CU = "credit-union", BANK = "bank";

export const JOB_SOURCES = [
  // Workday — large and regional banks
  { ats: "workday", company: "Truist", type: BANK, tenant: "truist", wd: "wd1", site: "Careers", max: 30 },
  { ats: "workday", company: "PNC Bank", type: BANK, tenant: "pnc", wd: "wd5", site: "External", max: 30 },
  { ats: "workday", company: "Fifth Third Bank", type: BANK, tenant: "fifththird", wd: "wd5", site: "53careers", max: 30 },
  { ats: "workday", company: "KeyBank", type: BANK, tenant: "keybank", wd: "wd5", site: "External_Career_Site", max: 30 },
  { ats: "workday", company: "Huntington National Bank", type: BANK, tenant: "huntington", wd: "wd12", site: "HNBcareers", max: 30 },
  { ats: "workday", company: "M&T Bank", type: BANK, tenant: "mtb", wd: "wd5", site: "MTB", max: 30 },
  { ats: "workday", company: "TD Bank", type: BANK, tenant: "td", wd: "wd3", site: "TD_Bank_Careers", max: 30 },
  { ats: "workday", company: "Hancock Whitney", type: BANK, tenant: "hancockwhitney", wd: "wd5", site: "Careers", max: 30 },
  { ats: "workday", company: "First Interstate Bank", type: BANK, tenant: "fib", wd: "wd1", site: "FIBCareers", max: 25 },
  { ats: "workday", company: "S&T Bank", type: BANK, tenant: "stbancorp", wd: "wd5", site: "ST_Bank_Careers", max: 25 },
  { ats: "workday", company: "International Bank of Commerce", type: BANK, tenant: "ibc", wd: "wd5", site: "IBC_Careers", max: 25 },
  { ats: "workday", company: "SmartBank", type: BANK, tenant: "smartbank", wd: "wd503", site: "Smartbank", max: 25 },
  // Workday — credit unions
  { ats: "workday", company: "State Employees' Credit Union", type: CU, tenant: "ncsecu", wd: "wd1", site: "SECU", max: 30 },
  { ats: "workday", company: "BECU", type: CU, tenant: "becu", wd: "wd1", site: "External", max: 25 },
  { ats: "workday", company: "Virginia Credit Union", type: CU, tenant: "vacu", wd: "wd1", site: "VACU_Careers", max: 25 },
  { ats: "workday", company: "Mountain America Credit Union", type: CU, tenant: "macu", wd: "wd5", site: "MACU_Careers", max: 25 },
  { ats: "workday", company: "VyStar Credit Union", type: CU, tenant: "vystarcu", wd: "wd1", site: "Careers", max: 25 },
  { ats: "workday", company: "Georgia's Own Credit Union", type: CU, tenant: "georgiasown", wd: "wd1", site: "GeorgiasOwnCareers", max: 25 },
  { ats: "workday", company: "TDECU", type: CU, tenant: "tdecu", wd: "wd1", site: "TDECU", max: 25 },
  { ats: "workday", company: "CEFCU", type: CU, tenant: "cefcu", wd: "wd5", site: "CEFCU", max: 25 },
  { ats: "workday", company: "Service Credit Union", type: CU, tenant: "servicecu", wd: "wd5", site: "SCU_External_Career_Site", max: 25 },
  { ats: "workday", company: "JSC Federal Credit Union", type: CU, tenant: "jscfcu", wd: "wd1", site: "JSC", max: 25 },
  { ats: "workday", company: "Connexus Credit Union", type: CU, tenant: "connexuscu", wd: "wd1", site: "ConnexusCareers", max: 25 },
  // Greenhouse
  { ats: "greenhouse", company: "Elevations Credit Union", type: CU, board: "elevationscreditunion" },
  { ats: "greenhouse", company: "Credit Union of Colorado", type: CU, board: "creditunionofcolorado" },
  { ats: "greenhouse", company: "OneAZ Credit Union", type: CU, board: "oneazcreditunion" },
  { ats: "greenhouse", company: "Peak Credit Union", type: CU, board: "peakcreditunion" },
  { ats: "greenhouse", company: "Metropolitan Commercial Bank", type: BANK, board: "metropolitancommercialbank" },
  { ats: "greenhouse", company: "Investors Community Bank", type: BANK, board: "icb" },
  { ats: "greenhouse", company: "Climate First Bank", type: BANK, board: "climatefirstbank" },
  { ats: "greenhouse", company: "Emigrant Bank", type: BANK, board: "emigrantbank" },
  // Lever
  { ats: "lever", company: "Redwood Credit Union", type: CU, board: "redwoodcu" },
  { ats: "lever", company: "NASA Federal Credit Union", type: CU, board: "nasafcu" },
  // SmartRecruiters
  { ats: "smartrecruiters", company: "Ent Credit Union", type: CU, board: "EntCreditUnion1" },
  { ats: "smartrecruiters", company: "Consumers Credit Union", type: CU, board: "CCU1" },
  { ats: "smartrecruiters", company: "Guaranty Bank", type: BANK, board: "GuarantyBank" },
  // Ashby
  { ats: "ashby", company: "Column", type: BANK, board: "column" },
];

// A stable key per source, stored on each imported listing and in job_import_sources.
export const sourceKey = (s) => `${s.ats}:${(s.tenant ? `${s.tenant}/${s.site}` : s.board).toLowerCase()}`;
