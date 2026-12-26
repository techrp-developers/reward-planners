const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { readFileSync } = require("node:fs");
const router = require("../app/common/routes/shareRoute");

test("private product sharing", { skip: !process.env.SHARE_TEST_DATABASE }, async t => {
  const db = await require("mysql2/promise").createConnection({
    host: "127.0.0.1", user: "root", database: process.env.SHARE_TEST_DATABASE,
  });
  t.after(() => db.end());
  const migration = readFileSync(require.resolve("../migrations/20261226_01_member_shares.sql"), "utf8");
  assert.match(migration, /^CREATE TABLE/);
  await db.query(migration.replace(/^CREATE TABLE/, "CREATE TEMPORARY TABLE"));
  await db.query("CREATE TEMPORARY TABLE customer(user_id INT,company_user_id INT,status INT)");
  await db.query("CREATE TEMPORARY TABLE company_users(id INT,company_id INT,status INT)");
  await db.query("CREATE TEMPORARY TABLE eproducts(product_id INT,status VARCHAR(20),is_visible INT,is_searchable INT,is_deleted INT,created_via VARCHAR(50))");
  await db.query("INSERT INTO customer VALUES (1,1,1),(2,2,1),(3,3,1),(4,4,1)");
  await db.query("INSERT INTO company_users VALUES (1,10,1),(2,10,1),(3,11,1),(4,10,0)");
  await db.query("INSERT INTO eproducts VALUES (9,'approved',1,1,0,NULL)");
  const app = express();
  app.use(express.json(), router({ db, auth(req, res, next) {
    if (!req.headers.actor) return res.sendStatus(401);
    req.user = { user_id: Number(req.headers.actor) };
    next();
  }}));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await require("node:events").once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const post = (path, actor, id = 9) => fetch(base + path, {
    method: "POST", headers: { actor, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "product", id }),
  });
  assert.equal((await post("/", "")).status, 401);
  assert.equal((await post("/", 1, -1)).status, 400);
  assert.equal((await post("/", 4)).status, 404);
  const created = await post("/", 1);
  assert.equal(created.status, 201);
  const token = (await created.json()).url.split("/").pop();
  const path = "/" + token + "/resolve";
  const preview = await (await fetch(base + "/" + token)).text();
  assert.match(preview, /rewardplanners:\/\/share/);
  assert.doesNotMatch(preview, /product|sender_id|company_id/i);
  assert.equal((await post(path, "")).status, 401);
  for (const actor of [3, 4, 99]) assert.equal((await post(path, actor)).status, 404);
  assert.deepEqual(await (await post(path, 2)).json(), { type: "product", id: 9 });
  for (const change of [
    "UPDATE eproducts SET is_visible=0",
    "UPDATE company_users SET status=0 WHERE id=1",
    "UPDATE member_shares SET revoked_at=UTC_TIMESTAMP()",
    "UPDATE member_shares SET expires_at=UTC_TIMESTAMP()",
  ]) {
    await db.beginTransaction();
    await db.query(change);
    assert.equal((await post(path, 2)).status, 404);
    await db.rollback();
  }
  const [[row]] = await db.query("SELECT open_count FROM member_shares");
  assert.equal(row.open_count, 1);
});
