// Evaluate on every request so schedules work even when cron is stopped.
function maintenanceStatus(settings = {}, now = Date.now()) {
  const start = settings.maintenance_start_at ? new Date(settings.maintenance_start_at).getTime() : NaN;
  const end = settings.maintenance_end_at ? new Date(settings.maintenance_end_at).getTime() : NaN;
  const expired = Number.isFinite(end) && now >= end;
  const draining = Number(settings.drain_mode) === 1;
  // Drain-only mode must not be promoted to a full outage by a retained date.
  const scheduledMaintenance = !draining && Number.isFinite(start) && now >= start;
  return {
    ...settings,
    maintenance_mode: !expired && (Number(settings.maintenance_mode) === 1 || scheduledMaintenance) ? 1 : 0,
    drain_mode: !expired && draining ? 1 : 0,
  };
}
module.exports = maintenanceStatus;
