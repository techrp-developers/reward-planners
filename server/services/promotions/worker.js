const db = require('../../config/database');
const { sendMail } = require('../mailService');
const { assertMailConfigured } = require('../../config/mailTransport');
const { render } = require('./content');
let running = false;
async function tick() {
  if (running) return;
  running = true;
  let connection;
  let locked = false;
  try {
    assertMailConfigured();
    connection = await db.getConnection();
    const [[lock]] = await connection.query("SELECT GET_LOCK('rm_promotion_sender',0) AS acquired");
    locked = Number(lock.acquired) === 1;
    if (!locked) return;
    // SMTP cannot guarantee exactly-once delivery. Never automatically resend an interrupted send.
    await connection.query("UPDATE rm_promotion_recipients SET status='unknown', error='Delivery interrupted; verify mailbox before resending' WHERE status='sending'");
    const [campaigns] = await connection.execute("SELECT * FROM rm_promotions WHERE status IN ('scheduled','sending') AND scheduled_at<=? ORDER BY scheduled_at LIMIT 5", [Date.now()]);
    for (const campaign of campaigns) {
      const content = typeof campaign.content === 'string' ? JSON.parse(campaign.content) : campaign.content;
      if (content.senderRole === 'marketing_manager') {
        const gate = await require('../../utils/marketingChannels').deliveryGate(
          connection, 'email', campaign.id, campaign.owner_id, Date.now());
        if (gate?.expired || (gate && !gate.companies.includes(Number(content.companyId)))) {
          await connection.execute("UPDATE rm_promotions SET status='cancelled' WHERE id=? AND status IN ('scheduled','sending')", [campaign.id]);
          continue;
        }
        if (gate?.wait) {
          await connection.execute("UPDATE rm_promotions SET scheduled_at=? WHERE id=? AND status IN ('scheduled','sending')", [Date.now()+60000,campaign.id]);
          continue;
        }
      }
      const [claim] = await connection.execute("UPDATE rm_promotions SET status='sending' WHERE id=? AND status IN ('scheduled','sending')", [campaign.id]);
      if (!claim.affectedRows) continue;
      if (content.senderRole === 'marketing_manager') {
        const [[access]] = await connection.execute(
          "SELECT 1 FROM marketing_company_access a JOIN eusers u ON u.user_id=a.user_id JOIN companies c ON c.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND u.role='marketing_manager' AND u.is_verified=1 AND c.status=1",
          [campaign.owner_id, content.companyId],
        );
        if (!access) {
          await connection.execute("UPDATE rm_promotions SET status='cancelled' WHERE id=?", [campaign.id]);
          continue;
        }
      }
      const [rows] = await connection.execute("SELECT id,email FROM rm_promotion_recipients WHERE promotion_id=? AND status='pending' ORDER BY id LIMIT 50", [campaign.id]);
      for (const row of rows) {
        await connection.execute("UPDATE rm_promotion_recipients SET status='sending' WHERE id=?", [row.id]);
        try {
          await sendMail({ to: row.email, replyTo: campaign.reply_to, subject: content.subject, html: render(content), text: `${content.message}\n\n${(content.images || []).join('\n')}\n${content.mediaUrl || ''}` });
        } catch (error) {
          await connection.execute("UPDATE rm_promotion_recipients SET status='failed',error=? WHERE id=?", [String(error.code || 'SMTP_ERROR').slice(0, 255), row.id]);
          continue;
        }
        await connection.execute("UPDATE rm_promotion_recipients SET status='sent' WHERE id=?", [row.id]);
      }
      await connection.execute(`UPDATE rm_promotions SET status=CASE WHEN EXISTS (SELECT 1 FROM rm_promotion_recipients WHERE promotion_id=? AND status IN ('failed','unknown')) THEN 'completed_with_errors' ELSE 'sent' END WHERE id=? AND NOT EXISTS (SELECT 1 FROM rm_promotion_recipients WHERE promotion_id=? AND status='pending')`, [campaign.id, campaign.id, campaign.id]);
    }
  } catch (error) {
    if (error.message !== 'MAIL_CONFIG_MISSING') console.error('Promotion worker:', error.code || error.message);
  } finally {
    if (connection) {
      if (locked) await connection.query("SELECT RELEASE_LOCK('rm_promotion_sender')").catch(() => {});
      connection.release();
    }
    running = false;
  }
}
require('node-cron').schedule('* * * * *', tick);
module.exports = { tick };
