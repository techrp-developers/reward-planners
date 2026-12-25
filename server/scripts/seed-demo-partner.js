// Local demo login for the service partner portal.
// Creates dummy@gmail.com / Dummy@123 (role service_partner) linked to the first
// Clean & Restoration provider. If the user already exists, resets its password.
const bcrypt = require("bcryptjs");
const db = require("../config/database");
const partners = require("../app/Essential/Partners/services/partnerService");

const EMAIL = process.env.DEMO_PARTNER_EMAIL || "dummy@gmail.com";
const PASSWORD = process.env.DEMO_PARTNER_PASSWORD || "Dummy@123";

(async () => {
  try {
    const [[provider]] = await db.query(
      "SELECT id, name FROM essential_clean_restoration_providers ORDER BY id LIMIT 1");
    if (!provider) throw new Error("No Clean & Restoration provider found. Add one first.");

    const [[user]] = await db.execute("SELECT user_id FROM eusers WHERE email=?", [EMAIL]);
    if (user) {
      await db.execute("UPDATE eusers SET password=?, role='service_partner', is_verified=1 WHERE user_id=?",
        [await bcrypt.hash(PASSWORD, 10), user.user_id]);
      const [[linked]] = await db.execute("SELECT id FROM service_partners WHERE user_id=?", [user.user_id]);
      if (!linked) {
        const [p] = await db.execute(
          "INSERT INTO service_partners (user_id, partner_code, email, business_name) VALUES (?,?,?,?)",
          [user.user_id, "TMP-" + Date.now(), EMAIL, provider.name || "Demo Partner"]);
        await db.execute("UPDATE service_partners SET partner_code=? WHERE id=?", ["SP" + String(p.insertId).padStart(5, "0"), p.insertId]);
        await db.execute(
          "INSERT IGNORE INTO service_partner_verticals (partner_id, vertical_code, provider_ref_id, commission_percent, status) VALUES (?,?,?,?, 'ACTIVE')",
          [p.insertId, "CLEAN_RESTORATION", provider.id, 15]);
      }
      console.log("Existing user updated.");
    } else {
      await partners.adminCreate({
        email: EMAIL,
        password: PASSWORD,
        businessName: provider.name || "Demo Partner",
        contactName: "Demo Partner",
        verticals: [{ code: "CLEAN_RESTORATION", providerRefId: String(provider.id), commissionPercent: 15 }],
      }, null);
      console.log("Demo partner created.");
    }
    console.log(`Login: ${EMAIL} / ${PASSWORD}  (provider #${provider.id} ${provider.name || ""})`);
    process.exit(0);
  } catch (e) {
    console.error("Seed failed:", e.message);
    process.exit(1);
  }
})();
