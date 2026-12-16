const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const db = require('../../../../config/database');
const {authenticateToken,authorizeRoles}=require('../../../../middleware/auth');
const {createWorkspaceModel}=require('../models/managerWorkspaceModel');
const {createServiceMasterModel}=require('../models/serviceMasterModel');
const {rewardRuleCapability}=require('../utils/serviceReadinessSchema');
const P=require('../utils/managerPolicy');
const workspace=createWorkspaceModel(db);
const serviceMaster=createServiceMasterModel(db);
const router=express.Router();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1},fileFilter:(_req,file,done)=>{
  if(!['image/png','image/jpeg','image/webp'].includes(file.mimetype))return done(P.invalid('Choose a PNG, JPEG or WebP image.'));
  done(null,true);
}});
const handle=fn=>async(req,res,next)=>{try{await fn(req,res);}catch(error){next(error);}};
router.use(authenticateToken,authorizeRoles('service_manager','admin'));
router.use(require('express-rate-limit').rateLimit({windowMs:15*60*1000,limit:60,
  keyGenerator:req=>String(req.user.user_id),skip:req=>['GET','HEAD','OPTIONS'].includes(req.method),
  standardHeaders:'draft-8',legacyHeaders:false,message:{success:false,message:'Too many service changes. Please retry later.'}}));
