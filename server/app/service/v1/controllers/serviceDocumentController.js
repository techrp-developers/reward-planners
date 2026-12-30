const catalogCache = require("../../../../services/catalogCache");
const db = require("../../../../config/database");
const ServiceDocumentModel = require("../models/serviceDocumentModel");
const { assertNoDirectDocumentWrites } = require("../models/serviceDocumentVersionModel");

class ServiceDocumentController {
  // Add a Document
  async addDocument(req, res) {
    try {
      await assertNoDirectDocumentWrites(db);
      const { service_id, document_name, is_mandatory } = req.body;

      if (!service_id || !document_name) {
        return res.status(400).json({
          success: false,
          message: "service_id and document_name are required",
        });
      }

      const id = await ServiceDocumentModel.create({
        service_id,
        document_name,
        is_mandatory,
      });

      res.status(201).json({
        success: true,
        message: "Document added to service",
        data: { id },
      });
    } catch (err) {
      if (err.code === "DOCUMENT_PUBLICATION_REQUIRED") return res.status(409).json({ success: false, code: err.code, message: err.message });
      res.status(500).json({ success: false, message: err.message });
    }
  }

  //   Get document By service Id
  async getDocumentsByService(req, res) {
    try {
      const { serviceId } = req.params;

      const docs = await catalogCache.lookup("documents", "ServiceDocumentModel.findByServiceId", ServiceDocumentModel.findByServiceId.bind(ServiceDocumentModel), serviceId);

      res.json({
        success: true,
        data: docs,
      });
    } catch (err) {
      if (err.code === "DOCUMENT_PUBLICATION_REQUIRED") return res.status(409).json({ success: false, code: err.code, message: err.message });
      res.status(500).json({ success: false, message: err.message });
    }
  }

  //   delete a Document
  async deleteDocument(req, res) {
    try {
      await assertNoDirectDocumentWrites(db);
      const { id } = req.params;

      await ServiceDocumentModel.delete(id);

      res.json({
        success: true,
        message: "Document removed",
      });
    } catch (err) {
      if (err.code === "DOCUMENT_PUBLICATION_REQUIRED") return res.status(409).json({ success: false, code: err.code, message: err.message });
      res.status(500).json({ success: false, message: err.message });
    }
  }
}

module.exports = new ServiceDocumentController();
