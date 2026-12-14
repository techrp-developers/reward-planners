// Detects migrations 20261204_01 + 20261204_02 (service readiness). Until it is installed every caller keeps
// the 20261203 behaviour, so the code can be deployed ahead of the reviewed schema change.
const REQUIRED = [
  'service_documents.is_active', 'service_documents.subject', 'service_order_booking_details.applicant_ref',
  'service_document_versions.id', 'service_order_document_slots.slot_ref', 'service_order_document_requirements.slot_id',
  'service_support_contacts.id', 'service_trust_claims.id',
  'service_document_versions.review_state', 'service_support_contacts.approval_status', // 20261204_02
];
let cached = null, cachedAt = 0;
async function readinessSchemaReady(conn) {
  if (cached === true) return true;
  if (cached === false && Date.now() - cachedAt < 60000) return false;
  const [rows] = await conn.query(`SELECT CONCAT(TABLE_NAME,'.',COLUMN_NAME) AS name FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND CONCAT(TABLE_NAME,'.',COLUMN_NAME) IN (?)`, [REQUIRED]);
  cached = rows.length === REQUIRED.length; cachedAt = Date.now();
  return cached;
}
function resetReadinessSchemaCache() { cached = null; cachedAt = 0; }

/**
 * What the service reward wallet can actually do right now. Redemption (reserve/consume at
 * payment) and earning (credit on completion) both go through assertServiceSettlementReady,
 * so both are unavailable while SERVICE_WALLET_SETTLEMENT_ENABLED is not 'true' or the
 * wallet schema is not compatible. Configured variant rewards are never advertised then.
 */
async function walletCapability(conn) {
  const { assertServiceSettlementReady } = require('../../../../services/rewards/serviceLedger');
  try {
    await assertServiceSettlementReady(conn);
    return { settlement_enabled: true, redemption_enabled: true, earning_enabled: true, unavailable_reason: null };
  } catch (error) {
    const reason = error.code === 'SERVICE_SETTLEMENT_DISABLED' ? 'Reward points are not available for services right now.' : 'Reward points are temporarily unavailable for services.';
    return { settlement_enabled: false, redemption_enabled: false, earning_enabled: false, unavailable_reason: reason, unavailable_code: error.code || 'SERVICE_SETTLEMENT_UNAVAILABLE' };
  }
}

async function rewardRuleCapability(conn, role) {
  const { assertServiceWalletSchemaReady } = require('../../../../services/rewards/serviceLedger');
  const roleAllowed = ['service_manager', 'admin'].includes(String(role || '').toLowerCase());
  const policyApproved = process.env.SERVICE_REWARD_RULE_CONFIGURATION_ENABLED === 'true';
  let schemaCompatible = true;
  let schemaReason = null;
  try {
    await assertServiceWalletSchemaReady(conn);
  } catch (error) {
    if (!['SERVICE_WALLET_SCHEMA_REQUIRED', 'SERVICE_WALLET_INDEX_REQUIRED'].includes(error.code)) throw error;
    schemaCompatible = false;
    schemaReason = error.message;
  }
  const wallet = await walletCapability(conn);
  const reason = !roleAllowed ? 'Your account is not authorised to configure In-House reward rules.'
    : !policyApproved ? 'Reward-rule changes are pending financial-policy approval.'
      : !schemaCompatible ? schemaReason : null;
  return {
    can_configure: roleAllowed && policyApproved && schemaCompatible,
    reason,
    policy_approved: policyApproved,
    schema_compatible: schemaCompatible,
    wallet_settlement_enabled: wallet.settlement_enabled,
    operational_rewards_enabled: wallet.earning_enabled && wallet.redemption_enabled,
    wallet_reason: wallet.unavailable_reason,
  };
}

/** Zero-payable settlement needs its own approval switch in addition to wallet settlement. */
const zeroPayableEnabled = () => process.env.SERVICE_ZERO_PAYABLE_ENABLED === 'true';

/** SQL fragment limiting service_documents to active rows once the column exists. */
async function activeDocumentsSql(conn, alias = '') {
  return (await readinessSchemaReady(conn)) ? ` AND ${alias ? `${alias}.` : ''}is_active = 1` : '';
}

// Migration 20261205_01: approved MRP, GST-inclusive fixed prices, unpaid-order closures.
const PRICING_PRESENTATION = ['service_variants.approved_mrp', 'service_variants.mrp_approved_by', 'service_variants.price_includes_gst', 'service_payment_closures.state'];
let presentationCached = null, presentationAt = 0;
async function pricingPresentationReady(conn) {
  if (presentationCached === true) return true;
  if (presentationCached === false && Date.now() - presentationAt < 60000) return false;
  const [rows] = await conn.query(`SELECT CONCAT(TABLE_NAME,'.',COLUMN_NAME) AS name FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND CONCAT(TABLE_NAME,'.',COLUMN_NAME) IN (?)`, [PRICING_PRESENTATION]);
  presentationCached = rows.length === PRICING_PRESENTATION.length; presentationAt = Date.now();
  return presentationCached;
}
function resetPricingPresentationCache() { presentationCached = null; presentationAt = 0; }

module.exports = { readinessSchemaReady, resetReadinessSchemaCache, walletCapability, rewardRuleCapability, zeroPayableEnabled, activeDocumentsSql, pricingPresentationReady, resetPricingPresentationCache };
