// Opt-in integration test. Fixture tables are session-local TEMPORARY tables that
// shadow the real names, and ids start at 900001 so the read-only reference
// checks against other (real) tables never match real rows. Nothing persistent
// is modified.
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('path');
const {createWorkspaceModel}=require('../models/managerWorkspaceModel');

test('editing a catalogue record never creates a copy; delete is refused while referenced and audited when allowed', {skip:process.env.SERVICE_MANAGER_DB_TEST!=='true'},async()=>{
  require('dotenv').config({path:path.resolve(__dirname,'../../../../.env'),quiet:true});
  const host=process.env.DB_HOST||'localhost';
  assert.ok(['localhost','127.0.0.1','::1'].includes(host),'Integration test requires local MySQL');
  const conn=await require('mysql2/promise').createConnection({host,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',database:process.env.DB_NAME||'rewardplanners_db',dateStrings:true});
  const tables={
    service_categories:'id INT AUTO_INCREMENT PRIMARY KEY,name VARCHAR(100),service_scope VARCHAR(20),status INT,description TEXT,sort_order INT,icon VARCHAR(255),created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP',
    services:'id INT AUTO_INCREMENT PRIMARY KEY,category_id INT,name VARCHAR(255),description TEXT,service_image VARCHAR(255),sort_order INT,is_featured INT,service_scope VARCHAR(20),price DECIMAL(10,2),estimated_days INT,status INT,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP',
    service_variants:'id INT AUTO_INCREMENT PRIMARY KEY,service_id INT,variant_name VARCHAR(255),title VARCHAR(255),short_description TEXT,image_url VARCHAR(500),price DECIMAL(10,2),status INT,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP',
    service_orders:'id INT PRIMARY KEY,service_id INT,variant_id INT',
    service_pricing_history:'id INT PRIMARY KEY,service_id INT,variant_id INT,new_pricing TEXT',
    service_master_staging:'id INT PRIMARY KEY,service_id INT,variant_id INT,payload TEXT',
    service_variant_sections:'id INT PRIMARY KEY,variant_id INT,content TEXT',
    service_sections:'id INT PRIMARY KEY,service_id INT,content TEXT',
    service_documents:'id INT PRIMARY KEY,service_id INT,document_name TEXT',
    service_document_versions:'id INT PRIMARY KEY,service_id INT,definition TEXT',
    service_booking_form_versions:'id INT PRIMARY KEY,service_id INT,definition TEXT',
    service_enquiry_fields:'id INT PRIMARY KEY,service_id INT,label TEXT',
    service_order_document_requirements:'id INT PRIMARY KEY,service_id INT,variant_id INT',
    service_cart_items:'id INT PRIMARY KEY,service_id INT,variant_id INT',
    service_booking_drafts:'id INT PRIMARY KEY,service_id INT,variant_id INT,cart_item_id INT',
    service_manager_audit_logs:'id INT AUTO_INCREMENT PRIMARY KEY,actor_id INT,service_scope VARCHAR(20),entity_type VARCHAR(40),entity_id INT,action VARCHAR(60),reason VARCHAR(500),before_json JSON,after_json JSON,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP',
  };
  // One connection only: temporary tables are visible to this session alone.
  const db={execute:(...args)=>conn.execute(...args),query:(...args)=>conn.query(...args),getConnection:async()=>({execute:(...args)=>conn.execute(...args),query:(...args)=>conn.query(...args),beginTransaction:()=>conn.beginTransaction(),commit:()=>conn.commit(),rollback:()=>conn.rollback(),release:()=>{}})};
  try{
    for(const [table,columns]of Object.entries(tables))await conn.query(`CREATE TEMPORARY TABLE ${table} (${columns}) ENGINE=InnoDB`);
    await conn.query("INSERT INTO service_categories (id,name,service_scope,status,sort_order) VALUES (900001,'Licences','in_house',1,0),(900002,'Empty','in_house',1,0)");
    await conn.query("INSERT INTO services (id,category_id,name,service_scope,price,estimated_days,status,sort_order,is_featured) VALUES (900001,900001,'Driving licence','in_house',500,7,1,0,0)");
    await conn.query("INSERT INTO service_variants (id,service_id,variant_name,title,price,status) VALUES (900001,900001,'Two-wheeler','Two-wheeler licence',500,1),(900002,900001,'Mistake','Mistake',100,1)");
    await conn.query('INSERT INTO service_orders VALUES (900001,900001,900001)');
    await conn.query('INSERT INTO service_cart_items VALUES (1,900001,900002)');
    await conn.query('INSERT INTO service_booking_drafts VALUES (1,900001,900002,1),(2,900001,900002,NULL)');
    await conn.query("INSERT INTO service_pricing_history VALUES (1,900001,900001,'kept'),(2,900001,900002,'unused pricing')");
    await conn.query("INSERT INTO service_variant_sections VALUES (1,900001,'kept'),(2,900002,'description'),(3,900002,'included')");
    await conn.query("INSERT INTO service_master_staging VALUES (1,900001,900002,'staged pricing')");
    const model=createWorkspaceModel(db);
    const version=async(kind,id)=>(await model.list(kind,{search:''})).rows.find(row=>Number(row.id)===id).version;

    // Edit: updates the same row, no new row.
    await model.save('variants',900001,{service_id:900001,variant_name:'Two-wheeler (edited)',title:'Two-wheeler licence',status:1,version:await version('variants',900001),reason:'Rename'},35);
    const [variants]=await conn.query('SELECT id,variant_name FROM service_variants ORDER BY id');
    assert.deepEqual(variants.map(row=>[row.id,row.variant_name]),[[900001,'Two-wheeler (edited)'],[900002,'Mistake']],'Editing a variant must not create a copy');
    await model.save('categories',900002,{name:'Empty (edited)',status:1,sort_order:0,version:await version('categories',900002),reason:'Rename'},35);
    await model.save('services',900001,{category_id:900001,name:'Driving licence',status:1,estimated_days:7,sort_order:0,is_featured:0,version:await version('services',900001),reason:'Touch'},35);
    const [[counts]]=await conn.query('SELECT (SELECT COUNT(*) FROM service_categories) AS categories,(SELECT COUNT(*) FROM services) AS services');
    assert.deepEqual([Number(counts.categories),Number(counts.services)],[2,1],'Editing categories and services must not create copies either');

    // Delete is refused while something still references the record.
    await assert.rejects(model.remove('variants',900001,{reason:'cleanup'},35),error=>error.status===409&&/1 orders/.test(error.message));
    await assert.rejects(model.remove('services',900001,{reason:'cleanup'},35),error=>error.status===409&&/variants/.test(error.message));
    await assert.rejects(model.remove('categories',900001,{reason:'cleanup'},35),error=>error.status===409&&/services/.test(error.message));
    await assert.rejects(model.remove('variants',900002,{},35),/reason/i,'A reason is required');

    // An unused record is deleted and the deletion is audited with the old values.
    await assert.rejects(model.remove('variants',900002,{reason:'Created by mistake'},35), /cart items/);
    await assert.rejects(model.remove('variants',900001,{reason:'Test cleanup',remove_test_drafts:true},35), /orders/);
    assert.deepEqual(await model.remove('variants',900002,{reason:'Created by mistake',remove_test_drafts:true},35),{id:900002,deleted:true});
    await model.remove('categories',900002,{reason:'Not needed'},35);
    const [[left]]=await conn.query('SELECT (SELECT COUNT(*) FROM service_variants WHERE id=900002) AS variant,(SELECT COUNT(*) FROM service_categories WHERE id=900002) AS category');
    assert.deepEqual([Number(left.variant),Number(left.category)],[0,0]);
    const [audits]=await conn.query("SELECT entity_type,entity_id,reason,JSON_UNQUOTE(JSON_EXTRACT(before_json,'$.variant_name')) AS old_name FROM service_manager_audit_logs WHERE action='deleted' ORDER BY id");
    assert.deepEqual(audits.map(row=>[row.entity_type,row.entity_id,row.reason]),[['variants',900002,'Created by mistake'],['categories',900002,'Not needed']]);
    assert.equal(audits[0].old_name,'Mistake');
    const [[snapshot]] = await conn.query("SELECT before_json FROM service_manager_audit_logs WHERE action='deleted' AND entity_type='variants' AND entity_id=900002");
    const saved = typeof snapshot.before_json === 'string' ? JSON.parse(snapshot.before_json) : snapshot.before_json;
    assert.equal(saved.deleted_related_records.service_pricing_history[0].new_pricing,'unused pricing');
    assert.equal(saved.deleted_related_records.service_variant_sections.length,2);
    assert.equal(saved.deleted_related_records.service_master_staging[0].payload,'staged pricing');
    assert.equal(saved.deleted_related_records.service_cart_items.length,1);
    assert.equal(saved.deleted_related_records.service_booking_drafts.length,2);
    const [[draftsLeft]] = await conn.query('SELECT (SELECT COUNT(*) FROM service_cart_items) AS carts,(SELECT COUNT(*) FROM service_booking_drafts) AS drafts');
    assert.deepEqual([draftsLeft.carts,draftsLeft.drafts],[0,0]);
    const [history] = await conn.query('SELECT variant_id FROM service_pricing_history');
    assert.deepEqual(history.map(row=>row.variant_id),[900001],'Order-linked history remains untouched');
    const [sections] = await conn.query('SELECT variant_id FROM service_variant_sections');
    assert.deepEqual(sections.map(row=>row.variant_id),[900001]);
    // Once the unused service has no customer references, its own content/history
    // also moves into the audit, allowing the parent service to be removed.
    await conn.query("INSERT INTO services (id,category_id,name,service_scope,status) VALUES (900003,900001,'Unused service','in_house',0)");
    await conn.query("INSERT INTO service_pricing_history VALUES (3,900003,NULL,'service pricing')");
    await conn.query("INSERT INTO service_sections VALUES (1,900003,'common content')");
    await conn.query("INSERT INTO service_documents VALUES (1,900003,'ID proof'),(2,900003,'Address proof')");
    await conn.query("INSERT INTO service_document_versions VALUES (1,900003,'document configuration')");
    await conn.query("INSERT INTO service_booking_form_versions VALUES (1,900003,'booking configuration')");
    await conn.query("INSERT INTO service_enquiry_fields VALUES (1,900003,'Name'),(2,900003,'Phone'),(3,900003,'Message')");
    // Even without an order row, a frozen customer document requirement blocks cleanup.
    await conn.query('INSERT INTO service_order_document_requirements VALUES (1,900003,NULL)');
    await assert.rejects(model.remove('services',900003,{reason:'Remove sample'},35), /order documents/);
    const [[untouched]] = await conn.query('SELECT COUNT(*) AS total FROM service_documents WHERE service_id=900003');
    assert.equal(untouched.total,2);
    await conn.query('DELETE FROM service_order_document_requirements WHERE id=1');
    await model.remove('services',900003,{reason:'Remove sample'},35);
    const [[removed]] = await conn.query('SELECT COUNT(*) AS total FROM services WHERE id=900003');
    assert.equal(removed.total,0);
    const [[serviceAudit]] = await conn.query("SELECT before_json FROM service_manager_audit_logs WHERE action='deleted' AND entity_type='services' AND entity_id=900003");
    const serviceSnapshot = typeof serviceAudit.before_json === 'string' ? JSON.parse(serviceAudit.before_json) : serviceAudit.before_json;
    for (const [table, count] of [['service_documents',2],['service_document_versions',1],['service_booking_form_versions',1],['service_enquiry_fields',3]]) {
      assert.equal(serviceSnapshot.deleted_related_records[table].length,count, `${table} preserved in audit`);
      const [[remaining]] = await conn.query(`SELECT COUNT(*) AS total FROM ${table} WHERE service_id=900003`);
      assert.equal(remaining.total,0, `${table} cleaned up`);
    }
  }finally{await conn.end();}
});
