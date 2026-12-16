// app.js
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const express = require("express");
const http = require("http");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const swaggerUi = require("swagger-ui-express");
const swaggerSpec = require("./config/swagger");

// Initialize Quiz Game DB Tables
// const setupQuizDB = require("./config/setupQuizDB");
// const setupTodoReminderDB = require("./config/setupTodoReminderDB");
// setupQuizDB();
// setupTodoReminderDB();

require("dotenv").config();
require("./app/busboooking/config/productionSafety")
  .assertProductionConfiguration();
if (String(process.env.RUN_SCHEDULED_JOBS ?? "true").toLowerCase() === "true") {
  require("./services/ExpressBees/cron/shipmentCron");
  require("./services/Status/statusCleanupCron");
  require("./services/rewards/transactionRewardCron");
  require("./services/promotions/worker");
} else {
  console.warn(
    "[COURIER_BOOKING] Cron OFF: RUN_SCHEDULED_JOBS is not true, so this process will not book or track shipments",
  );
}
require("./services/Bbps/retryCron");
require("./services/Bbps/refundCron");
require("./services/Razorpay/retryCron");
require("./services/Maintenance/maintenanceCron");
require("./services/Razorpay/orderExpiryCron");
require("./services/BusBooking/reconcileCron");
require("./services/Todo/todoReminderCron");
require("./services/Todo/birthdayReminderCron");
require("./services/Ecommerce/cartRecoveryCron");
require("./services/Todo/fitnessGoalHookCron");
require("./services/Todo/accountPurgeCron");
// require("./services/Todo/checkoutAbandonmentCron");
// require("./services/Todo/serviceCartRecoveryCron");
// require("./services/Bbps/billDueReminderCron");



// dashboard Route
const dashboardRoute = require("./routes/indexRoute");

// web hook Route
const webhook = require("./utils/orchestratorWebhook");

// App Route
const ecommerceRoute = require("./app/ecommerce/v1/routes/indexRoute");
const commonRoute = require("./app/common/routes/indexRoute");
const serviceRoute = require("./app/service/v1/routes/indexRoute");
const stepCounterRoute = require("./app/step-counter/v1/routes/indexRoute");
const bbpsRoute = require("./app/bbps/v1/routes/indexRoute");
const gamesRoute = require("./app/games/v1/routes/indexRoute");
const busBookingRoute = require("./app/busboooking/routes/indexRoute");
const chatRoute = require("./app/chat/routes/indexRoute");
const healthRoute = require("./app/health/routes/indexRoute");

//External Routes
const mpsRoute = require("./mps-connect/common/routes/indexRoute");

// Flea Market Route
const fleaMarketRoute = require("./flea-market/routes/indexRoute");

const app = express();

const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS);
if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
  app.set("trust proxy", trustProxyHops);
}

// Middleware
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

// CLIENT_URL supports a comma-separated list so staging/local/LAN origins
// (e.g. a tablet hitting the LAN IP of the dev machine) can all be allowed
// without hardcoding a single origin.
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

function isAllowedOrigin(origin) {
  if (!origin) return true;

  try {
    const parsed = new URL(origin);
    // Always allow all localhost and loopback origins on any port for development
    if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
      return true;
    }

    // Always allow primary and subdomains of rewardplanners.com
    if (
      parsed.hostname === "rewardplanners.com" ||
      parsed.hostname.endsWith(".rewardplanners.com")
    ) {
      return true;
    }

    const originUrl = parsed.origin;
    const isMatched = allowedOrigins.some((allowed) => {
      try {
        return new URL(allowed).origin === originUrl;
      } catch {
        return allowed === origin;
      }
    });
    if (isMatched) return true;
  } catch {}

  if (allowedOrigins.includes(origin)) return true;

  return false;
}

app.use(
  cors({
    origin(origin, callback) {
      // Allow non-browser requests (curl/Postman/server-to-server) that send no Origin header.
      if (!origin || isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`CORS blocked for origin: ${origin}`));
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Location-Id",
      "X-Session-Token",
      "Idempotency-Key",
      "X-CSRF-Token",
    ],
  }),
);

app.use(morgan("dev"));

// Every response produced by this application is dynamic API data. Never let
// a browser, reverse proxy, or CDN reuse one user's authenticated response for
// another request. Static frontend assets are served by the web server, not by
// this Express application.
app.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("CDN-Cache-Control", "no-store");
  res.setHeader("Cloudflare-CDN-Cache-Control", "no-store");
  res.setHeader("Surrogate-Control", "no-store");
  next();
});

