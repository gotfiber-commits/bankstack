// A local stand-in for Checkr's partner API: OAuth token exchange, account, packages,
// candidates and invitations. Records every request so tests can check what BankJobz sent.
import http from "node:http";

export function startFakeCheckr(port = 8979) {
  const state = {
    requests: [],
    codes: new Map(),          // code -> { token, account }
    accounts: new Map(),       // token -> { id, authorized }
    hierarchy: false,
    packages: [{ slug: "bank_standard", name: "Bank Standard (criminal + SSN trace)", screenings: [{ type: "county_criminal_search" }] },
               { slug: "bank_credit", name: "Bank Standard + Employment Credit", screenings: [{ type: "credit_report" }] }],
    seq: 0,
  };
  const id = (p) => `${p}${(++state.seq).toString(16).padStart(20, "0")}`;
  state.issueCode = (account = "acct_" + id("")) => {
    const code = "code_" + id(""), token = "tok_" + id("");
    state.codes.set(code, { token, account });
    state.accounts.set(token, { id: account, authorized: false });
    return { code, token, account };
  };
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const url = new URL(req.url, "http://x");
    const auth = Buffer.from(String(req.headers.authorization || "").replace(/^Basic /, ""), "base64").toString().replace(/:$/, "");
    const body = /json/.test(req.headers["content-type"] || "") ? JSON.parse(raw || "{}") : Object.fromEntries(new URLSearchParams(raw));
    state.requests.push({ method: req.method, path: url.pathname + url.search, auth, body });
    const send = (status, obj) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.method === "POST" && url.pathname === "/oauth/tokens") {
      if (body.client_id !== process.env.CHECKR_CLIENT_ID || body.client_secret !== process.env.CHECKR_CLIENT_SECRET) return send(401, { error: "bad client" });
      const c = state.codes.get(body.code);
      if (!c) return send(400, { error: "Invalid code" });
      state.codes.delete(body.code);
      return send(200, { access_token: c.token, scope: "read_write", checkr_account_id: c.account });
    }
    const acct = state.accounts.get(auth);
    if (!acct) return send(401, { error: "Unauthorized" });
    if (req.method === "POST" && url.pathname === "/oauth/deauthorize") { state.accounts.delete(auth); return send(200, { access_token: auth }); }
    if (req.method === "GET" && url.pathname === "/v1/account") return send(200, { id: acct.id, object: "account", authorized: acct.authorized });
    if (req.method === "GET" && url.pathname === "/v1/nodes") {
      if (!state.hierarchy) return send(400, { error: "account is not available for segmentation" });
      return send(200, { data: [{ custom_id: "HQ", name: "Headquarters", packages: [{ slug: "hq_package", name: "HQ Package" }] }, { custom_id: "EMPTY", name: "Empty", packages: [] }] });
    }
    if (req.method === "GET" && url.pathname === "/v1/packages") return send(200, { data: state.packages, object: "list" });
    if (req.method === "POST" && url.pathname === "/v1/candidates") {
      if (!body.email || !body.first_name || !body.work_locations?.length) return send(400, { error: "missing fields" });
      return send(201, { id: id("cand"), object: "candidate", ...body });
    }
    if (req.method === "POST" && url.pathname === "/v1/invitations") {
      if (!state.packages.some((p) => p.slug === body.package) && body.package !== "hq_package") return send(400, { error: "Package not found" });
      const inv = id("inv");
      return send(201, { id: inv, object: "invitation", status: "pending", candidate_id: body.candidate_id, package: body.package,
        invitation_url: `https://apply.checkr.test/invite/${inv}` });
    }
    send(404, { error: "Not found" });
  });
  return new Promise((resolve) => server.listen(port, () => resolve({ server, ...state, state })));
}
