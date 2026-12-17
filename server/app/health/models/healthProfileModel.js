const defaultDb = require("../../../config/database");

class HealthProfileModel {
  constructor(db = defaultDb) {
    this.db = db;
  }

  /**
   * Fetches the authenticated customer's core profile, employee metadata,
   * active address (either requested addressId owned by userId or default/latest),
   * and optional fitness/GMC metadata without letting missing optional tables fail.
   */
  async getCustomerMemberProfile(userId, { addressId = null } = {}) {
    const [customerRows] = await this.db.execute(
      `SELECT
         c.user_id,
         c.name,
         c.email,
         c.phone,
         c.company_user_id,
         cu_emp.name AS employee_name,
         cu_emp.email AS employee_email,
         cu_emp.contact AS employee_phone,
         cu_emp.dob AS employee_dob
       FROM customer c
       LEFT JOIN company_users cu_emp ON c.company_user_id = cu_emp.id
       WHERE c.user_id = ?
         AND c.status = 1
       LIMIT 1`,
      [userId],
    );

    const customer = customerRows[0];
    if (!customer) return null;

    let address = null;
    let requestedAddressMissing = false;

    if (addressId !== null && addressId !== undefined) {
      const [addrRows] = await this.db.execute(
        `SELECT
           ca.address_id,
           ca.address_type,
           ca.address1,
           ca.address2,
           ca.city,
           ca.zipcode,
           ca.landmark,
           ca.contact_name,
           ca.contact_phone,
           s.state_name
         FROM customer_addresses ca
         LEFT JOIN states s ON ca.state_id = s.state_id
         WHERE ca.address_id = ?
           AND ca.user_id = ?
           AND ca.status = 1
         LIMIT 1`,
        [addressId, userId],
      );
      address = addrRows[0] || null;
      if (!address) {
        requestedAddressMissing = true;
      }
    } else {
      const [addrRows] = await this.db.execute(
        `SELECT
           ca.address_id,
           ca.address_type,
           ca.address1,
           ca.address2,
           ca.city,
           ca.zipcode,
           ca.landmark,
           ca.contact_name,
           ca.contact_phone,
           s.state_name
         FROM customer_addresses ca
         LEFT JOIN states s ON ca.state_id = s.state_id
         WHERE ca.user_id = ?
           AND ca.status = 1
         ORDER BY ca.is_default DESC, ca.address_id DESC
         LIMIT 1`,
        [userId],
      );
      address = addrRows[0] || null;
    }

    let fitnessGender = null;
    try {
      const [fitnessRows] = await this.db.execute(
        `SELECT gender FROM fitness_profiles WHERE user_id = ? LIMIT 1`,
        [userId],
      );
      fitnessGender = fitnessRows[0]?.gender || null;
    } catch {
      fitnessGender = null;
    }

    let gmcFallback = null;
    try {
      const [gmcRows] = await this.db.execute(
        `SELECT dob, phone FROM gmc_employee WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
        [userId],
      );
      gmcFallback = gmcRows[0] || null;
    } catch {
      gmcFallback = null;
    }

    return {
      userId: customer.user_id,
      name: customer.name || customer.employee_name || null,
      email: customer.email || customer.employee_email || null,
      phone: customer.phone || customer.employee_phone || address?.contact_phone || gmcFallback?.phone || null,
      dob: customer.employee_dob || gmcFallback?.dob || null,
      gender: fitnessGender,
      address,
      requestedAddressMissing,
    };
  }
}

module.exports = new HealthProfileModel();
module.exports.HealthProfileModel = HealthProfileModel;
