// Opt-in integration test (SERVICE_MANAGER_DB_TEST=true). Session-local TEMPORARY copies of the
// real tables (DDL from SHOW CREATE TABLE); ids from 900001. Nothing persistent is modified.
// Publishing must ask for financial-policy approval only for reward terms customers did not
// already have live: republishing an archived service with unchanged rewards is allowed;
// new or changed rewards stay blocked while SERVICE_REWARD_RULE_CONFIGURATION_ENABLED is off,
// and the acknowledgement checkbox alone is never approval.
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('path');
const {createServiceMasterModel,rewardTermsChanged}=require('../models/serviceMasterModel');

test('reward terms: only newly live or changed terms count; switching off never does',()=>{
  const on={can_earn_reward:1,earn_reward_type:'fixed',earn_reward_value:'50.00',max_earn_reward:null,can_redeem_reward:1,redemption_type:'fixed',redemption_value:'50.00',max_redemption_amount:null};
  assert.equal(rewardTermsChanged(on,{...on,earn_reward_value:50}),false,'same value, different representation');
  assert.equal(rewardTermsChanged(on,{...on,can_redeem_reward:0}),false);
  assert.equal(rewardTermsChanged(on,{...on,earn_reward_value:'60.00'}),true);
  assert.equal(rewardTermsChanged(on,{...on,redemption_type:'percentage'}),true);
  assert.equal(rewardTermsChanged(null,on),true,'not live before');
  assert.equal(rewardTermsChanged({...on,can_earn_reward:0,earn_reward_value:'99'},{...on,can_earn_reward:0,earn_reward_value:'10'}),false,'values of a switched-off reward are irrelevant');
});

test('publish: unchanged live rewards republish; new or changed rewards need policy approval',{skip:process.env.SERVICE_MANAGER_DB_TEST!=='true'},async()=>{
  require('dotenv').config({path:path.resolve(__dirname,'../../../../.env'),quiet:true});
  const host=process.env.DB_HOST||'localhost';
  assert.ok(['localhost','127.0.0.1','::1'].includes(host),'Integration test requires local MySQL');
  const conn=await require('mysql2/promise').createConnection({host,port:Number(process.env.DB_PORT||3306),user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',database:process.env.DB_NAME||'rewardplanners_db',dateStrings:true});
  const db={execute:(...a)=>conn.execute(...a),query:(...a)=>conn.query(...a),getConnection:async()=>({execute:(...a)=>conn.execute(...a),query:(...a)=>conn.query(...a),beginTransaction:()=>conn.beginTransaction(),commit:()=>conn.commit(),rollback:()=>conn.rollback(),release:()=>{}})};
  const saved=process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
  try{
    for(const table of ['service_categories','services','service_variants','service_master_staging','service_manager_audit_logs','service_pricing_history','service_documents','service_sections']){
      const [[row]]=await conn.query(`SHOW CREATE TABLE ${table}`);
      // Same columns/enums as the real table; temporary tables cannot carry foreign keys.
      const lines=row['Create Table'].replace(/^CREATE TABLE/,'CREATE TEMPORARY TABLE').split('\n').filter(line=>!/^\s*CONSTRAINT .*FOREIGN KEY/.test(line));
      await conn.query(lines.join('\n').replace(/,(\s*\n\))/,'$1'));
    }
    await conn.query("INSERT INTO service_categories (id,name,service_scope,status) VALUES (900001,'Tax','in_house',1)");
    await conn.query(`INSERT INTO services (id,category_id,name,price,service_scope,status,publication_status,pricing_mode) VALUES
      (900001,900001,'PAN',250,'in_house',1,'published','legacy'),(900002,900001,'New',250,'in_house',0,'draft','legacy')`);
    const rewards="can_earn_reward=1,earn_reward_type='fixed',earn_reward_value=50,can_redeem_reward=1,redemption_type='fixed',redemption_value=50";
    await conn.query("INSERT INTO service_variants (id,service_id,variant_name,title,price,status) VALUES (900001,900001,'New PAN','New PAN',250,1),(900002,900002,'Plan','Plan',250,1)");
    await conn.query(`UPDATE service_variants SET ${rewards} WHERE id IN (900001,900002)`);
    process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED='false';
    const model=createServiceMasterModel(db);
    const policyError=error=>error.status===409&&/financial-policy approval/.test(error.message);

    // Archived after being live with these rewards -> republishing with the same rewards is allowed.
    await model.setPublication(900001,'archived',{reason:'Archive for content update'},35);
    await conn.query("INSERT INTO service_sections (service_id,section_type,title,content,sort_order,status) VALUES (900001,'faq','FAQ','[]',1,1)"); // content-only edit
    const result=await model.publish(900001,{reason:'Republish after content update',restore:true},35,'service_manager');
    assert.equal(result.service.publication_status,'published');

    // Already published, nothing changed -> allowed.
    await model.publish(900001,{reason:'Republish unchanged'},35,'service_manager');

    // Archived, then a staged reward change -> blocked; service and staged change are preserved.
    await model.setPublication(900001,'archived',{reason:'Archive again'},35);
    await conn.query("INSERT INTO service_master_staging (code,service_id,variant_id,payload,status,created_by) VALUES ('X',900001,900001,'{\"variant\":{\"earn_reward_value\":\"80\"}}','pending',35)");
    await assert.rejects(model.publish(900001,{reason:'Publish with higher reward',restore:true,reward_policy_acknowledged:true},35,'service_manager'),policyError,'acknowledgement alone is not approval');
    const [[after]]=await conn.query('SELECT publication_status FROM services WHERE id=900001');
    assert.equal(after.publication_status,'archived');
    const [[stage]]=await conn.query("SELECT status FROM service_master_staging WHERE service_id=900001");
    assert.equal(stage.status,'pending','staged change is kept for a later approved publish');

    // A reward edited on the variant after archiving (row changed since it was live) -> blocked.
    await conn.query("DELETE FROM service_master_staging");
    await conn.query("INSERT INTO service_manager_audit_logs (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json) SELECT 35,'in_house','variants',id,'master_pricing','Edit',JSON_OBJECT('id',id,'status',1,'can_earn_reward',1,'earn_reward_type','fixed','earn_reward_value','50.00','can_redeem_reward',0),'{}' FROM service_variants WHERE id=900001");
    await assert.rejects(model.publish(900001,{reason:'Publish',restore:true},35,'service_manager'),policyError,'redeem was not live when archived');

    // Never published with rewards -> blocked until the policy flag is on; then still needs the acknowledgement.
    await assert.rejects(model.publish(900002,{reason:'First publish'},35,'service_manager'),policyError);
    process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED='true';
    await assert.rejects(model.publish(900002,{reason:'First publish'},35,'service_manager'),error=>error.status===409&&/Confirm/.test(error.message));
  }finally{
    if(saved===undefined)delete process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;else process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED=saved;
    await conn.end();
  }
});
