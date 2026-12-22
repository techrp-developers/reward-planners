/**
 * Every NSE path used by this module, relative to /nsemfdesk/api.
 *
 * The spec (v1.9.7) and the Postman collection disagree on the casing of a few
 * paths. The spec is followed here. If UAT answers 404, override a single path
 * without a code change, for example:
 *   NSE_PATH_OVERRIDES={"ucc":"/v2/registration/CLIENTCOMMON"}
 */
const v2 = (path) => `/v2/${path}`;
const report = (name) => v2(`reports/${name}`);

const ENDPOINTS = Object.freeze({
  // Onboarding
  kycStatus: report("CLIENT_KYC_REPORT"),
  kycRegister: "/v1/EKYC/EKYCREG",
  ucc: v2("registration/CLIENTCOMMON183"),
  fatca: v2("registration/FATCA"),
  elog: v2("registration/eLOG"),
  elogBank: v2("registration/ELOGBANK"),
  aofImage: v2("fileupload/AOFIMG"),
  fatcaImage: v2("fileupload/FATCAIMG"),
  cancelCheque: v2("fileupload/CANCELCHEQUE"),
  poaUpload: v2("fileupload/POA_UPLOAD"),
  clientBank: v2("registration/CLIENTBANKDTL"),
  getLink: report("GET_LINK"),
  resendComm: v2("registration/RESEND_COMM"),
  // NSE's own verdict on a client: ucc_status (Active/Inactive) and ucc_remediation. Verified live on UAT.
  clientDetail: report("CLIENT_DETAIL_REPORT"),
  // Fallback: authorisation, FATCA and consent flags. Has no ucc_status, so it never decides readiness.
  clientAuth: report("CLIENT_AUTHORIZATION"),
  clientMaster: report("client_master_report"),
  // Masters
  masterDownload: report("MASTER_DOWNLOAD"),
  // Mandate
  mandate: v2("registration/product/MANDATE"),
  mandateImage: v2("fileupload/MANDATEIMG"),
  mandateStatus: report("MANDATE_STATUS"),
  // Transactions and payments
  order: v2("transaction/NORMAL"),
  switchOrder: v2("transaction/SWITCH"),
  utrUpdate: v2("transaction/UTRUPDATE"),
  payment: v2("payments/purchase_payment"),
  upiStatus: v2("payments/upi_status_check"),
  // Systematic plans
  sip: v2("registration/product/SIP"),
  xsip: v2("registration/product/XSIP"),
  sipTopup: v2("registration/product/SIP_TOPUP"),
  stp: v2("registration/product/STP"),
  swp: v2("registration/product/SWP"),
  sipUmrn: v2("registration/SIPUMRN"),
  xsipPause: v2("registration/XSIP_PAUSE"),
  sipAmcPause: v2("registration/SIP_AMC_PAUSE"),
  sipModify: v2("modification/product/SIP_MOD"),
  xsipModify: v2("modification/product/XSIP_MOD"),
  stpModify: v2("modification/product/STP_MOD"),
  swpModify: v2("modification/product/SWP_MOD"),
  // Cancellations
  orderCancel: v2("cancellation/ORDER_CAN"),
  sipCancel: v2("cancellation/SIP_CAN"),
  xsipCancel: v2("cancellation/XSIP_CAN"),
  dailyXsipCancel: v2("cancellation/DAILY_XSIP_CAN"),
  stpCancel: v2("cancellation/STP_CAN"),
  swpCancel: v2("cancellation/SWP_CAN"),
  // Reports
  orderStatus: report("ORDER_STATUS"),
  provisionalOrders: report("PROV_ORDERS"),
  allotments: report("ALLOTMENT_STATEMENT"),
  redemptions: report("REDEMPTION_STATEMENT"),
  redemptionPayout: report("REDEMPTION_PAYOUT"),
  redemptionPayoutNonDemat: report("REDEMPTION_PAYOUT_NON_DEMAT"),
  transactionDetail: report("TRANSACTION_DETAIL_REPORT"),
  orderLifecycle: report("order_lifecycle"),
  fatcaReport: report("FATCA_REPORT"),
  elogReport: report("ELOG_UPLOAD_REPORT"),
  // NSE spells this "UPLODA".
  aofReport: report("AOF_IMAGE_UPLODA_REPORT"),
  sipRegReport: report("SIP_REG_REPORT"),
  sipCancelReport: report("SIP_CAN_REPORT"),
  sipDueReport: report("SIP_INST_DUE_REPORT"),
  sipTopupReport: report("SIP_TOPUP_REPORT"),
  stepUpReport: report("STEPUP_REG_REPORT"),
  xsipRegReport: report("XSIP_REG_REPORT"),
  xsipCancelReport: report("XSIP_CAN_REPORT"),
  xsipDueReport: report("XSIP_INST_DUE_REPORT"),
  xsipTopupReport: report("XSIP_TOPUP_REPORT"),
  stpRegReport: report("STP_REG_REPORT"),
  stpCancelReport: report("STP_CAN_REPORT"),
  stpDueReport: report("STP_INST_DUE_REPORT"),
  swpRegReport: report("SWP_REG_REPORT"),
  swpCancelReport: report("SWP_CAN_REPORT"),
  swpDueReport: report("SWP_INST_DUE_REPORT"),
});

module.exports = ENDPOINTS;
