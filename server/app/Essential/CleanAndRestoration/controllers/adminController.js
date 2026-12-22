const enquiries = require("../services/enquiryService");
const wrap = require("./wrap");

exports.list = wrap(async (req, res) => {
  const data = await enquiries.listAdmin(req.query);
  res.json({ success: true, data });
});

exports.detail = wrap(async (req, res) => {
  const data = await enquiries.detail(req.params.enquiryId, null);
  res.json({ success: true, data });
});

exports.status = wrap(async (req, res) => {
  await enquiries.status(req.params.enquiryId, req.user.user_id, req.body);
  res.json({ success: true, message: "Status updated" });
});

exports.activity = wrap(async (req, res) => {
  await enquiries.activity(req.params.enquiryId, req.user.user_id, req.body);
  res.status(201).json({ success: true, message: "Activity recorded" });
});
