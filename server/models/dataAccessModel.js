const db = require("../config/database");
const { EMPLOYEE_DATA_FIELDS } = require("../utils/employeeDataFields");

class DataAccessModel {
  // A field with no saved row is switched off.
  async getSettings(companyId) {
    const [rows] = await db.execute(
      `SELECT field_key, is_enabled, updated_at
       FROM company_data_access
       WHERE company_id = ?`,
      [companyId],
    );
    const saved = new Map(rows.map((row) => [row.field_key, row]));
    return EMPLOYEE_DATA_FIELDS.map((field) => ({
      ...field,
      sensitive: Boolean(field.sensitive),
      enabled: Number(saved.get(field.key)?.is_enabled) === 1,
      updated_at: saved.get(field.key)?.updated_at || null,
    }));
  }

  // The HRMS sync must request and store only these company_users columns.
  async getEnabledFields(companyId) {
    const settings = await this.getSettings(companyId);
    return settings.filter((field) => field.enabled).map((field) => field.key);
  }

  // One statement, so either every change is saved or none is. updated_by and
  // updated_at only move for fields whose value actually changed.
  async saveSettings(companyId, changes, updatedBy = null) {
    const entries = Object.entries(changes);
    await db.execute(
      `INSERT INTO company_data_access (company_id, field_key, is_enabled, updated_by)
       VALUES ${entries.map(() => "(?, ?, ?, ?)").join(", ")}
       ON DUPLICATE KEY UPDATE
         updated_by = IF(is_enabled = VALUES(is_enabled), updated_by, VALUES(updated_by)),
         updated_at = IF(is_enabled = VALUES(is_enabled), updated_at, CURRENT_TIMESTAMP),
         is_enabled = VALUES(is_enabled)`,
      entries.flatMap(([key, enabled]) => [companyId, key, enabled ? 1 : 0, updatedBy]),
    );
  }
}

module.exports = new DataAccessModel();