// webhook use
app.post(
  "/payment/webhook",
  express.raw({ type: "*/*" }),
  webhook.handleWebhook,
);

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// Temporary diagnostic logger — confirms requests are actually reaching the server
// without logging request bodies or credentials. Gated to non-production;
// remove once whatever's being debugged is found.
if (process.env.NODE_ENV !== "production") {
  app.use((req, res, next) => {
    console.log(`\n[REQUEST] ${new Date().toISOString()} ${req.method} ${req.originalUrl}`);
    next();
  });
}

// Maintenance middleware
app.use(require("./middleware/maintenance"));

app.use(
  "/api-docs",
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, {
    explorer: true,
    docExpansion: "full",
    defaultModelsExpandDepth: -1,
  }),
);

if (process.env.NODE_ENV !== "production") {
  app.use("/api/wa", require("./routes/waTestRoute"));
}
// Serve uploads folder
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

// Base route
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Reward Planners Backend is running!",
    timestamp: new Date().toISOString(),
  });
});

// Dashboard Routes
app.use("/api/crm", dashboardRoute);
app.use("/", dashboardRoute);

// App Routes 
app.use("/v1", ecommerceRoute);
app.use("/v1", serviceRoute);
app.use("/v1", stepCounterRoute);
app.use("/v1", commonRoute);
app.use("/v1", bbpsRoute);
app.use("/v1", gamesRoute);
app.use("/v1/chat", chatRoute);
app.use("/v1", require("./app/Insurrence/routes/indexRoute"));
app.use("/v1", healthRoute);
app.use("/api/busbooking", busBookingRoute);

// External App Routes
app.use("/mps", mpsRoute);

// Flea Market Routes
app.use(
  "/",
  (req, res, next) => {
    // API responses (especially deployment-time 404s) must never be cached by
    // Cloudflare, otherwise a newly deployed route can keep appearing missing.
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.setHeader("CDN-Cache-Control", "no-store");
    res.setHeader("Cloudflare-CDN-Cache-Control", "no-store");
    res.setHeader("Surrogate-Control", "no-store");
    next();
  },
  fleaMarketRoute,
);

// 404 Handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.originalUrl}`,
  });
});

// Global Error Handler
app.use((error, req, res, next) => {
  console.error("Unhandled Error:", error);

  res.status(500).json({
    success: false,
    message: "Internal server error",
    error: process.env.NODE_ENV === "development" ? error.message : undefined,
  });
});

// Start Server
const PORT = process.env.PORT || 5000;
const server = http.createServer(app);
require("./app/chat/socket/chatSocket")(server, app, isAllowedOrigin);

server.listen(PORT, () => {
  console.log("\n=================================");
  console.log("Reward Planners Backend Started!");
  console.log(`🔗 Server URL: http://localhost:${PORT}`);
  console.log(`Swagger docs at http://localhost:${PORT}/api-docs`);
  console.log(`Flea Market API ready at http://localhost:${PORT}`);
  console.log("CORS allowed origins (parsed):", allowedOrigins);
  console.log("=================================\n");

  // ✅ Start worker inside same process (only when enabled)
  if (process.env.START_WA_WORKER === "true") {
    require("./services/whatsapp/waWorker");
    console.log("✅ WhatsApp worker started (START_WA_WORKER=true)");
  }
});

// Nodemon uses SIGTERM so each child releases its resources before replacement.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Shutting down backend (${signal})...`);
  const deadline = setTimeout(() => {
    console.error("Backend shutdown timed out");
    server.closeAllConnections();
    process.exit(1);
  }, 10000);
  deadline.unref();

  try {
    const httpClosed = new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    server.closeIdleConnections();
    await Promise.all([...require("node-cron").getTasks().values()].map((task) => task.destroy()));
    const workerPath = require.resolve("./services/whatsapp/waWorker");
    const worker = require.cache[workerPath]?.exports;
    if (worker?.stop) await worker.stop();
    await httpClosed;
    await require("./config/database").end();
    clearTimeout(deadline);
    console.log("Backend shutdown complete");
    process.exit(0);
  } catch (error) {
    console.error("Backend shutdown failed:", error.code || error.name);
    process.exit(1);
  }
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