router.use(async(_req,_res,next)=>{try{await workspace.ready();next();}catch(error){next(error);}});
// Catalogue, pricing and publication changes alter what the home screen resolves to.
router.use((req,res,next)=>{if(!['GET','HEAD','OPTIONS'].includes(req.method))res.on('finish',()=>{if(res.statusCode<400)require('../utils/serviceHomeCache').invalidate(`service manager ${req.method} ${req.path}`);});next();});
router.use('/master',require('./serviceMasterRoute'));
router.use('/home',require('./serviceHomeRoute'));
{
  const bundles=require('../models/serviceBundlePricingModel').createBundlePricingModel(db);
  router.get('/bundles/pricing',handle(async(_req,res)=>res.json({success:true,data:await bundles.list()})));
  router.patch('/bundles/:id/pricing',handle(async(req,res)=>res.json({success:true,data:await bundles.update(P.id(req.params.id),req.body||{},req.user.user_id)})));
}
{
  // Support contacts and trust statistics: saved as drafts, shown to customers only once approved.
  const st=require('../models/serviceSupportTrustModel').createSupportTrustModel(db);
  router.get('/support-contacts',handle(async(_req,res)=>res.json({success:true,data:await st.listSupport()})));
  router.put('/support-contacts',handle(async(req,res)=>res.json({success:true,data:await st.saveSupport(req.body||{},req.user.user_id)})));
  router.post('/support-contacts/:id/approve',handle(async(req,res)=>res.json({success:true,data:await st.approveSupport(req.params.id,req.body||{},req.user.user_id,req.user.role)})));
  router.get('/trust-claims',handle(async(_req,res)=>res.json({success:true,data:await st.listClaims()})));
  router.post('/trust-claims',handle(async(req,res)=>res.status(201).json({success:true,data:await st.saveClaim(null,req.body||{},req.user.user_id)})));
  router.patch('/trust-claims/:id',handle(async(req,res)=>res.json({success:true,data:await st.saveClaim(P.id(req.params.id),req.body||{},req.user.user_id)})));
  router.post('/trust-claims/:id/:decision(approve|reject|retire)',handle(async(req,res)=>res.json({success:true,data:await st.reviewClaim(req.params.id,{approve:'approved',reject:'rejected',retire:'retired'}[req.params.decision],req.body||{},req.user.user_id,req.user.role)})));
  // Read-only diagnostics.
  const diag=require('../models/serviceDiagnosticsModel').createDiagnosticsModel(db);
  router.get('/diagnostics/content-duplicates',handle(async(req,res)=>res.json({success:true,data:await diag.contentDuplicates({serviceId:req.query.service_id||null})})));
  router.get('/diagnostics/pricing',handle(async(req,res)=>res.json({success:true,data:await diag.pricingAudit({variantId:req.query.variant_id,actor:req.user.user_id})})));
  router.get('/diagnostics/reward-fractions',handle(async(_req,res)=>res.json({success:true,data:await diag.rewardFractions()})));
  router.get('/diagnostics/tax-configuration',handle(async(_req,res)=>res.json({success:true,data:await diag.taxConfiguration()})));
}
{
  // Unpaid orders: read-only report, read-only Razorpay check, and the reconciled close action.
  const closure=require('../utils/paymentClosure');
  const parentId=value=>{if(!/^[a-f0-9-]{36}$/i.test(String(value)))throw P.invalid('A valid parent order reference is required.');return String(value);};
  router.get('/unpaid-orders',handle(async(_req,res)=>res.json({success:true,data:await closure.unpaidReport(db)})));
  router.get('/unpaid-orders/:parentOrderId/reconcile',handle(async(req,res)=>res.json({success:true,data:await closure.reconcileRazorpay(db,parentId(req.params.parentOrderId),closure.reconciliationClient(require('../middlewares/razorpay')))})));
  router.post('/unpaid-orders/:parentOrderId/close',handle(async(req,res)=>{
    P.text(req.body?.reason,'Reason',500);
    if(req.body?.confirm!==true)throw P.invalid('Confirm that this unpaid order should be closed after Razorpay reconciliation.',409);
    const result=await closure.closeUnpaidParent(db,parentId(req.params.parentOrderId),{reason:'manager_cancel',actor:req.user.user_id,client:closure.reconciliationClient(require('../middlewares/razorpay')),finalize:require('../utils/paymentFinalizer').finalizePaidServiceOrder});
    await db.execute("INSERT INTO service_manager_audit_logs (actor_id,service_scope,entity_type,entity_id,action,reason,before_json,after_json) VALUES (?,'in_house','orders',0,'close_unpaid',?,?,?)",[req.user.user_id,String(req.body.reason).slice(0,500),JSON.stringify({parent_order_id:req.params.parentOrderId}),JSON.stringify(result)]);
    res.json({success:true,data:result});
  }));
}
router.get('/dashboard/summary',handle(async(req,res)=>res.json({success:true,data:await workspace.summary(req.query)})));
router.get('/in-house/summary',handle(async(req,res)=>res.json({success:true,data:await workspace.summary(req.query)})));
router.get('/audit-logs',handle(async(req,res)=>res.json({success:true,data:await workspace.history(req.query)})));
router.get('/reward-rules/capabilities',handle(async(req,res)=>res.json({success:true,data:await rewardRuleCapability(db,req.user.role)})));
router.patch('/classification/:kind/:id',authorizeRoles('admin'),handle(async(req,res)=>res.json({success:true,data:await require('../models/serviceClassificationModel').createClassificationModel(db)(req.params.kind,req.params.id,req.body,req.user.user_id)})));
router.get('/catalog/:kind',handle(async(req,res)=>res.json({success:true,data:await workspace.list(req.params.kind,req.query)})));
router.get('/services/:id/documents',handle(async(req,res)=>res.json({success:true,data:await workspace.documents(P.id(req.params.id))})));
router.post('/services/:id/documents',handle(async(req,res)=>res.status(201).json({success:true,data:await workspace.saveDocument(P.id(req.params.id),null,req.body,req.user.user_id)})));
router.patch('/services/:id/documents/:documentId',handle(async(req,res)=>res.json({success:true,data:await workspace.saveDocument(P.id(req.params.id),P.id(req.params.documentId),req.body,req.user.user_id)})));
async function save(req,res) {
  if(!['categories','services','variants'].includes(req.params.kind))throw P.invalid('Unknown catalogue type.');
  let imagePath;
  if(req.file){
    // Decode and re-encode to reject disguised files and strip embedded metadata.
    const buffer=await require('sharp')(req.file.buffer,{limitInputPixels:25000000}).rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer();
    imagePath=`public/service-manager/${req.params.kind}/${crypto.randomUUID()}.webp`;
    await require('../../../../utils/r2upload').uploadToR2(buffer,imagePath,'image/webp');
  }
  let data;
  try { data=await workspace.save(req.params.kind,req.params.id?P.id(req.params.id):null,req.body,req.user.user_id,imagePath); }
  catch(error){
    if(imagePath)try{await require('../../../../utils/r2delete').deleteFromR2(imagePath);}catch(cleanupError){console.error('[service-manager upload cleanup]',cleanupError.code||'failed');}
    throw error;
  }
  res.status(req.params.id?200:201).json({success:true,data});
}
router.post('/catalog/categories/:id/move',handle(async(req,res)=>res.json({success:true,data:await workspace.moveCategory(P.id(req.params.id),req.body?.direction,req.user.user_id)})));
router.post('/catalog/:kind',upload.single('image'),handle(save));
router.patch('/catalog/:kind/:id',upload.single('image'),handle(save));
router.delete('/catalog/:kind/:id',handle(async(req,res)=>{
  if(!['categories','services','variants'].includes(req.params.kind))throw P.invalid('Unknown catalogue type.');
  res.json({success:true,data:await workspace.remove(req.params.kind,P.id(req.params.id),req.body||{},req.user.user_id)});
}));
router.patch('/pricing/:id',handle(async(req,res)=>res.json({success:true,data:await workspace.commercial(P.id(req.params.id),req.body,req.user.user_id,'pricing',req.user.role)})));
router.patch('/reward-rules/:id',handle(async(req,res)=>res.json({success:true,data:await workspace.commercial(P.id(req.params.id),req.body,req.user.user_id,'rewards',req.user.role)})));
router.post('/reward-rules/preview',handle(async(req,res)=>{
  const body=req.body||{};
  const rewards={
    mode:body.mode, earn_reward_type:body.earn_reward_type, earn_reward_value:body.earn_reward_value,
    max_earn_reward:body.max_earn_reward, redemption_type:body.redemption_type,
    redemption_value:body.redemption_value, max_redemption_amount:body.max_redemption_amount,
  };
  res.json({success:true,data:await serviceMaster.preview({...body,rewards})});
}));
router.use((error,_req,res,_next)=>{
  const status=error.status|| (error instanceof multer.MulterError?400:500);
  if(status===500)console.error('[service-manager]',error.code||error.message);
  res.status(status).json({success:false,message:status===500?'Unable to complete the service operation. Please retry.':error.message,...(status<500&&error.code&&/^[A-Z_]+$/.test(error.code)?{code:error.code}:{}),...(status<500&&Array.isArray(error.errors)?{errors:error.errors,warnings:error.warnings||[]}:{})});
});
module.exports=router;
