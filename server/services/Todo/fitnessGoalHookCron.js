const cron = require("node-cron");
const db = require("../../config/database");
const { notifyUserAndWait } = require("../../app/common/utils/notification");
const { runExclusive } = require("../jobLock");

const DEFAULT_DELIVERY_GAP_MS = 1000;
const SCHEDULE_TIMEZONE = process.env.SCHEDULE_TIMEZONE || "Asia/Kolkata";
// Deactivated or deleted employees get no engagement nudges.
const ACTIVE_CUSTOMER = "c.status = 1 AND c.deleted_at IS NULL";
// step_date is the device's local calendar date, so both queries use the
// SCHEDULE_TIMEZONE date key rather than the database server's CURDATE(), and
// "already sent today" is the same idempotency key the push uses.

function getDateKey(date = new Date()) {
  // en-CA produces YYYY-MM-DD. The explicit timezone keeps the idempotency
  // key on the same calendar day as the cron, regardless of server timezone.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: SCHEDULE_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function getDeliveryGapMs() {
  const configured = Number.parseInt(process.env.FITNESS_PUSH_GAP_MS, 10);
  return Number.isFinite(configured) && configured >= 100
    ? configured
    : DEFAULT_DELIVERY_GAP_MS;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function sendIndividually(users, buildPayload, label) {
  const gapMs = getDeliveryGapMs();

  for (let index = 0; index < users.length; index += 1) {
    const user = users[index];
    try {
      await notifyUserAndWait(buildPayload(user));
    } catch (error) {
      // One bad token/user must not stop reminders for everyone after them.
      console.error(`[Cron] ${label} failed for User ${user.user_id}:`, error.message);
    }

    if (index < users.length - 1) await wait(gapMs);
  }
}

// Mid-day goal hook: daily at 2:00 PM
cron.schedule("0 14 * * *", async () => {
  console.log("🚶‍♂️ [Cron] Checking daily mid-day step count hooks (2:00 PM)...");
  await runExclusive("fitness-midday-hook", checkMidDayGoalHook);
}, { timezone: SCHEDULE_TIMEZONE, noOverlap: true, name: "fitness-midday-hook" });

// Almost completed push: daily at 6:00 PM
cron.schedule("0 18 * * *", async () => {
  console.log("🏁 [Cron] Checking daily step count almost completed hooks (6:00 PM)...");
  await runExclusive("fitness-almost-completed", checkAlmostCompletedPush);
}, { timezone: SCHEDULE_TIMEZONE, noOverlap: true, name: "fitness-almost-completed" });

// 1. Mid-day Hook: steps < 30% of goal at 2:00 PM
async function checkMidDayGoalHook() {
  try {
    const dateKey = getDateKey();
    const [stats] = await db.query(
      `
      SELECT g.user_id, g.daily_steps, s.steps
      FROM fitness_goals g
      INNER JOIN customer c ON g.user_id = c.user_id AND ${ACTIVE_CUSTOMER}
      INNER JOIN fitness_steps s ON g.user_id = s.user_id AND s.step_date = ?
      WHERE NOT EXISTS (
              SELECT 1 FROM notifications n
              WHERE n.idempotency_key = CONCAT('fitness:midday:', g.user_id, ':', ?)
            )
        AND s.steps > 0
        AND s.steps < (g.daily_steps * 0.3)
      `,
      [dateKey, dateKey],
    );

    await sendIndividually(stats, (user) => ({
        userId: user.user_id,
        module: "fitness",
        type: "fitness_midday_hook",
        title: "Let's get moving! 🚶‍♂️",
        message: `You've walked ${Number(user.steps).toLocaleString("en-IN")} steps today. Take a quick stroll to hit your daily goal!`,
        icon: "footprints",
        reference_type: "fitness_goal",
        reference_id: "midday_hook",
        idempotency_key: `fitness:midday:${user.user_id}:${dateKey}`,
        action_url: "/fitness",
      }), "fitness mid-day hook");
  } catch (err) {
    console.error("[Cron] Mid-day goal hook failed:", err.message);
  }
}

// 2. Almost Completed: steps >= 80% and < 100% of goal at 6:00 PM
async function checkAlmostCompletedPush() {
  try {
    const dateKey = getDateKey();
    const [stats] = await db.query(
      `
      SELECT g.user_id, g.daily_steps, COALESCE(s.steps, 0) AS steps
      FROM fitness_goals g
      INNER JOIN customer c ON g.user_id = c.user_id AND ${ACTIVE_CUSTOMER}
      LEFT JOIN fitness_steps s ON g.user_id = s.user_id AND s.step_date = ?
      WHERE NOT EXISTS (
              SELECT 1 FROM notifications n
              WHERE n.idempotency_key = CONCAT('fitness:almost-completed:', g.user_id, ':', ?)
            )
        AND g.daily_steps > 0
        AND COALESCE(s.steps, 0) >= (g.daily_steps * 0.8)
        AND COALESCE(s.steps, 0) < g.daily_steps
      `,
      [dateKey, dateKey],
    );

    await sendIndividually(stats, (user) => {
      const remaining = user.daily_steps - user.steps;
      return {
        userId: user.user_id,
        module: "fitness",
        type: "fitness_almost_completed",
        title: "Almost there! 🏁",
        message: `Only ${Number(remaining).toLocaleString("en-IN")} steps left to achieve your daily target. You can do it!`,
        icon: "award",
        reference_type: "fitness_goal",
        reference_id: "almost_completed",
        idempotency_key: `fitness:almost-completed:${user.user_id}:${dateKey}`,
        action_url: "/fitness",
      };
    }, "fitness almost completed push");
  } catch (err) {
    console.error("[Cron] Almost completed push failed:", err.message);
  }
}

module.exports = { checkMidDayGoalHook, checkAlmostCompletedPush, getDateKey };
