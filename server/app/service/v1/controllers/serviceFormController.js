const catalogCache = require("../../../../services/catalogCache");
const ServiceFormModel = require("../models/serviceFormModel");

class ServiceFormController {
  // Get the Enquiry Form Fields
  async getEnquiryForm(req, res) {
    const { serviceId } = req.params;
    const form = await catalogCache.lookup("documents", "ServiceFormModel.findFormByServiceId", ServiceFormModel.findFormByServiceId.bind(ServiceFormModel), serviceId);

    res.json({
      success: true,
      data: form,
    });
  }
}

module.exports = new ServiceFormController();
