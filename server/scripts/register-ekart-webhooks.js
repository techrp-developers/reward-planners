// Registers (or updates) our webhooks with Ekart.
//   node scripts/register-ekart-webhooks.js https://api.example.com
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });
const ekartService = require("../services/Ekart/ekart_service");

const TOPICS = ["track_updated", "shipment_created", "shipment_recreated"];

async function register(baseUrl) {
  const secret = process.env.EKART_WEBHOOK_SECRET || "";
  if (!/^https:\/\//.test(baseUrl || "")) throw new Error("Pass the public HTTPS base URL of this API");
  if (secret.length < 6 || secret.length > 30) throw new Error("EKART_WEBHOOK_SECRET must be 6-30 characters");

  const existing = await ekartService.listWebhooks();
  for (const topic of TOPICS) {
    const url = `${baseUrl.replace(/\/$/, "")}/courier/ekart/webhook/${topic}`;
    const webhook = { url, secret, topics: [topic], active: true };
    const found = (Array.isArray(existing) ? existing : []).find((row) => row.url === url);
    if (found) await ekartService.updateWebhook(found.id, webhook);
    else await ekartService.addWebhook(webhook);
    console.log(`${found ? "Updated" : "Registered"} ${topic}: ${url}`);
  }
}

register(process.argv[2]).catch((error) => {
  console.error("Webhook registration failed:", error.message);
  process.exitCode = 1;
});
