const test = require("node:test");
const assert = require("node:assert/strict");
const { parseAd, available, capped, dayStart } = require("../utils/mobileAds");
const now = Date.now();
const ad = {
  status: "active", starts: now - 60000, ends: now + 3600000, priority: 50, companies: [12],
  claim_limit: 1, fee: 100, paid: 20, invoice: "RP",
  creative: { format:"offer", title:"Summer", brand:"Test", coupon:true, placements:["offers"], cap:2 },
};

test("direct publication only targets assigned companies and valid actions", () => {
  assert.equal(parseAd(ad,[12]).status,"active");
  for (const change of [{companies:[13]}, {companies:[]}, {paid:101}, {status:"pending"}, {ends:ad.starts},
    ...[{url:"javascript:alert(1)"},{media:"https://invalid.test/abc"},{placements:["checkout"]},{cap:-1}]
      .map(data => ({creative:{...ad.creative,...data}}))]) {
    assert.throws(() => parseAd({...ad,...change},[12]));
  }
});

test("schedule boundaries, pause and daily cap reset at midnight IST", () => {
  assert.equal(available(ad,ad.starts),true);
  assert.equal(available(ad,ad.ends),false);
  assert.equal(available({...ad,status:"paused"},now),false);
  const row = {...ad,daily_views:2,last_view:now};
  assert.equal(capped(row,now),true);
  assert.equal(capped(row,dayStart(now)+86400000),false);
  assert.equal(parseAd({...ad,creative:{...ad.creative,format:"popup"}},[12]).creative.cap,1);
});

