const DataAccessModel = require("../models/dataAccessModel");
const { EMPLOYEE_DATA_FIELDS } = require("../utils/employeeDataFields");

const FIELD_KEYS = new Set(EMPLOYEE_DATA_FIELDS.map((field) => field.key));

function getCompanyId(req) {
  return Number(req.user?.role === "hr" ? req.user.company_id : req.query?.company_id);
}

function validateChanges(changes) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    return "fields must be an object of field names and true/false values";
  }
  const entries = Object.entries(changes);
  if (!entries.length) return "No changes to save";
  for (const [key, value] of entries) {
    if (!FIELD_KEYS.has(key)) return `Unknown field: ${key}`;
    if (typeof value !== "boolean") return `${key} must be true or false`;
  }
  return null;
}

class DataAccessController {
  async get(req, res) {
    try {
      const companyId = getCompanyId(req);
      if (!companyId) {
        return res.status(400).json({ success: false, message: "A company is required" });
      }
      return res.json({ success: true, data: await DataAccessModel.getSettings(companyId) });
    } catch (error) {
      console.error("Get data access error:", error);
      return res.status(500).json({ success: false, message: "Unable to fetch access settings" });
    }
  }

  async update(req, res) {
    try {
      const companyId = Number(req.user?.company_id);
      if (!companyId) {
        return res.status(400).json({ success: false, message: "A company is required" });
      }
      const changes = req.body?.fields;
      const invalid = validateChanges(changes);
      if (invalid) return res.status(400).json({ success: false, message: invalid });

      await DataAccessModel.saveSettings(companyId, changes, req.user?.user_id || null);
      return res.json({
        success: true,
        message: "Access settings saved",
        data: await DataAccessModel.getSettings(companyId),
      });
    } catch (error) {
      console.error("Update data access error:", error);
      return res.status(500).json({ success: false, message: "Unable to save access settings" });
    }
  }
}

module.exports = new DataAccessController();
