// Opt-in integration test. Fixture tables are session-local TEMPORARY tables that
// shadow the real names (enums as after migration 20261212_02); ids start at 900001.
// Nothing persistent is modified.
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('path');
const {createServiceContentModel}=require('../models/serviceContentModel');
const {createWorkspaceModel}=require('../models/managerWorkspaceModel');
const R=require('../utils/serviceContentResolver');

test('service content: common content inherited dynamically, per-variant overrides, reset, documents, customer API, audit',{skip:process.env.SERVICE_MANAGER_DB_TEST!=='true'},async()=>{
  require('dotenv').config({path:path.resolve(__dirname,'../../../../.env'),quiet:true});
  const host=process.env.DB_HOST||'localhost';
  assert.ok(['localhost','127.0.0.1','::1'].includes(host),'Integration test requires local MySQL');
  const conn=await require('mysql2/promise').createConnection({host,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',database:process.env.DB_NAME||'rewardplanners_db',dateStrings:true});
  const tables={
    service_categories:'id INT AUTO_INCREMENT PRIMARY KEY,name VARCHAR(100),service_scope VARCHAR(20),status INT,description TEXT,sort_order INT,icon VARCHAR(255),created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP',
    services:"id INT AUTO_INCREMENT PRIMARY KEY,category_id INT,name VARCHAR(255),description TEXT,service_image VARCHAR(255),sort_order INT,is_featured INT,service_scope VARCHAR(20),price DECIMAL(10,2),estimated_days INT,status INT,publication_status ENUM('draft','published','archived') NOT NULL DEFAULT 'published',created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP",
    service_variants:'id INT AUTO_INCREMENT PRIMARY KEY,service_id INT,variant_name VARCHAR(255),title VARCHAR(255),short_description TEXT,image_url VARCHAR(500),price DECIMAL(10,2),status INT,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP',
    service_variant_sections:"id INT AUTO_INCREMENT PRIMARY KEY,variant_id INT,section_type ENUM('features','details','when_required','journey','trust_stats','paragraph','faq','description') NOT NULL,title VARCHAR(255),content LONGTEXT,sort_order INT",
    service_sections:"id INT AUTO_INCREMENT PRIMARY KEY,service_id INT,section_type ENUM('faq','support','info_cards','paragraph','banner','custom','common_features','common_details','common_journey','common_when_required','common_paragraph') NOT NULL,title VARCHAR(255),content LONGTEXT,sort_order INT,status TINYINT(1)",
    service_documents:"id INT AUTO_INCREMENT PRIMARY KEY,service_id INT,document_name VARCHAR(255),document_key VARCHAR(100),is_mandatory TINYINT(1),requirement_type ENUM('mandatory','conditional','optional'),condition_note VARCHAR(255),condition_rule JSON,applies_to_variant_ids JSON,sort_order INT,is_active TINYINT(1) DEFAULT 1",
    service_manager_audit_logs:'id INT AUTO_INCREMENT PRIMARY KEY,actor_id INT,service_scope VARCHAR(20),entity_type VARCHAR(40),entity_id INT,action VARCHAR(60),reason VARCHAR(500),before_json JSON,after_json JSON,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP',
  };
  const db={execute:(...args)=>conn.execute(...args),query:(...args)=>conn.query(...args),getConnection:async()=>({execute:(...args)=>conn.execute(...args),query:(...args)=>conn.query(...args),beginTransaction:()=>conn.beginTransaction(),commit:()=>conn.commit(),rollback:()=>conn.rollback(),release:()=>{}})};
  const customer=async serviceId=>{ // what GET /service/details/:id puts on each variant
    const [[service]]=await conn.query('SELECT * FROM services WHERE id=?',[serviceId]);
    const [variants]=await conn.query('SELECT * FROM service_variants WHERE service_id=? ORDER BY id',[serviceId]);
    await R.applyResolvedContent(db,service,variants);
    return Object.fromEntries(variants.map(v=>[v.id,v]));
  };
  const count=async(sql,args=[])=>Number((await conn.query(sql,args))[0][0].n);
  try{
    for(const [table,columns]of Object.entries(tables))await conn.query(`CREATE TEMPORARY TABLE ${table} (${columns}) ENGINE=InnoDB`);
    await conn.query("INSERT INTO service_categories (id,name,service_scope,status,sort_order) VALUES (900001,'Tax','in_house',1,0)");
    await conn.query("INSERT INTO services (id,category_id,name,description,service_scope,price,estimated_days,status,sort_order,is_featured) VALUES (900001,900001,'ITR filing','File your return','in_house',500,7,1,0,0),(900002,900001,'Partner','x','partner',1,1,1,0,0)");
    await conn.query("INSERT INTO service_variants (id,service_id,variant_name,title,price,status) VALUES (900001,900001,'Salaried','Salaried',500,1),(900002,900001,'Business','Business',900,1)");
    // Legacy service-level sections the old apps read stay as they are.
    await conn.query("INSERT INTO service_sections (service_id,section_type,title,content,sort_order,status) VALUES (900001,'info_cards','Why us','[\"Expert CAs\"]',9,1)");
    const content=createServiceContentModel(db,{isSchemaReady:async()=>true});
    const journey={title:'How it works',steps:[{title:'Share details',text:'Tell us about your income.'},{title:'Expert files',text:'A CA files it.'}]};
    const included={features:['Salary income','House property'],details:['Filed by a CA']};

    // 1. Common content is saved once (service-level rows only) and every variant inherits it.
    await content.save(900001,'journey',{scope:'common',value:journey},35);
    await content.save(900001,'included',{scope:'common',value:included},35);
    assert.equal(await count('SELECT COUNT(*) AS n FROM service_variant_sections'),0,'no copies per variant');
    let data=await content.get(900001);
    assert.equal(data.by_variant[900001].sources.journey,'inherited');
    assert.deepEqual(data.by_variant[900002].effective.journey,journey);
    let app=await customer(900001);
    assert.deepEqual(app[900002].features,included.features,'legacy field carries the effective content');
    assert.deepEqual(app[900001].journey,[{title:'How it works',content:[['Share details','Tell us about your income.'],['Expert files','A CA files it.']]}]);
    assert.equal(app[900001].content_sources.included,'inherited');

    // 2. A variant customises one section; only that variant changes.
    const business={features:['Business income','GST reconciliation'],details:['Filed by a CA']};
    await content.save(900001,'included',{scope:900002,value:business},35);
    app=await customer(900001);
    assert.deepEqual(app[900002].features,business.features);
    assert.deepEqual(app[900001].features,included.features);
    assert.equal(app[900002].content_sources.included,'custom');

    // 3. Updating common content updates inheriting variants and never overwrites custom content.
    await content.save(900001,'included',{scope:'common',value:{features:['Salary income','House property','Capital gains'],details:['Filed by a CA']}},35);
    app=await customer(900001);
    assert.deepEqual(app[900001].features,['Salary income','House property','Capital gains']);
    assert.deepEqual(app[900002].features,business.features,'custom content untouched');

    // 4. An intentionally empty custom section stays empty (not inherited) and is never sent as an empty block.
    await content.save(900001,'journey',{scope:900002,value:{steps:[]}},35);
    data=await content.get(900001);
    assert.equal(data.by_variant[900002].sources.journey,'custom');
    assert.deepEqual(data.by_variant[900002].effective.journey.steps,[]);
    assert.equal(await count("SELECT COUNT(*) AS n FROM service_variant_sections WHERE variant_id=900002 AND section_type='journey' AND content='[]'"),1,'marker row');
    app=await customer(900001);
    assert.deepEqual(app[900002].journey,[]);
    assert.equal(app[900001].journey.length,1);

    // 5. Reset to common content: the override is removed and the variant inherits again.
    const reset=await content.reset(900001,'journey',{variant_id:900002},35);
    assert.equal(reset.changed,true);
    assert.equal((await content.get(900001)).by_variant[900002].sources.journey,'inherited');
    assert.equal((await content.reset(900001,'journey',{variant_id:900002},35)).changed,false,'already inherited');

    // 6. Description: common plus variant override; short_description keeps its own purpose.
    await content.save(900001,'description',{scope:'common',value:{text:'File your income tax return with a CA.'}},35);
    await content.save(900001,'description',{scope:900002,value:{text:'For business owners and professionals.'}},35);
    app=await customer(900001);
    assert.equal(app[900001].description,'File your income tax return with a CA.');
    assert.equal(app[900002].description,'For business owners and professionals.');
    assert.equal(app[900002].short_description,null,'short_description is not written by the description editor');

    // 7. FAQs: common service FAQ (old apps read service_sections) + variant-specific list.
    await content.save(900001,'faq',{scope:'common',value:{items:[{question:'Who should file?',answer:'Anyone with taxable income.'}]}},35);
    await content.save(900001,'faq',{scope:900002,value:{items:[{question:'Is GST included?',answer:'GST reconciliation is part of this plan.'}]}},35);
    app=await customer(900001);
    assert.deepEqual(app[900001].faqs,[{question:'Who should file?',answer:'Anyone with taxable income.'}]);
    assert.deepEqual(app[900002].faqs,[{question:'Is GST included?',answer:'GST reconciliation is part of this plan.'}]);
    await content.save(900001,'faq',{scope:900002,value:{items:[]}},35);
    app=await customer(900001);
    assert.deepEqual(app[900002].faqs,[],'explicitly no FAQs for this variant');
    assert.equal(app[900002].content_sources.faq,'custom');
    const sections=R.publicServiceSections((await conn.query('SELECT section_type FROM service_sections WHERE service_id=900001 AND status=1'))[0]);
    assert.deepEqual(sections.map(s=>s.section_type).sort(),['faq','info_cards'],'common_* rows are never listed for the app');

    // 8. Important information: only what the manager entered.
    await content.save(900001,'important',{scope:'common',value:{when_required:{title:'When is it required?',lines:['Income above the basic exemption limit']},paragraphs:[{title:'Before you start',lines:['Keep Form 16 ready.']}]}},35);
    app=await customer(900001);
    assert.equal(app[900002].paragraphs[0].title,'Before you start');
    assert.equal(app[900002].when_required[0].title,'When is it required?');

    // 9. A new variant inherits common content (never another variant's custom content); no rows are created.
    const workspace=createWorkspaceModel(db);
    const created=await workspace.save('variants',null,{service_id:900001,variant_name:'Capital gains',title:'Capital gains',price:'1200',status:1,reason:'New variant'},35);
    assert.equal(await count('SELECT COUNT(*) AS n FROM service_variant_sections WHERE variant_id=?',[created.id]),0);
    app=await customer(900001);
    assert.deepEqual(app[created.id].features,['Salary income','House property','Capital gains']);
    assert.deepEqual(app[created.id].faqs,[{question:'Who should file?',answer:'Anyone with taxable income.'}]);
    assert.equal(app[created.id].description,'File your income tax return with a CA.');

    // A service created from the legacy catalogue form also starts as a hidden draft, even when the form says Active;
    // editing it updates the row in place and never takes the insert path.
    const newService=await workspace.save('services',null,{category_id:900001,name:'Created from category',description:'',price:'0',status:1,estimated_days:2,sort_order:0,is_featured:0,reason:'Add service'},35);
    const [[createdRow]]=await conn.query('SELECT status,publication_status FROM services WHERE id=?',[newService.id]);
    assert.deepEqual([Number(createdRow.status),createdRow.publication_status],[0,'draft']);
    const servicesBefore=await count('SELECT COUNT(*) AS n FROM services');
    await workspace.save('services',newService.id,{category_id:900001,name:'Renamed',description:'',status:0,estimated_days:2,sort_order:0,is_featured:0,reason:'Edit service',version:JSON.stringify((await conn.query('SELECT * FROM services WHERE id=?',[newService.id]))[0][0])},35);
    assert.equal(await count('SELECT COUNT(*) AS n FROM services'),servicesBefore);
    assert.equal((await conn.query('SELECT name FROM services WHERE id=?',[newService.id]))[0][0].name,'Renamed');

    // 10. Documents: effective per variant from the Documents tab; mandatory documents are always kept.
    await conn.query(`INSERT INTO service_documents (service_id,document_name,document_key,is_mandatory,requirement_type,applies_to_variant_ids,sort_order) VALUES
      (900001,'PAN card','pan',1,'mandatory',NULL,1),(900001,'GST certificate','gst',1,'mandatory','[900002]',2),(900001,'Old document','old',1,'mandatory',NULL,3)`);
    await conn.query("UPDATE service_documents SET is_active=0 WHERE document_key='old'");
    data=await content.get(900001);
    assert.deepEqual(data.by_variant[900001].documents.map(d=>d.document_key),['pan']);
    assert.deepEqual(data.by_variant[900002].documents.map(d=>[d.document_key,d.requirement]),[['pan','mandatory'],['gst','mandatory']]);

    // 11. A new (draft) service can configure every section; nothing is published.
    await conn.query("INSERT INTO services (id,category_id,name,description,service_scope,price,estimated_days,status,sort_order,is_featured,publication_status) VALUES (900010,900001,'New service','','in_house',0,1,0,0,0,'draft')");
    for(const [section,value] of [['description',{text:'A new service.'}],['included',included],['journey',journey],['important',{paragraphs:[{title:'Note',lines:['Line']}]}],['faq',{items:[{question:'Q?',answer:'A.'}]}]])
      await content.save(900010,section,{scope:'common',value},35);
    const [[draft]]=await conn.query('SELECT status,publication_status FROM services WHERE id=900010');
    assert.deepEqual([Number(draft.status),draft.publication_status],[0,'draft'],'content saves never publish');
    assert.equal((await content.get(900010)).common.configured.faq,true);

    // Validation, scope, schema readiness.
    await assert.rejects(content.save(900001,'journey',{scope:'common',value:{steps:[{title:'',text:'no title'}]}},35),/needs a title/);
    await assert.rejects(content.save(900001,'journey',{scope:999,value:journey},35),/Choose a variant/);
    await assert.rejects(content.save(900001,'faq',{scope:'common',value:{items:[{question:'No answer',answer:''}]}},35),/question and an answer/);
    await assert.rejects(content.get(900002),error=>error.status===403,'partner services are outside the workspace');
    await assert.rejects(createServiceContentModel(db,{isSchemaReady:async()=>false}).save(900001,'faq',{scope:'common',value:{items:[]}},35),error=>error.status===503);

    // Audit: service, variant, section, previous/new content, inheritance change, manager, timestamp.
    const [[custom]]=await conn.query("SELECT actor_id,entity_id,before_json,after_json,created_at FROM service_manager_audit_logs WHERE action='content_custom_included'");
    assert.equal(custom.actor_id,35);
    assert.equal(custom.entity_id,900001);
    const before=JSON.parse(custom.before_json),after=JSON.parse(custom.after_json);
    assert.deepEqual([before.variant_id,before.section,before.source,after.source],[900002,'included','inherited','custom']);
    assert.deepEqual(after.content.features,business.features);
    assert.ok(custom.created_at);
    const [[resetLog]]=await conn.query("SELECT after_json FROM service_manager_audit_logs WHERE action='content_reset_journey'");
    assert.equal(JSON.parse(resetLog.after_json).source,'inherited');
  }finally{await conn.end();}
});
