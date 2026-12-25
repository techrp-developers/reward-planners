/**
 * HTTP layer: reads the request, calls a service, formats the response.
 * Responses use the project's usual { success, message, data } shape.
 */
const { MfError } = require("../utils/errors");
const { toCsv } = require("../utils/csv");
const { mastersResponse } = require("../masters");
const { HOLDING_COLUMNS } = require("../services/statementService");

/** Wraps a service call that returns plain data. */
const handle = (fn, { status = 200, message = "OK" } = {}) => async (req, res, next) => {
  try {
    res.status(status).json({ success: true, message, data: await fn(req) });
  } catch (error) {
    next(error);
  }
};

/**
 * Wraps an idempotent create (order, plan, mandate, payment).
 *   201 accepted by NSE
 *   200 repeat of an earlier request; nothing was sent again
 *   202 NSE's answer is unknown; the app must refresh, not resubmit
 */
const handleCreate = (fn) => async (req, res, next) => {
  try {
    const result = await fn(req, req.get("Idempotency-Key"));
    if (result.pending) {
      return res.status(202).json({
        success: true, pending: true,
        message: "NSE has not confirmed this request yet. Check its status before trying again.",
        data: result.data,
      });
    }
    const failedBefore = result.replayed && result.data.status === "FAILED";
    return res.status(result.replayed ? 200 : 201).json({
      success: !failedBefore,
      message: failedBefore ? result.data.remark || "This request failed earlier" : result.replayed ? "Already submitted" : "Submitted",
      data: result.data,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * A statement is JSON by default and a CSV file with ?format=csv. Statements hold personal
 * data, so they are never cached, and the file name carries no personal detail.
 */
const handleStatement = (fn, name) => async (req, res, next) => {
  try {
    const result = await fn(req);
    if (String(req.query.format || "").toLowerCase() !== "csv") {
      return res.json({ success: true, message: "OK", data: result });
    }
    res.set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mf-${name}.csv"`,
      "Cache-Control": "no-store",
    });
    return res.send(toCsv(result.rows, result.columns));
  } catch (error) {
    return next(error);
  }
};

/** Final handler for this router. Unexpected errors go to the app's handler. */
function errorHandler(error, req, res, next) {
  if (!(error instanceof MfError)) return next(error);
  return res.status(error.status).json({
    success: false,
    code: error.code,
    message: error.message,
    ...(error.details ? { details: error.details } : {}),
  });
}

function createController(services) {
  const { onboarding, schemes, mandates, orders, payments, plans, reports, links, nav, portfolio, fundData, explore, watchlist, activity, tools, statements, admin, terms, market, recommended, due } = services;
  const uid = (req) => req.user.user_id;
  const id = (req) => req.params.id;

  return {
    journey: handle(async (req) => ({ ...(await onboarding.journey(uid(req))), terms: await terms.status(uid(req)) })),
    terms: handle((req) => terms.status(uid(req))),
    marketStatus: handle((req) => market.status(req.query)),
    acceptTerms: handle((req) => terms.accept(uid(req), req.body, req.ip), { message: "Terms accepted" }),
    // Router middleware: new money-in actions need the current terms accepted. Selling never does.
    requireTerms: async (req, res, next) => {
      try {
        await terms.assertAccepted(uid(req));
        next();
      } catch (error) {
        next(error);
      }
    },
    kycStatus: handle((req) => onboarding.kycStatus(req.body)),
    kycRegister: handle((req) => onboarding.kycRegister(req.body)),
    registerUcc: handle((req) => onboarding.registerUcc(uid(req), req.body), { status: 201, message: "Account registered" }),
    modifyUcc: handle((req) => onboarding.modifyUcc(uid(req), req.body), { message: "Changes sent. Please authorise them again." }),
    reconcileUcc: handle((req) => onboarding.reconcileUcc(uid(req))),
    submitFatca: handle((req) => onboarding.submitFatca(uid(req), req.body), { message: "FATCA submitted" }),
    submitElog: handle((req) => onboarding.submitElog(uid(req), req.body, req.ip), { message: "Consent recorded" }),
    uploadAof: handle((req) => onboarding.uploadAof(uid(req), req.body), { message: "Form uploaded" }),
    uploadFatcaImage: handle((req) => onboarding.uploadFatcaImage(uid(req), req.body), { message: "FATCA image uploaded" }),
    uploadPoa: handle((req) => onboarding.uploadPoa(uid(req), req.body)),
    refreshStatus: handle((req) => onboarding.refreshStatus(uid(req))),

    listBanks: handle((req) => onboarding.listBanks(uid(req))),
    addBank: handle((req) => onboarding.addBank(uid(req), req.body), { status: 201, message: "Bank account added" }),
    removeBank: handle((req) => onboarding.removeBank(uid(req), id(req))),
    uploadCheque: handle((req) => onboarding.uploadCancelledCheque(uid(req), id(req), req.body)),
    bankElog: handle((req) => onboarding.bankElog(uid(req), id(req), req.body)),

    link: handle((req) => links.link(uid(req), req.body)),

    searchSchemes: handle((req) => schemes.search(req.query)),
    syncSchemes: handle(() => schemes.sync(), { message: "Scheme master synced" }),
    syncNav: handle(() => nav.sync(), { message: "NAV synced" }),
    syncFunds: handle(() => fundData.syncFunds(), { message: "Fund data synced" }),
    adminInvestors: handle((req) => admin.investors(req.query)),
    masters: (req, res) => res.set("Cache-Control", "private, max-age=3600").json({ success: true, message: "OK", data: mastersResponse() }),

    funds: handle((req) => explore.list(req.query)),
    fundCategories: handle((req) => explore.categories(req.query)),
    fundCollections: handle((req) => explore.collections(req.query)),
    fundCompare: handle((req) => explore.compare(req.query)),
    fundDetail: handle((req) => explore.detail(req.params.code)),
    watchlist: handle((req) => watchlist.list(uid(req))),
    watchlistAdd: handle((req) => watchlist.add(uid(req), req.body), { status: 201, message: "Saved to watchlist" }),
    watchlistRemove: handle((req) => watchlist.remove(uid(req), req.params.code), { message: "Removed from watchlist" }),
    activity: handle((req) => activity.timeline(uid(req), req.query)),
    recommended: handle(() => recommended.get()),
    due: handle((req) => due.get(uid(req), req.query)),
    statementTransactions: handleStatement((req) => statements.transactions(uid(req), req.query), "transactions"),
    statementGains: handleStatement((req) => statements.gains(uid(req), req.query), "realised-gains"),
    statementHoldings: handleStatement(async (req) => {
      const { holdings, totals } = await portfolio.summary(uid(req));
      return { columns: HOLDING_COLUMNS, rows: holdings, totals, note: "Values use the latest stored NAV. Not tax advice." };
    }, "holdings"),
    toolSip: handle((req) => tools.sip(req.query)),
    toolLumpsum: handle((req) => tools.lumpsum(req.query)),
    toolGoal: handle((req) => tools.goal(req.query)),
    schemeNav: handle((req) => nav.history(req.params.code, req.query)),
    portfolio: handle((req) => portfolio.summary(uid(req))),
    portfolioHistory: handle((req) => portfolio.history(uid(req), req.query)),
    releasePayment: handle((req) => payments.release(id(req), req.body), { message: "Payment released" }),

    createMandate: handleCreate((req, key) => mandates.create(uid(req), key, req.body)),
    listMandates: handle((req) => mandates.list(uid(req))),
    refreshMandate: handle((req) => mandates.refresh(uid(req), id(req))),
    uploadMandateImage: handle((req) => mandates.uploadImage(uid(req), id(req), req.body)),

    purchase: handleCreate((req, key) => orders.purchase(uid(req), key, req.body)),
    redeem: handleCreate((req, key) => orders.redeem(uid(req), key, req.body)),
    switchUnits: handleCreate((req, key) => orders.switchUnits(uid(req), key, req.body)),
    listOrders: handle((req) => orders.list(uid(req), req.query)),
    getOrder: handle((req) => orders.get(uid(req), id(req))),
    refreshOrder: handle((req) => orders.refresh(uid(req), id(req))),
    cancelOrder: handle((req) => orders.cancel(uid(req), id(req), req.body), { message: "Order cancelled" }),
    updateUtr: handle((req) => orders.updateUtr(uid(req), id(req), req.body)),

    createPayment: handleCreate((req, key) => payments.create(uid(req), key, req.body)),
    getPayment: handle((req) => payments.get(uid(req), id(req))),
    paymentCallback: async (req, res, next) => {
      try {
        await payments.handleCallback(req.params.token, req.body);
        res.json({ success: true });
      } catch (error) {
        next(error);
      }
    },

    createSip: handleCreate((req, key) => plans.createSip(uid(req), key, req.body)),
    createXsip: handleCreate((req, key) => plans.createXsip(uid(req), key, req.body)),
    createStp: handleCreate((req, key) => plans.createStp(uid(req), key, req.body)),
    createSwp: handleCreate((req, key) => plans.createSwp(uid(req), key, req.body)),
    createTopup: handleCreate((req, key) => plans.createTopup(uid(req), key, id(req), req.body)),
    listPlans: handle((req) => plans.list(uid(req))),
    getPlan: handle((req) => plans.get(uid(req), id(req))),
    refreshPlan: handle((req) => plans.refresh(uid(req), id(req))),
    cancelPlan: handle((req) => plans.cancel(uid(req), id(req), req.body), { message: "Cancellation submitted" }),
    pausePlan: handle((req) => plans.pause(uid(req), id(req), req.body)),
    amcPausePlan: handle((req) => plans.amcPause(uid(req), id(req), req.body)),
    modifyPlan: handle((req) => plans.modify(uid(req), id(req), req.body)),
    mapUmrn: handle((req) => plans.mapUmrn(uid(req), id(req), req.body)),

    listReports: handle(() => reports.names()),
    runReport: handle((req) => reports.run(uid(req), req.params.name, req.query)),
  };
}

module.exports = { createController, errorHandler };
