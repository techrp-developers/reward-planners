const multer = require("multer");
const { isVoiceMime, maxVoiceBytes } = require("./voiceFormat");

const allowed = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain",
  "text/csv",
]);

module.exports = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: maxVoiceBytes },
  fileFilter: (_req, file, callback) => {
    if (!allowed.has(file.mimetype) && !isVoiceMime(file.mimetype)) return callback(new Error("Unsupported document type"));
    callback(null, true);
  },
});
