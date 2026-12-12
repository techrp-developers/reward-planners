// Production safety switches for promotional (marketing/engagement) pushes.
// No dependencies, so the policy, the preference model, the preference API and
// the RM audience counts can all share one definition. Both are read per call;
// a change applies on restart. Unset = current behaviour.
//
// NOTIFICATION_MISSING_PREFERENCES
//   opted_in (default): an employee with no notification_preferences row is
//     treated as ON for marketing/engagement (existing opt-out model).
//   blocked: no stored row = no marketing/engagement push. The preference API
//     reports those switches as OFF, a first save that does not mention them
//     stores them as OFF (saving a language or quiet hours is not consent), and
//     RM audience counts exclude them.
//
// NOTIFICATION_DEFAULT_QUIET_HOURS="21:00-08:00"
//   Quiet hours (employee time zone, Asia/Kolkata by default) for
//   marketing/engagement when the employee stored none. Transactional events
//   and RM announcements are not affected.

function missingPreferencesMode(env = process.env) {
  return String(env.NOTIFICATION_MISSING_PREFERENCES || "opted_in").trim().toLowerCase() === "blocked"
    ? "blocked"
    : "opted_in";
}

/** 1 or 0: the marketing/engagement value of a preference never stored. */
function unsetConsentValue(env = process.env) {
  return missingPreferencesMode(env) === "blocked" ? 0 : 1;
}

/** { start: "HH:MM:SS", end: "HH:MM:SS" } or null when unset/invalid. */
function defaultQuietHours(env = process.env) {
  const match = /^\s*([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-3]):([0-5]\d)\s*$/.exec(env.NOTIFICATION_DEFAULT_QUIET_HOURS || "");
  if (!match || `${match[1]}:${match[2]}` === `${match[3]}:${match[4]}`) return null;
  return { start: `${match[1]}:${match[2]}:00`, end: `${match[3]}:${match[4]}:00` };
}

module.exports = { defaultQuietHours, missingPreferencesMode, unsetConsentValue };
