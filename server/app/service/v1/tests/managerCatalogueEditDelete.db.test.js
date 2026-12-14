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
    assert.deepEqual(await model.remove('variants',900002,{reason:'Created by mistake'},35),{id:900002,deleted:true});
    await model.remove('categories',900002,{reason:'Not needed'},35);
    const [[left]]=await conn.query('SELECT (SELECT COUNT(*) FROM service_variants WHERE id=900002) AS variant,(SELECT COUNT(*) FROM service_categories WHERE id=900002) AS category');
    assert.deepEqual([Number(left.variant),Number(left.category)],[0,0]);
    const [audits]=await conn.query("SELECT entity_type,entity_id,reason,JSON_UNQUOTE(JSON_EXTRACT(before_json,'$.variant_name')) AS old_name FROM service_manager_audit_logs WHERE action='deleted' ORDER BY id");
    assert.deepEqual(audits.map(row=>[row.entity_type,row.entity_id,row.reason]),[['variants',900002,'Created by mistake'],['categories',900002,'Not needed']]);
    assert.equal(audits[0].old_name,'Mistake');
  }finally{await conn.end();}
});
