// Local mock OIDC provider that signs real RS256 ID tokens, so openid-client
// validates signature, issuer, audience, nonce, state and PKCE for real.
// Same behaviour as the inline mock in tests/companySso.test.js.
const http = require("node:http");
const crypto = require("node:crypto");

function b64url(input) {
  return Buffer.from(typeof input === "string" ? input : JSON.stringify(input)).toString("base64url");
}

async function startMockIdp() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
  const codes = new Map();
  let base;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const send = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname.endsWith("/.well-known/openid-configuration")) {
      const issuer = `${base}${url.pathname.replace("/.well-known/openid-configuration", "")}`;
      return send(200, {
        issuer,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        jwks_uri: `${base}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"],
      });
    }
    if (url.pathname === "/jwks") return send(200, { keys: [jwk] });
    if (url.pathname === "/token" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        const form = new URLSearchParams(raw);
        const entry = codes.get(form.get("code"));
        if (!entry) return send(400, { error: "invalid_grant" });
        codes.delete(form.get("code"));
        const challenge = crypto.createHash("sha256").update(form.get("code_verifier") || "").digest("base64url");
        if (challenge !== entry.codeChallenge) return send(400, { error: "invalid_grant", error_description: "pkce" });
        if (form.get("client_secret") !== entry.clientSecret || form.get("client_id") !== entry.clientId) {
          return send(401, { error: "invalid_client" });
        }
        if (form.get("redirect_uri") !== entry.redirectUri) return send(400, { error: "invalid_grant", error_description: "redirect_uri" });
        const now = Math.floor(Date.now() / 1000);
        const claims = { aud: entry.clientId, iat: now, exp: now + 300, nonce: entry.nonce, ...entry.claims };
        const header = b64url({ alg: "RS256", kid: "k1", typ: "JWT" });
        const body = b64url(claims);
        const sig = crypto.sign("RSA-SHA256", Buffer.from(`${header}.${body}`), privateKey).toString("base64url");
        return send(200, { access_token: "at", token_type: "Bearer", expires_in: 300, id_token: `${header}.${body}.${sig}` });
      });
      return undefined;
    }
    return send(404, {});
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    // Drop keep-alive sockets (openid-client uses fetch) so the test process can exit.
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
    // Simulates the user authenticating at the provider; returns the callback query.
    authorize(authorizationUrl, { clientId, clientSecret, claims }) {
      const u = new URL(authorizationUrl);
      const code = crypto.randomBytes(16).toString("hex");
      codes.set(code, {
        clientId,
        clientSecret,
        claims: typeof claims === "function" ? claims(u.searchParams) : claims,
        nonce: u.searchParams.get("nonce"),
        codeChallenge: u.searchParams.get("code_challenge"),
        redirectUri: u.searchParams.get("redirect_uri"),
      });
      return { code, state: u.searchParams.get("state") };
    },
  };
}

module.exports = { startMockIdp };
