const test=require('node:test');
const assert=require('node:assert/strict');
const {createServiceMasterModel}=require('../models/serviceMasterModel');
const {resetMasterSchemaCache}=require('../utils/serviceMasterSchema');

test('pricing preview quotes zero, wallet-limited and maximum redemption from the Service Master engine',async()=>{
  const savedSettlement=process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
  delete process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
  resetMasterSchemaCache();
  const variant={
    id:7,service_id:9,price:'300.00',original_price:'400.00',approved_mrp:'400.00',price_includes_gst:1,
    govt_fee_type:'none',follow_up_fee_type:'none',can_earn_reward:0,can_redeem_reward:0,
  };
  const db={
    query:async sql=>sql.includes('information_schema.COLUMNS')
      ? [Array.from({length:15},(_,index)=>({name:String(index)}))]
      : [[{...variant,s_mode:'fixed_price',s_gst:'18.00',hsn_sac:'998232',service_code:'PAN001',s_version:1}]],
  };
  try{
    const model=createServiceMasterModel(db);
    const rules={mode:'both',earn_reward_type:'fixed',earn_reward_value:'50',max_earn_reward:'0',redemption_type:'fixed',redemption_value:'50',max_redemption_amount:'0'};
    const zero=await model.preview({variant_id:7,rewards:rules,wallet_balance:'20',requested_coins:'0'});
    assert.equal(zero.steps.approved_mrp,'400.00');
    assert.equal(zero.steps.service_price,'300.00');
    assert.equal(zero.steps.actual_eligible_coins,0);
    assert.equal(zero.steps.rp_price,'300.00');
    assert.equal(zero.steps.earn_coins,50);

    const partial=await model.preview({variant_id:7,rewards:rules,wallet_balance:'20'});
    assert.equal(partial.steps.actual_eligible_coins,20);
    assert.equal(partial.steps.rp_price,'280.00');

    const maximum=await model.preview({variant_id:7,rewards:rules});
    assert.equal(maximum.steps.actual_eligible_coins,50);
    assert.equal(maximum.steps.rp_price,'250.00');
    assert.equal(maximum.steps.gst_inclusive,true);
    assert.equal(maximum.configured_display.rp_price,'250.00');
    assert.equal(maximum.customer_display.rp_price,null,'disabled settlement is not represented as a customer-available RP price');
  }finally{
    resetMasterSchemaCache();
    if(savedSettlement===undefined)delete process.env.SERVICE_WALLET_SETTLEMENT_ENABLED;
    else process.env.SERVICE_WALLET_SETTLEMENT_ENABLED=savedSettlement;
  }
});
