const db = require("../../../../config/database");
const fs = require("fs");
const path = require("path");
const { activeDocumentsSql, readinessSchemaReady } = require("../utils/serviceReadinessSchema");

class ServiceDocumentModel {
  // create
  async create(data) {
    const [result] = await db.execute(
      `INSERT INTO service_documents (service_id, document_name, is_mandatory)
       VALUES (?, ?, ?)`,
      [data.service_id, data.document_name, data.is_mandatory ?? 1],
    );
    return result.insertId;
  }

  //   fetch by id
  async findByServiceId(serviceId) {
    const [rows] = await db.execute(
      `SELECT id, document_name, is_mandatory
       FROM service_documents
       WHERE service_id = ?${await activeDocumentsSql(db)}
       ORDER BY sort_order, id`,
      [serviceId],
    );
    return rows;
  }

  // active documents by service id
  async findActiveByServiceId(serviceId) {
    // Retired documents (migration 20261204_01) are not shown to customers.
    const [rows] = await db.execute(
      `SELECT id, document_name, is_mandatory
     FROM service_documents
     WHERE service_id = ?${await activeDocumentsSql(db)}
     ORDER BY sort_order, id`,
      [serviceId],
    );
    return rows;
  }

  //   delete
  async delete(id) {
    // After migration 20261204_01 a document is retired, never deleted, and orders that
    // still read the live list are frozen first so their history does not change.
    if (await readinessSchemaReady(db)) {
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        const [[doc]] = await conn.execute("SELECT service_id FROM service_documents WHERE id = ? FOR UPDATE", [id]);
        if (!doc) { await conn.rollback(); return 0; }
        await require("../utils/serviceOrderRequirements").freezeLegacyRequirements(conn, doc.service_id);
        const [result] = await conn.execute("UPDATE service_documents SET is_active = 0 WHERE id = ?", [id]);
        await conn.commit();
        return result.affectedRows;
      } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
    }
    const [result] = await db.execute(
      `DELETE FROM service_documents WHERE id = ?`,
      [id],
    );
    return result.affectedRows;
  }
}

module.exports = new ServiceDocumentModel();
