const test=require('node:test');
const assert=require('node:assert/strict');
const {createServiceMasterModel}=require('../models/serviceMasterModel');
const {resetMasterSchemaCache}=require('../utils/serviceMasterSchema');

const readyColumns=Array.from({length:15},(_,index)=>({name:String(index)}));
function harness({policy=true,schema=true}={}){
  const variant={
    id:7,service_id:9,status:1,price:'100.00',original_price:'100.00',approved_mrp:null,price_includes_gst:0,
    govt_fee_type:'none',govt_fee:null,govt_fee_gst_applicable:0,follow_up_fee_type:'none',follow_up_fee:null,
    can_earn_reward:0,earn_reward_type:'fixed',earn_reward_value:'0.00',max_earn_reward:null,
    can_redeem_reward:0,redemption_type:'fixed',redemption_value:'0.00',max_redemption_amount:null,pricing_version:1,
  };
  const service={id:9,service_scope:'in_house',publication_status:'draft',status:0,pricing_mode:'legacy',pricing_version:1,gst_rate:null};
  const writes=[];
  const conn={
    beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release:()=>{},
    execute:async sql=>{
      if(sql.includes('COLUMN_TYPE'))return [[{COLUMN_TYPE:schema?"enum('ORDER_REWARD','SERVICE_REWARD','SERVICE_REDEEM','SERVICE_REFUND')":"enum('ORDER_REWARD')"}]];
      if(sql.includes('information_schema.STATISTICS'))return [[{NON_UNIQUE:schema?0:1,columns_in_index:'user_id,transaction_type,reason_code,reference_id'}]];
      writes.push(sql);return [{affectedRows:1}];
    },
    query:async(sql,args=[])=>{
      if(sql.startsWith('SELECT v.*'))return [[{...variant}]];
      if(sql.startsWith('SELECT * FROM services'))return [[{...service}]];
      if(sql.startsWith('UPDATE service_variants SET')){
        const keys=sql.slice('UPDATE service_variants SET '.length).split(' WHERE')[0].split(',').map(item=>item.replace(/=\?$/,''));
        keys.forEach((key,index)=>{variant[key]=args[index];});
        writes.push(sql);return [{affectedRows:1}];
      }
      if(sql.startsWith('SELECT * FROM service_variants'))return [[{...variant}]];
      throw new Error(`Unexpected SQL in reward-rule test: ${sql}`);
    },
  };
  const db={
    query:async()=>[readyColumns],
    getConnection:async()=>conn,
  };
  process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED=String(policy);
  delete process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
  resetMasterSchemaCache();
  return {model:createServiceMasterModel(db),variant,writes};
}
const request=(variant,mode,extra={})=>({
  version:JSON.stringify(variant),reason:'Unit test policy-approved change',reward_policy_acknowledged:true,
  rewards:{mode,earn_reward_type:'fixed',earn_reward_value:'10',max_earn_reward:'',redemption_type:'fixed',redemption_value:'10',max_redemption_amount:'',...extra},
});

test('authorized managers can activate each supported reward mode through Service Master',async t=>{
  const savedPolicy=process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
  try{
    for(const [mode,earn,redeem] of [['earn',1,0],['redeem',0,1],['both',1,1]]){
      await t.test(mode,async()=>{
        const {model,variant}=harness();
        await model.updateVariantPricing(variant.id,request(variant,mode),35,'admin');
        assert.equal(variant.can_earn_reward,earn);
        assert.equal(variant.can_redeem_reward,redeem);
        assert.equal(variant.pricing_version,2);
      });
    }
  }finally{
    if(savedPolicy===undefined)delete process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
    else process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED=savedPolicy;
    resetMasterSchemaCache();
  }
});

test('authorized rule changes allow percentage configuration and disabling rewards',async()=>{
  const savedPolicy=process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
  try{
    const {model,variant}=harness();
    await model.updateVariantPricing(variant.id,request(variant,'earn',{earn_reward_type:'percentage',earn_reward_value:'7.5'}),35,'service_manager');
    assert.equal(variant.earn_reward_type,'percentage');
    assert.equal(variant.earn_reward_value,'7.50');
    const disable=request(variant,'none');
    disable.version=JSON.stringify(variant);
    await model.updateVariantPricing(variant.id,disable,35,'service_manager');
    assert.equal(variant.can_earn_reward,0);
    assert.equal(variant.can_redeem_reward,0);
  }finally{
    if(savedPolicy===undefined)delete process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
    else process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED=savedPolicy;
    resetMasterSchemaCache();
  }
});

test('new activation is rejected without acknowledgement, policy approval or wallet schema compatibility',async()=>{
  const savedPolicy=process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
  try{
    for(const options of [{policy:false},{schema:false}]){
      const {model,variant,writes}=harness(options);
      await assert.rejects(model.updateVariantPricing(variant.id,request(variant,'earn'),35,'admin'),error=>error.status===409);
      assert.equal(variant.can_earn_reward,0);
      assert.equal(writes.some(sql=>sql.startsWith('UPDATE service_variants SET')),false);
    }
    const {model,variant,writes}=harness();
    const unacknowledged=request(variant,'redeem');unacknowledged.reward_policy_acknowledged=false;
    await assert.rejects(model.updateVariantPricing(variant.id,unacknowledged,35,'admin'),error=>error.status===409);
    assert.equal(variant.can_redeem_reward,0);
    assert.equal(writes.some(sql=>sql.startsWith('UPDATE service_variants SET')),false);
  }finally{
    if(savedPolicy===undefined)delete process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED;
    else process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED=savedPolicy;
    resetMasterSchemaCache();
  }
});
