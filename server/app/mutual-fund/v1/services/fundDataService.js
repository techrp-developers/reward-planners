/**
 * Keeps the fund discovery data (categories, plans, full NAV history, returns) up to date.
 *
 * NSE is the source of truth for what can be bought; AMFI's public files add what NSE does
 * not publish. The two are matched by ISIN. Nothing here can block or change an order: if
 * the public sources are down, funds simply show without history until they are back.
 *
 * Daily:  npm run mf:sync-funds   (AMFI file -> mf_fund_meta, today's NAV for stored funds)
 * Once:   npm run mf:backfill     (full history + returns for the funds users will see)
 * Lazily: a fund page fetches its own history the first time it is opened.
 */
const { parseAmfiFile, parseHistory, computeReturns } = require("../utils/fundData");
const { URLS } = require("../utils/publicHttp");

const BATCH = 500;
const RETRY_AFTER_FAILURE_MS = 60 * 60 * 1000;
const sqlDateTime = (date) => date.toISOString().slice(0, 19).replace("T", " ");

function createFundDataService({ repo, http, now = () => new Date(), log = () => {}, maxConcurrent = 4, maxPerMinute = 120 }) {
  const inFlight = new Map(); // amfi code -> promise, so two requests share one download
  // Opening fund pages makes us call a free public service on the user's behalf. These caps stop a
  // loop over scheme codes from turning this server into a hammer on that service: past them the
  // page simply shows without history for now. The batch backfill has its own pacing and skips them.
  let fetching = 0;
  const startedAt = [];
  const mayFetch = () => {
    const minuteAgo = now().getTime() - 60000;
    while (startedAt.length && startedAt[0] < minuteAgo) startedAt.shift();
    return fetching < maxConcurrent && startedAt.length < maxPerMinute;
  };

  /** Matches AMFI schemes to NSE scheme codes by ISIN and stores the fund details. */
  async function syncFunds() {
    const entries = parseAmfiFile(await http.getText(URLS.amfiNav));
    const byIsin = new Map();
    for (const entry of entries) {
      for (const code of [entry.isin, entry.isin_reinvest]) if (code && !byIsin.has(code)) byIsin.set(code, entry);
    }

    const syncedAt = sqlDateTime(now());
    const nseSchemes = await repo.schemesForMapping();
    const rows = [];
    for (const scheme of nseSchemes) {
      const entry = byIsin.get(scheme.isin);
      if (!entry) continue;
      rows.push({
        scheme_code: scheme.scheme_code, amfi_code: entry.amfi_code, isin: scheme.isin,
        fund_house: entry.fund_house, category: entry.category, scheme_class: entry.scheme_class,
        base_name: entry.base_name, plan: entry.plan, option_type: entry.option_type, synced_at: syncedAt,
      });
    }
    for (let i = 0; i < rows.length; i += BATCH) await repo.upsertFundMeta(rows.slice(i, i + BATCH));

    // Today's NAV for the funds whose history we hold, so their charts and returns move on.
    const tracked = new Set(await repo.amfiCodesWithHistory());
    const latest = entries.filter((entry) => tracked.has(entry.amfi_code))
      .map((entry) => ({ amfi_code: entry.amfi_code, nav_date: entry.nav_date, nav: entry.nav }));
    for (let i = 0; i < latest.length; i += BATCH) await repo.upsertFundNavs(latest.slice(i, i + BATCH));
    for (const code of tracked) await refreshReturns(code);

    return {
      amfi_schemes: entries.length, nse_schemes: nseSchemes.length, matched: rows.length,
      unmatched: nseSchemes.length - rows.length, navs_appended: latest.length, returns_refreshed: tracked.size,
    };
  }

  async function refreshReturns(amfiCode) {
    const returns = computeReturns(await repo.fundNavSeries(amfiCode));
    if (!returns) return null;
    await repo.upsertFundReturns({ amfi_code: amfiCode, ...returns, computed_at: sqlDateTime(now()) });
    return returns;
  }

  /**
   * Downloads one fund's full NAV history (once a day at most) and works out its returns.
   * Never throws: a failure is remembered for an hour so a down service is not hammered.
   */
  function ensureHistory(schemeCode, { background = false } = {}) {
    const run = async () => {
      const meta = await repo.findOne("fundMeta", { scheme_code: schemeCode });
      if (!meta) return { ok: false, reason: "UNKNOWN_FUND" };
      const today = sqlDateTime(now()).slice(0, 10);
      if (meta.history_synced_at && String(meta.history_synced_at).slice(0, 10) === today) return { ok: true, cached: true };
      if (meta.history_failed_at && now().getTime() - Date.parse(`${String(meta.history_failed_at).replace(" ", "T")}Z`) < RETRY_AFTER_FAILURE_MS) {
        return { ok: false, reason: "RECENT_FAILURE" };
      }
      if (!/^\d{1,12}$/.test(meta.amfi_code)) return { ok: false, reason: "BAD_CODE" };

      if (!background && !mayFetch()) return { ok: false, reason: "BUSY" };
      fetching += 1;
      startedAt.push(now().getTime());
      try {
        const series = parseHistory(await http.getJson(URLS.history(meta.amfi_code)));
        if (!series.length) throw new Error("empty history");
        for (let i = 0; i < series.length; i += BATCH * 2) {
          await repo.upsertFundNavs(series.slice(i, i + BATCH * 2).map((point) => ({ amfi_code: meta.amfi_code, ...point })));
        }
        await refreshReturns(meta.amfi_code);
        await repo.update("fundMeta", { amfi_code: meta.amfi_code }, { history_synced_at: sqlDateTime(now()), history_failed_at: null });
        return { ok: true, points: series.length };
      } catch (error) {
        const status = error.response?.status;
        log(`[mf] history for AMFI ${meta.amfi_code} failed: ${status ? `HTTP ${status}` : error.code || error.message}`);
        // Being slowed down or a brief outage says nothing about this fund: do not mark it as
        // failed, so it is tried again as soon as the source recovers.
        if ([429, 502, 503, 504].includes(status)) return { ok: false, reason: "THROTTLED" };
        await repo.update("fundMeta", { amfi_code: meta.amfi_code }, { history_failed_at: sqlDateTime(now()) });
        return { ok: false, reason: "SOURCE_FAILED" };
      } finally {
        fetching -= 1;
      }
    };

    const key = String(schemeCode);
    if (!inFlight.has(key)) inFlight.set(key, run().finally(() => inFlight.delete(key)));
    return inFlight.get(key);
  }

  /**
   * Loads history for the funds people are most likely to open: purchasable Regular Growth
   * funds (the plans a distributor sells) that have no returns yet. Safe to stop and run again; it carries on where it left off.
   */
  async function backfill({
    limit = 300, concurrency = 2, plan = "REGULAR", option = "GROWTH",
    gapMs = 250, pauseMs = 10000, maxPauses = 5, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {}) {
    const queue = [];
    for (let offset = 0; queue.length < limit; offset += 200) {
      const { rows } = await repo.listFunds({ plan, option, purchasable: true }, { sort: "name", limit: 200, offset });
      if (!rows.length) break;
      for (const row of rows) if (row.latest_nav === null || row.latest_nav === undefined) queue.push(row.scheme_code);
    }
    const work = queue.slice(0, limit);
    let loaded = 0;
    let failed = 0;
    let pauses = 0;
    let stopped = false;
    // Gentle on a free public service: a few at a time with a gap, and when it pushes back,
    // everyone waits (longer each time) and the fund is retried. After maxPauses we stop and
    // leave the rest for the next run rather than hammering it.
    await Promise.all(Array.from({ length: Math.min(concurrency, work.length) }, async () => {
      while (work.length && !stopped) {
        const code = work.shift();
        const result = await ensureHistory(code, { background: true });
        if (result.ok) { loaded += 1; await sleep(gapMs); continue; }
        if (result.reason === "THROTTLED") {
          work.unshift(code);
          pauses += 1;
          if (pauses > maxPauses) { stopped = true; break; }
          await sleep(pauseMs * pauses);
          continue;
        }
        failed += 1;
        await sleep(gapMs);
      }
    }));
    return { loaded, failed, left_for_next_run: work.length, stopped_early: stopped };
  }

  return { syncFunds, ensureHistory, refreshReturns, backfill };
}

module.exports = { createFundDataService };
