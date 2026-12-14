const test=require('node:test');
const assert=require('node:assert/strict');
const P=require('../utils/managerPolicy');
const {createWorkspaceModel}=require('../models/managerWorkspaceModel');
const {updateManagerOrderStatus}=require('../utils/managerOrderStatus');

test('commercial amounts use exact decimal parsing and reject malformed or excessive prices',()=>{
  assert.equal(P.money('12345678.99'),'12345678.99');
  assert.equal(P.cents('0.29'),29n);
  for(const value of ['-1','1e3','Infinity','1.001','100000000.00',null,true,''])assert.throws(()=>P.money(value));
  assert.deepEqual(P.price({original_price:'500',price:'450.25'}),{original_price:'500.00',price:'450.25'});
  assert.throws(()=>P.price({original_price:'500',price:'501'}));
});
test('dates reject invalid calendar values and reversed ranges',()=>{
  for(const query of [{from:'2026-02-30'},{to:'no'},{from:'2026-11-17',to:'2026-11-01'}])assert.throws(()=>P.dates(query));
  assert.equal(P.dates({from:'2024-02-29'}).from,'2024-02-29');
});
test('rewards reject ambiguous modes, fractional fixed coins, and percentage overflow',()=>{
  const rule={mode:'both',earn_reward_type:'fixed',earn_reward_value:'20',max_earn_reward:'',redemption_type:'percentage',redemption_value:'10',max_redemption_amount:'50'};
  assert.equal(P.rewards(rule).can_redeem_reward,1);
  for(const override of [{mode:'direct_rp'},{earn_reward_value:'1.25'},{redemption_value:'101'},{max_redemption_amount:'1.5'}])assert.throws(()=>P.rewards({...rule,...override}));
});
test('fulfilment cannot fabricate payment or bypass cancellation review',()=>{
  P.transition({status:'documents_uploaded',payment_status:'paid'},'in_progress');
  P.transition({status:'in_progress',payment_status:'paid'},'completed');
  for(const [current,payment,next] of [['pending_payment','pending','completed'],['documents_pending','paid','completed'],['in_progress','paid','cancelled'],['completed','paid','in_progress']])assert.throws(()=>P.transition({status:current,payment_status:payment},next));
});

function commercialHarness({failure}={}){
  const calls=[];
  const serviceMaster={updateVariantPricing:async(...args)=>{calls.push(args);if(failure)throw failure;return {saved:true};}};
  return {calls,model:createWorkspaceModel({}, {serviceMaster})};
}
test('Pricing Management delegates to Service Master validation, history and audit with the same version and actor',async()=>{
  const {model,calls}=commercialHarness();
  await model.commercial(2,{original_price:'600',price:'450',approved_mrp:'650',mrp_approval_confirmed:true,confirm_live_change:true,version:'variant-version',reason:'New rate'},35,'pricing','service_manager');
  assert.deepEqual(calls[0],[2,{price:'450',original_price:'600',approved_mrp:'650',mrp_approval_confirmed:true,confirm_live_change:true,version:'variant-version',reason:'New rate'},35,'service_manager']);
});
test('Reward Rules delegates the complete reward setup and acknowledgment to Service Master policy checks',async()=>{
  const {model,calls}=commercialHarness();
  await model.commercial(2,{mode:'both',earn_reward_type:'percentage',earn_reward_value:'5',max_earn_reward:'100',redemption_type:'fixed',redemption_value:'50',max_redemption_amount:'50',policy_acknowledged:true,version:'variant-version',reason:'Approved rules'},35,'rewards','admin');
  assert.deepEqual(calls[0],[2,{
    rewards:{mode:'both',earn_reward_type:'percentage',earn_reward_value:'5',max_earn_reward:'100',redemption_type:'fixed',redemption_value:'50',max_redemption_amount:'50'},
    reward_policy_acknowledged:true,confirm_live_change:false,version:'variant-version',reason:'Approved rules',
  },35,'admin']);
});
test('Service Master version or policy failures are returned without a second write path',async()=>{
  const failure=Object.assign(new Error('Reward-rule changes are pending financial-policy approval.'),{status:409});
  const {model}=commercialHarness({failure});
  await assert.rejects(model.commercial(2,{mode:'earn',earn_reward_type:'fixed',earn_reward_value:'20',max_earn_reward:'',redemption_type:'fixed',redemption_value:'0',max_redemption_amount:'',policy_acknowledged:true,reason:'Attempt activation',version:'stale'},35,'rewards','service_manager'),error=>error.status===409&&error.message.includes('financial-policy'));
});

test('missing workspace migration returns actionable failure, not empty metrics',async()=>{
  await assert.rejects(createWorkspaceModel({execute:async()=>[[]]}).ready(),error=>error.status===503);
});
test('scope query input cannot select arbitrary workspaces or SQL fragments',async()=>{
  await assert.rejects(createWorkspaceModel({}).list('variants',{scope:"partner' OR 1=1"}),error=>error.status===400);
  assert.throws(()=>P.id('1 OR 1=1'));assert.throws(()=>P.status('active'));
});
test('completion with unsupported wallet schema cannot save status or issue coins',async()=>{
  const writes=[];let rolledBack=false;
  const conn={beginTransaction:async()=>{},commit:async()=>assert.fail('must not commit'),rollback:async()=>{rolledBack=true;},release:()=>{},execute:async(sql)=>{
    if(sql.includes('SELECT o.*'))return [[{id:2,user_id:7,status:'in_progress',payment_status:'paid',reward_coins_earned:'20'}]];
    if(sql.includes('SELECT id FROM service_order_cancellations'))return [[]];
    if(sql.includes('COLUMN_TYPE'))return [[{COLUMN_TYPE:"enum('ORDER_REWARD')"}]];
    writes.push(sql);return [{}];
  }};
  await assert.rejects(updateManagerOrderStatus({getConnection:async()=>conn},35,2,'completed'),error=>[409,503].includes(error.status));
  assert.equal(rolledBack,true);assert.deepEqual(writes,[]);
});
test('a repeated completed transition does not issue another award',async()=>{
  let committed=false;const queries=[];
  const conn={beginTransaction:async()=>{},commit:async()=>{committed=true;},rollback:async()=>{},release:()=>{},execute:async(sql)=>{queries.push(sql);return [[{id:2,status:'completed',payment_status:'paid',user_id:7,reward_coins_earned:'20'}]];}};
  const result=await updateManagerOrderStatus({getConnection:async()=>conn},35,2,'completed');
  assert.equal(result.changed,false);assert.equal(committed,true);assert.equal(queries.length,1);
});
