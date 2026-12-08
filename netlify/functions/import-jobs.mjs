// Scheduled: every hour. Reads open positions from the banks' and credit unions' own job boards
// (netlify/lib/job-sources.mjs) and adds, renews or closes their listings. Each source runs about once a day.
// Runs straight after deploy too: the first few hours work through every source.
import { runImport } from "../lib/importer.mjs";

export default async () => {
  const r = await runImport().catch((err) => ({ error: err.message }));
  console.log("import jobs", { ...r, results: r.results?.map((x) => `${x.company}: ${x.error || `+${x.added} ~${x.renewed} -${x.closed}`}`) });
  return new Response(JSON.stringify(r));
};

export const config = { schedule: "@hourly" };
