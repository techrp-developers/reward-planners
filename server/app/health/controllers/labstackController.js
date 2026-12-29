const catalogCache = require("../../../services/catalogCache");
const defaultLabstackService = require("../services/labstackService");
const { LabstackServiceError } = require("../services/labstackService");
const { LabstackConfigError } = require("../services/labstackConfig");

function sendLabstackError(res, error, fallbackMessage = "Failed to process health request") {
  if (error instanceof LabstackServiceError || error instanceof LabstackConfigError) {
    const payload = {
      success: false,
      ok: false,
      code: error.code,
      message: error.message,
    };

    if (error.details?.missingUniqueIds) {
      payload.missingUniqueIds = error.details.missingUniqueIds;
    }
    if (error.details?.missingFields) {
      payload.missingFields = error.details.missingFields;
    }
    if (error.details?.retryAfter) {
      res.setHeader("Retry-After", String(error.details.retryAfter));
    }

    return res.status(error.statusCode || 500).json(payload);
  }

  console.error("[LabStack] Unexpected controller error:", error?.message || error);
  return res.status(500).json({
    success: false,
    ok: false,
    code: "INTERNAL_ERROR",
    message: fallbackMessage,
  });
}

function createLabstackController(labstackService = defaultLabstackService) {
  return {
    getWidgetConfig(req, res) {
      try {
        const config = labstackService.getPublicWidgetConfig();
        return res.status(200).json({
          success: true,
          ok: true,
          ...config,
          data: config,
        });
      } catch (error) {
        return sendLabstackError(res, error, "Failed to load LabStack widget configuration");
      }
    },

    async createWidgetToken(req, res) {
      try {
        const userId = req.user?.user_id;
        if (!userId) {
          return res.status(401).json({
            success: false,
            ok: false,
            code: "UNAUTHORIZED",
            message: "Unauthorized user",
          });
        }

        const result = await labstackService.generateWidgetToken({
          userId,
          input: req.body || {},
        });

        return res.status(200).json({
          success: true,
          ...result,
          data: result,
        });
      } catch (error) {
        return sendLabstackError(res, error, "Unable to generate LabStack widget token");
      }
    },

    async getLabs(req, res) {
      try {
        const data = await catalogCache.lookup("labs", "labstackService.getLabs", labstackService.getLabs.bind(labstackService));
        return res.status(200).json({
          success: true,
          ok: true,
          data,
        });
      } catch (error) {
        return sendLabstackError(res, error, "Unable to fetch LabStack labs");
      }
    },

    async getSlots(req, res) {
      try {
        const data = await labstackService.getSlots(req.query);
        return res.status(200).json({
          success: true,
          ok: true,
          data,
        });
      } catch (error) {
        return sendLabstackError(res, error, "Unable to fetch LabStack slots");
      }
    },

    async getSampleReport(req, res) {
      try {
        const result = await labstackService.getSampleReport(req.query);
        res.setHeader("Content-Type", result.contentType);
        res.setHeader("Content-Disposition", result.contentDisposition);
        return res.status(200).send(result.buffer);
      } catch (error) {
        return sendLabstackError(res, error, "Unable to fetch sample report");
      }
    },

    async updatePatientDetails(req, res) {
      try {
        const userId = req.user?.user_id;
        if (!userId) {
          return res.status(401).json({
            success: false,
            ok: false,
            code: "UNAUTHORIZED",
            message: "Unauthorized user",
          });
        }

        const data = await labstackService.updatePatientDetails({
          userId,
          input: req.body || {},
        });

        return res.status(200).json({
          success: true,
          ok: true,
          data,
        });
      } catch (error) {
        return sendLabstackError(res, error, "Unable to update LabStack patient details");
      }
    },

    async submitFeedback(req, res) {
      try {
        const data = await labstackService.submitFeedback(req.body || {});
        return res.status(200).json({
          success: true,
          ok: true,
          data,
        });
      } catch (error) {
        return sendLabstackError(res, error, "Unable to submit LabStack feedback");
      }
    },
  };
}

module.exports = createLabstackController();
module.exports.createLabstackController = createLabstackController;
