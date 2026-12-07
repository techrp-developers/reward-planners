const M=require('./serviceMoney');
const {masterSchemaReady}=require('./serviceMasterSchema');
async function lockCheckoutAddress(conn,addressId,userId){
  const [[row]]=await conn.execute('SELECT address_id FROM customer_addresses WHERE address_id=? AND user_id=? AND status=1 FOR UPDATE',[M.reference(addressId),M.reference(userId)]);
  if(!row)throw M.failure('Select an active address belonging to your account.','INVALID_CHECKOUT_ADDRESS',400);
  return row;
}
async function lockCheckoutVariant(conn,serviceId,variantId){
  const master=await masterSchemaReady(conn);
  const [[row]]=await conn.execute(`SELECT v.*${master?', s.pricing_mode AS service_pricing_mode, s.name AS service_name':''} FROM service_variants v JOIN services s ON s.id=v.service_id JOIN service_categories c ON c.id=s.category_id
    WHERE v.id=? AND v.service_id=? AND v.status=1 AND s.status=1 AND c.status=1${master?" AND s.publication_status='published'":''} FOR UPDATE`,[M.reference(variantId),M.reference(serviceId)]);
  if(!row)throw M.failure('The selected service or variant is unavailable.','SERVICE_UNAVAILABLE',409);
  // Enquiry-only services can never reach checkout or Razorpay order creation.
  if(master&&(row.pricing_mode||row.service_pricing_mode)==='enquiry_only')throw M.failure(`${row.service_name||'This service'} is available on enquiry only. Submit an enquiry instead.`,'SERVICE_ENQUIRY_ONLY',409);
  return row;
}
async function lockCheckoutBundle(conn,bundleId){
  const [[row]]=await conn.execute('SELECT id,type FROM service_bundles WHERE id=? AND status=1 FOR UPDATE',[M.reference(bundleId)]);
  if(!row)throw M.failure('The selected service bundle is unavailable.','SERVICE_BUNDLE_UNAVAILABLE',409);
  return row;
}
module.exports={lockCheckoutAddress,lockCheckoutVariant,lockCheckoutBundle};