test("mobile campaign lifecycle using session-private MariaDB tables", {skip:process.env.TEST_LOCAL_MOBILE_ADS!=="1"}, async t => {
  const fs = require("node:fs");
  const path = require("node:path");
  const env = require("dotenv").parse(fs.readFileSync(path.join(__dirname,"../.env")));
  assert.ok(["localhost","127.0.0.1"].includes(env.DB_HOST));
  const conn = await require("mysql2/promise").createConnection({host:env.DB_HOST,port:env.DB_PORT,user:env.DB_USER,
    password:env.DB_PASSWORD,database:env.DB_NAME});
  t.after(() => conn.end());
  const migration = ["marketing_mobile_offers","marketing_campaign_channels"]
    .map(file=>fs.readFileSync(path.join(__dirname,"../migrations/"+file+".sql"),"utf8")).join("\n");
  for (const sql of migration.split(";").filter(s => s.trim())) {
    assert.match(sql.trim(),/^CREATE TABLE IF NOT EXISTS marketing_(mobile|ad)_/);
    await conn.query(sql.replace("CREATE TABLE IF NOT EXISTS","CREATE TEMPORARY TABLE")
      .replace(/,\s*FOREIGN KEY[^\n]+/g,""));
  }
  for (const table of [
    "customer (user_id INT,company_id INT,company_user_id INT,status INT,deleted_at DATETIME)",
    "companies (company_id INT,company_name VARCHAR(60),status INT)",
    "company_users (id INT,company_id INT,status INT,dob DATE)",
    "marketing_company_access (user_id INT,company_id INT)",
    "customer_addresses (user_id INT,city VARCHAR(50),is_default INT,status INT)",
    "notification_preferences (user_id INT,marketing_enabled INT)",
    "eusers (user_id INT,role VARCHAR(50),is_verified INT)",
    "eproducts (product_id INT,product_name VARCHAR(60),status VARCHAR(16),is_deleted INT,is_visible INT)",
    "product_images (product_id INT,image_id INT,image_url VARCHAR(80))",
    "eorders (order_id INT,user_id INT,company_id INT,status VARCHAR(30),created_at DATETIME,paid_at DATETIME)",
    "eorder_items (order_id INT,product_id INT)",
    "content_zone_entries (content_id INT,title VARCHAR(40),module VARCHAR(30),redirect_link VARCHAR(255),zone VARCHAR(40),color_value VARCHAR(12),text_color VARCHAR(12),target_type VARCHAR(40),target_id INT,target_ids JSON,image_url VARCHAR(100),start_at DATETIME,end_at DATETIME,is_published INT,content_type VARCHAR(20))",
    "content_zone_entry_images (content_id INT,image_id INT,is_active INT,sort_order INT,image_url VARCHAR(100))",
    "cms_splashscreen_placements (id INT,content_id INT,page_key VARCHAR(40),slot_key VARCHAR(40),platform VARCHAR(20),audience VARCHAR(30),frequency_rule VARCHAR(30),display_seconds INT,is_enabled INT)",
    "campaigns (campaign_id INT,title VARCHAR(40),module VARCHAR(30),campaign_type VARCHAR(40),status VARCHAR(20),banner_image VARCHAR(100),start_at DATETIME,end_at DATETIME,redirect_screen VARCHAR(40),redirect_type VARCHAR(40),redirect_id INT,redirect_ids JSON,redirect_url VARCHAR(100))",
    "rm_promotions (id INT,name VARCHAR(40),status VARCHAR(30),content JSON,owner_id INT,scheduled_at BIGINT)",
    "notification_campaigns (campaign_id INT,created_by INT,created_by_role VARCHAR(40),name VARCHAR(30),status VARCHAR(20))",
    "notification_campaign_recipients (campaign_id INT,notification_id INT,devices_accepted INT,status VARCHAR(30))",
    "notification_open_events (notification_id INT,campaign_id INT)",
    "rm_promotion_recipients (promotion_id INT,status VARCHAR(30))",
    "marketing_sponsorships (campaign_id INT,sponsor VARCHAR(40),invoice_ref VARCHAR(40),fee_inr INT,paid_inr INT)",
  ]) await conn.query("CREATE TEMPORARY TABLE " + table);
  await conn.query("INSERT INTO companies VALUES (12,'Example',1)");
  await conn.query("INSERT INTO eusers VALUES (20,'marketing_manager',1)");
  await conn.query("INSERT INTO marketing_company_access VALUES (20,12)");
  await conn.query("INSERT INTO company_users VALUES (1,12,1,NULL),(2,12,1,NULL)");
  await conn.query("INSERT INTO customer VALUES (3,12,1,1,NULL),(4,12,2,1,NULL)");
  await conn.query("INSERT INTO notification_preferences VALUES (3,1),(4,1)");
  const fake = (name,value) => {
    const id = require.resolve(name);
    require.cache[id] = {id,filename:id,loaded:true,exports:value};
  };
  fake("../config/database",{execute:conn.execute.bind(conn),query:conn.query.bind(conn),getConnection:async () => ({
    execute:conn.execute.bind(conn), query:conn.query.bind(conn),beginTransaction:conn.beginTransaction.bind(conn),
    rollback:conn.rollback.bind(conn),commit:conn.commit.bind(conn),release() {},
  })});
  let employeeId = 3;
  fake("../app/common/middlewares/auth",(req,res,next) => { req.user={user_id:employeeId}; next(); });
  const routes = require("../routes/mobileAds");
  const express = require("express");
  const app = express();
  app.use(express.json());
  app.use("/manager",(req,res,next) => { req.user={user_id:20}; next(); },routes.manager);
  app.use("/offers",routes.employee);
  const server = app.listen(0,"127.0.0.1");
  await require("node:events").once(server,"listening");
  t.after(() => server.close());
  async function api(path,body,status=200) {
    const response = await fetch("http://127.0.0.1:" + server.address().port + path,body && {
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status,status,text.slice(0,350));
    return JSON.parse(text);
  }
  await api("/manager",{...ad,companies:[99]},403);
  await conn.query("INSERT INTO eproducts VALUES (5,'Watch','approved',0,1)");
  await conn.query("INSERT INTO content_zone_entries (content_id,title,module,zone,color_value,is_published) VALUES (2,'Header','mobile_dashboard','navbar_background','#116699',1)");
  await conn.query("INSERT INTO notification_campaigns VALUES (7,20,'marketing_manager','Test push','draft')");
  await conn.query("INSERT INTO rm_promotions VALUES (9,'Email','draft',?,20,NULL)",[JSON.stringify({companyId:12,senderRole:"marketing_manager"})]);
  await conn.query("INSERT INTO campaigns (campaign_id,title,module,campaign_type,status) VALUES (15,'Sale','product','flash_sale','active'),(16,'Poster','product','poster','active'),(17,'Featured','product','featured','active')");
  await conn.query("INSERT INTO marketing_sponsorships VALUES (15,'Test','I',200,10)");
  await conn.query("INSERT INTO content_zone_entries (content_id,title,module,zone,content_type,is_published) VALUES (8,'Splash','mobile_dashboard','promotional_banner','image',1),(10,'Brand','product','brand_promotional_banner','image',1),(11,'Offer','product','offers_banner','image',1)");
  await conn.query("INSERT INTO cms_splashscreen_placements VALUES (4,8,'home','launch','ios','authenticated','once_per_day',3,1)");
  const link = (kind,source_id,placement="offers")=>({kind,source_id,placement,starts:ad.starts,ends:ad.ends,enabled:true});
  const channels = [link("navbar",2),link("product",5),link("push",7,"push"),link("email",9,"email"),
    link("flash",15,"home"),link("poster",16,"home"),link("featured",17,"home"),link("splash",4,"home"),
    {...link("banner",10,"home"),enabled:false},{...link("offer",11,"home"),starts:now+300000}];
  await api("/manager",{...ad,channels:[link("push",8,"push")]},403);
  const {id} = await api("/manager",{...ad,creative:{...ad.creative,festival:"Test festival"},channels});
  const {deliveryGate} = require("../utils/marketingChannels");
  assert.deepEqual((await deliveryGate(conn,"push",7,20,Date.now())).companies,[12]);
  assert.equal((await conn.query("SELECT status FROM rm_promotions WHERE id=9"))[0][0].status,"scheduled");
  assert.ok((await deliveryGate(conn,"email",9,20,ad.ends)).expired);
  assert.equal(await deliveryGate(conn,"email",81,20,now),null);
  assert.equal((await api("/manager/preview?placement=home&platform=ios")).length,4);
  assert.deepEqual((await api("/offers?placement=home&platform=android")).channels.map(c=>c.kind).sort(),["featured","flash","poster"]);
  await conn.query("UPDATE notification_preferences SET marketing_enabled=0 WHERE user_id=3");
  assert.equal((await api("/offers")).channels.length,0);
  await conn.query("UPDATE notification_preferences SET marketing_enabled=1 WHERE user_id=3");
  assert.equal((await api("/manager/"+id+"/history"))[0].action,"publish");
  assert.equal((await api("/manager/sources/product?search=Watch"))[0].id,5);
  const route = "/offers/"+id;
  const linked = (await api("/offers")).channels;
  assert.equal(linked.find(c=>c.kind==="navbar").color,"#116699");
  assert.equal(linked.find(c=>c.kind==="product").destination.deep_link,"rp://product/5");
  assert.equal((await api("/manager/"+id+"/results")).channels.length,0);
  assert.equal((await api("/manager/"+id+"/results")).bookings[0].fee_inr,200);
  await conn.query("INSERT INTO notification_campaign_recipients VALUES (7,90,1,'sent'),(7,91,0,'failed')");
  await conn.query("INSERT INTO notification_open_events VALUES (90,7)");
  assert.deepEqual((await api("/manager/"+id+"/results")).push,{accepted:1,opened:1,failed:1});
  await api(route+"/click",link("product",5));
  await api(route+"/view",link("product",5));
  await conn.query("INSERT INTO eorders VALUES (10,3,12,'paid',NOW()+INTERVAL 1 SECOND,NOW()+INTERVAL 2 SECOND)");
  await conn.query("INSERT INTO eorder_items VALUES (10,5)");
  assert.equal((await api("/manager/"+id+"/results")).conversions,1);
  await conn.query("UPDATE content_zone_entries SET is_published=0 WHERE content_id=2");
  assert.equal((await api("/offers")).channels.length,1);
  await api(route+"/click",link("navbar",2),404);
  assert.equal((await api("/offers")).ads[0].creative.brand,"Test");
  assert.equal((await api("/offers?placement=home")).ads.length,0);
  await api(route+"/view",{});
  await api(route+"/click",{});
  await api(route+"/save",{});
  const {code} = await api(route+"/claim",{});
  assert.ok(code);
  assert.equal((await api(route+"/claim",{})).code,code);
  employeeId = 4;
  await api(route+"/claim",{},409);
  employeeId = 3;
  const report = (await api("/manager")).ads[0];
  assert.equal(report.claims,1);
  assert.equal(report.views,1);
  assert.equal(report.clicks,1);
  await api("/manager",{...report,status:"paused"});
  assert.ok((await deliveryGate(conn,"push",7,20,Date.now())).wait);
  await api("/manager",report,409);
  const feed = await api("/offers");
  assert.equal(feed.ads.length,0);
  assert.equal(feed.wallet[0].code,code);
  await api("/manager/redeem",{code});
  await api("/manager/redeem",{code},409);
  assert.ok((await api("/offers")).wallet[0].redeemed);
  const paused=(await api("/manager")).ads[0];
  await api("/manager",{...paused,status:"active"});
  const active=(await api("/manager")).ads[0];
  await api("/manager",{...active,status:"archived"});
  assert.ok((await deliveryGate(conn,"email",9,20,now)).expired);
  assert.ok((await api("/manager/"+id+"/history")).some(entry=>entry.action==="resume"));
  await conn.query("CREATE TEMPORARY TABLE flea_market_locations (location_id INT,name VARCHAR(50))");
  await conn.query("CREATE TEMPORARY TABLE flea_market_schedules (schedule_id INT,location_id INT,company_id INT,scheduled_date DATE,start_time TIME,end_time TIME,status VARCHAR(20))");
  await conn.query("INSERT INTO flea_market_locations VALUES (1,'Atrium'),(2,'Other campus')");
  await conn.query("INSERT INTO companies VALUES (13,'Second',1)");
  await conn.query("INSERT INTO marketing_company_access VALUES (20,13)");
  await conn.query("INSERT INTO flea_market_schedules VALUES (21,1,12,CURDATE()+2,NULL,NULL,'scheduled'),(22,2,13,CURDATE()+2,NULL,NULL,'scheduled')");
  const media="public/mobile-ads/"+"a".repeat(36)+".jpg";
  const market={theme:"#502850",events:[21,22],sections:[
    {kind:"text",company:13,title:"Other campus",items:[]},
    {kind:"products",company:12,items:[{kind:"local",name:"Handmade bag"}]}
  ]};
  const campaign={...ad,companies:[12,13],creative:{...ad.creative,market,format:"banner",media,coupon:false,placements:["home"]}};
  await api("/manager",{...campaign,companies:[12]},400);
  const saved=await api("/manager",campaign);
  const marketPath="/offers/"+saved.id+"/market";
  const banner=(await api("/offers?placement=home")).ads[0];
  assert.equal(banner.creative.marketId,saved.id);
  assert.equal(banner.creative.market,undefined);
  const page=await api(marketPath);
  assert.deepEqual(page.events.map(e=>e.venue),["Atrium"]);
  assert.equal(page.sections.length,1);
  assert.equal(page.sections[0].items[0].name,"Handmade bag");
  await api("/offers/"+saved.id+"/view",{kind:"market_page",placement:"home",source_id:saved.id});
  assert.equal((await api("/manager/"+saved.id+"/market-report"))[0].company_name,"Example");
  await conn.query("UPDATE flea_market_schedules SET status='cancelled' WHERE schedule_id=21");
  await api(marketPath,null,404);
  assert.equal((await api("/offers?placement=home")).ads.length,0);
  await conn.query("DELETE FROM marketing_company_access WHERE user_id=20");
  await api(marketPath,null,404);
  assert.equal((await api("/offers")).wallet.length,0);
});
