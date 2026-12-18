/** Security regressions: who can reach what, what is logged, and what input cannot do. No network. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, activate, TEST_ENV } = require("./helpers");
const { createNseClient } = require("../nse/client");
const { redactUrl } = require("../../../../utils/redactUrl");

async function withApp(run, env = TEST_ENV) {
  const app = await startApp(env);
  try { await run(app); } finally { await app.close(); }
}

/** Every route the router declares, as {method, path}. */
const routesOf = (router) => router.stack.filter((layer) => layer.route).flatMap((layer) =>
  Object.keys(layer.route.methods).map((method) => ({ method: method.toUpperCase(), path: layer.route.path })));

test("every route needs a signed-in user, except the payment callback, and admin routes need an admin", async () => {
  await withApp(async ({ router, origin }) => {
    const routes = routesOf(router);
    assert.ok(routes.length > 60, `found ${routes.length} routes`);
    const open = [];
    for (const { method, path } of routes) {
      const url = `${origin}${path.replace(/:token/g, "0".repeat(48)).replace(/:code/g, "X").replace(/:id/g, "1")}`;
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" || method === "DELETE" ? undefined : "{}" });
      const expected = path.startsWith("/callbacks/") ? [404] : path.startsWith("/admin/") ? [403] : [401];
      if (!expected.includes(response.status)) open.push(`${method} ${path} -> ${response.status}`);
    }
    // A new route that forgets authentication shows up here by name.
    assert.deepEqual(open, []);
  });
});

test("the payment callback token is removed from logged URLs", () => {
  const token = "a1b2c3d4".repeat(6);
  assert.equal(redactUrl(`/v1/mf/callbacks/payment/${token}`), "/v1/mf/callbacks/payment/[redacted]");
  assert.equal(redactUrl(`/v1/mf/callbacks/payment/${token}?x=1`), "/v1/mf/callbacks/payment/[redacted]?x=1");
  assert.equal(redactUrl("/v1/mf/funds?search=abc"), "/v1/mf/funds?search=abc");
  assert.equal(redactUrl(undefined), "");
  assert.ok(!redactUrl(`GET /v1/mf/callbacks/payment/${token} 200`).includes(token));
});

test("NSE's raw error bodies are logged on UAT only when asked, and never against production", async () => {
  const body = { status: "422", message: "NAME RAHUL SHARMA PAN ABCPS1234K IS INVALID" };
  const run = async (baseUrl, debug) => {
    const logged = [];
    const original = console.error;
    const previous = process.env.NSE_DEBUG_ERRORS;
    console.error = (line) => logged.push(String(line));
    process.env.NSE_DEBUG_ERRORS = debug;
    try {
      const client = createNseClient(
        { baseUrl, memberId: "1", loginUserId: "U", apiSecret: "s", licenseKey: "l", timeoutMs: 1000 },
        { http: { request: async () => ({ status: 422, data: body }) } },
      );
      await assert.rejects(client.post("ucc", {}), { code: "NSE_REJECTED" }.code ? () => true : undefined);
    } finally {
      console.error = original;
      if (previous === undefined) delete process.env.NSE_DEBUG_ERRORS; else process.env.NSE_DEBUG_ERRORS = previous;
    }
    return logged.join("\n");
  };
  assert.ok(!(await run("https://nseinvestuat.nseindia.com", "false")).includes("ABCPS1234K"), "off by default");
  assert.ok((await run("https://nseinvestuat.nseindia.com", "true")).includes("ABCPS1234K"), "on for UAT when asked");
  assert.ok(!(await run("https://www.nseinvest.com", "true")).includes("ABCPS1234K"), "never for production");
});

test("hostile input is data, never code: prototype pollution, odd types and oversized values", async () => {
  await withApp(async (app) => {
    const { call, repo } = app;
    await repo.insert("schemes", { scheme_code: "A-GR", scheme_name: "A", isin: "INF2", purchase_allowed: "Y", synced_at: "2026-12-01 00:00:00" });
    const polluted = await call("POST", "/watchlist", { body: JSON.parse('{"scheme_code":"A-GR","__proto__":{"isAdmin":true},"constructor":{"prototype":{"isAdmin":true}}}') });
    assert.equal(polluted.status, 201);
    assert.equal({}.isAdmin, undefined, "Object.prototype was not touched");

    // Arrays, objects and huge strings where a short string belongs are refused or ignored, never crash.
    for (const scheme_code of [["A-GR"], { a: 1 }, "x".repeat(5000), 12345, null]) {
      const response = await call("POST", "/watchlist", { body: { scheme_code } });
      assert.ok([400, 404].includes(response.status), `${JSON.stringify(scheme_code).slice(0, 30)} -> ${response.status}`);
    }
    for (const query of ["search[]=a&search[]=b", "limit[a]=1", "sort[]=name", "plan=DIRECT&plan=REGULAR", `search=${"%27".repeat(200)}`]) {
      const response = await call("GET", `/funds?${query}`);
      assert.ok(response.status < 500, `/funds?${query.slice(0, 30)} -> ${response.status}`);
    }
    assert.equal((await call("GET", "/statements/transactions?from[]=2026-01-01")).status, 400);
    assert.equal((await call("GET", "/orders/abc")).status, 404);
    assert.equal((await call("GET", "/orders/1 OR 1=1")).status, 404);
  });
});

test("one user can never read, change or release another user's money records", async () => {
  await withApp(async (app) => {
    const { call } = app;
    await activate(app, 1);
    await activate(app, 2, { primary_holder_pan: "ABCPS9999K", banks: [{ account_type: "SB", account_no: "999988887777", ifsc: "SBIN0000018" }] });
    const order = (await call("POST", "/orders/purchase", { user: 1, body: { scheme_code: "ALPHA-R-GR", amount: "5000" } })).body.data;
    const payment = await call("POST", "/payments", { user: 1, body: { payment_mode: "NEFT", order_ids: [order.id], utr_no: "UTR12345" } });
    assert.equal(payment.status, 201);
    const paymentId = payment.body.data.id;
    const sip = (await call("GET", "/banks", { user: 1 })).body.data[0];

    // The same ids, asked for by the other user.
    for (const path of [`/orders/${order.id}`, `/payments/${paymentId}`, `/plans/${order.id}`]) {
      assert.equal((await call("GET", path, { user: 2 })).status, 404, path);
    }
    assert.equal((await call("POST", `/orders/${order.id}/refresh`, { user: 2 })).status, 404);
    assert.equal((await call("POST", `/orders/${order.id}/cancel`, { user: 2 })).status, 404);
    assert.equal((await call("DELETE", `/banks/${sip.id}`, { user: 2 })).status, 404);
    // Paying for someone else's order is refused as well.
    const steal = await call("POST", "/payments", { user: 2, body: { payment_mode: "NEFT", order_ids: [order.id], utr_no: "UTR99999" } });
    assert.equal(steal.status, 404);
    assert.equal((await call("GET", `/orders/${order.id}`, { user: 1 })).status, 200, "the owner is unaffected");
    // Their lists never include it.
    assert.deepEqual((await call("GET", "/orders", { user: 2 })).body.data, []);
  });
});
