// app.js
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
const express = require("express");
const http = require("http");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const { redactUrl } = require("./utils/redactUrl");
const swaggerUi = require("swagger-ui-express");
const swaggerSpec = require("./config/swagger");

// Initialize Quiz Game DB Tables
// const setupQuizDB = require("./config/setupQuizDB");
// const setupTodoReminderDB = require("./config/setupTodoReminderDB");
// setupQuizDB();
// setupTodoReminderDB();

require("dotenv").config();
const busProductionSafety = require("./app/busboooking/config/productionSafety");
busProductionSafety.assertProductionConfiguration();
busProductionSafety.warnIfBusConfigurationIncomplete();
require("./config/scheduledJobs").startScheduledJobs();
const stopSchedulerDiagnostics = require("./services/schedulerDiagnostics").startSchedulerDiagnostics();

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
const wellnessRoute = require("./app/wellness/routes/indexRoute");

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
      "X-Schedule-Id",
      "X-Session-Token",
      "Idempotency-Key",
      "X-CSRF-Token",
    ],
  }),
);

// Log URLs with secrets removed (the mutual fund payment callback carries its token in the path).
morgan.token("url", (req) => redactUrl(req.originalUrl || req.url));
const sharePaths = ["/v1/shares", "/api/crm/v1/shares"];
const isMemberShare = req => sharePaths.some(path => req.path.startsWith(path + "/"));
app.use(morgan("dev", { skip: isMemberShare }));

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

// courier webhook (raw body, signature checked in the handler)
app.post(
  "/courier/ekart/webhook/:topic",
  express.raw({ type: "*/*", limit: "100kb" }),
  require("./utils/ekartWebhook").handleEkartWebhook,
);

app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));

// Temporary diagnostic logger — confirms requests are actually reaching the server
// without logging request bodies or credentials. Gated to non-production;
// remove once whatever's being debugged is found.
if (process.env.NODE_ENV !== "production") {
  app.use((req, res, next) => {
    if (!isMemberShare(req)) console.log(`\n[REQUEST] ${new Date().toISOString()} ${req.method} ${redactUrl(req.originalUrl)}`);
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

// /public/* assets live only in R2 behind the CDN. The mobile app's local mode
// points image URLs at this server, so in development send them on to the CDN.
if (process.env.NODE_ENV !== "production") {
  const { getPublicUrl } = require("./utils/publicUrl");
  app.get("/public/*", (req, res) => res.redirect(302, getPublicUrl(req.originalUrl)));
}

// Base route
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Reward Planners Backend is running!",
    timestamp: new Date().toISOString(),
  });
});

// Both CRM modules share /api/crm; retain their legacy root aliases.
require("./routes/mountCrmRoutes")(app, dashboardRoute, fleaMarketRoute);
// Employee SSO at /api/crm/v1/auth/sso (+ /v1/auth/sso), and the employee auth
// router (verify-otp, ...) also at /api/crm/v1/auth for the web employee app.
require("./routes/mountSsoRoutes")(app, {
  ssoRoutes: require("./app/common/routes/ssoRoute"),
  employeeAuthRoutes: require("./app/common/routes/authRoute"),
});
// The RM/admin Push Notification Manager is a dashboard feature: the CRM client
// calls it through the /api/crm proxy. (It is also reachable at /v1/rm/... via
// commonRoute; both paths use the dashboard session auth.)
app.use("/api/crm/v1/rm/notifications", require("./app/common/routes/rmNotificationRoute"));
// Admin-only RM -> company assignments that scope RM notification audiences.
app.use("/api/crm/v1/rm/assignments", require("./app/common/routes/rmAssignmentRoute"));

// App Routes 
app.use(["/v1/employee-offers", "/api/crm/v1/employee-offers"], require("./routes/mobileAds").employee);
// Mutual fund investing (NSE Invest). Mounted before the other /v1 routers.
app.use("/v1/mf", require("./app/mutual-fund/v1/routes/indexRoute"));
app.use(sharePaths, require("./app/common/routes/shareRoute")({
  db: require("./config/database"),
  auth: require("./app/common/middlewares/auth"),
}));
app.use("/v1", ecommerceRoute);
require('./routes/mountServiceRoutes')(app, serviceRoute);
app.use("/v1", stepCounterRoute);
app.use("/v1", commonRoute);
app.use("/v1", bbpsRoute);
app.use("/v1", gamesRoute);
app.use("/v1/chat", chatRoute);
app.use("/v1", require("./app/Insurrence/routes/indexRoute"));
app.use("/v1", healthRoute);
app.use("/v1", wellnessRoute);
app.use("/api/busbooking", busBookingRoute);

// External App Routes
app.use("/mps", mpsRoute);

// 404 Handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.originalUrl}`,
  });
});

// Global Error Handler (database outages answer 503 DATABASE_UNAVAILABLE)
app.use(require("./middleware/errorHandler"));

// Start Server
const PORT = process.env.PORT || 5000;
const server = http.createServer(app);
require("./app/chat/socket/chatSocket")(server, app, isAllowedOrigin);

server.listen(PORT, () => {
  console.log("\n=================================");
  console.log("Reward Planners Backend Started!");
  console.log(`🔗 Server URL: http://localhost:${PORT}`);
  console.log(`Swagger docs at http://localhost:${PORT}/api-docs`);
  console.log(`Flea Market API ready at http://localhost:${PORT}/api/crm`);
  console.log("CORS allowed origins (parsed):", allowedOrigins);
  console.log("=================================\n");

  // ✅ Start worker inside same process (only when enabled)
  if (process.env.START_WA_WORKER === "true") {
    require("./services/whatsapp/waWorker");
    console.log("✅ WhatsApp worker started (START_WA_WORKER=true)");
  }
});

// Nodemon restarts with SIGUSR2 (nodemon.json). On Linux/macOS that runs the
// graceful shutdown below. On Windows nodemon force-stops the child instead:
// its SIGTERM/SIGINT path relies on windows-kill.exe, which can hang and leave
// the previous process serving stale code indefinitely.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  stopSchedulerDiagnostics();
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
if (process.platform !== "win32") process.once("SIGUSR2", () => shutdown("SIGUSR2"));
