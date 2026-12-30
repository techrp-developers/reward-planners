const { createClient } = require('redis');

let client;
let connecting;
let retryAfter = 0;

function enabled() {
  return process.env.REDIS_ENABLED === 'true' && process.env.NODE_ENV !== 'test'
    && !process.env.NODE_TEST_CONTEXT;
}

// Lazy connection with a cooldown so an outage doesn't delay every API request.
async function getRedis() {
  if (!enabled()) return null;
  if (client?.isReady) return client;
  if (connecting) return connecting;
  if (Date.now() < retryAfter) return null;
  client = createClient({
    socket: {
      host: process.env.REDIS_HOST || '127.0.0.1',
      port: Number(process.env.REDIS_PORT || 6379),
      connectTimeout: 500,
      reconnectStrategy: false,
    },
    password: process.env.REDIS_PASS || undefined,
    disableOfflineQueue: true,
    commandOptions: { timeout: 300 },
  });
  client.on('error', error => {
    retryAfter = Date.now() + 5000;
    console.warn('[redis] unavailable', error.code || error.name);
  });
  connecting = client.connect().then(() => client).catch(() => null)
    .finally(() => { connecting = null; });
  return connecting;
}

module.exports = { enabled, getRedis };
