import { createClient } from "redis";

// Reconnect with exponential backoff (0.5s, 1s, 2s ... max 30s) instead of giving up forever.
const reconnectStrategy = (retries) => Math.min(500 * 2 ** retries, 30_000);

const redisClient = createClient({
  url: process.env.REDIS_URL || "redis://localhost:6379",
  protocol: 2,
  socket: { reconnectStrategy },
  // While Redis is down, fail commands immediately instead of queueing them,
  // so API requests never hang waiting for Redis.
  disableOfflineQueue: true,
});

const ERROR_LOG_INTERVAL_MS = 60_000;
let lastErrorLoggedAt = 0;

redisClient.on("ready", () => {
  console.log("✅ Redis connected");
});

redisClient.on("error", (err) => {
  // Reconnect attempts emit an error each time; log at most once a minute.
  const now = Date.now();
  if (now - lastErrorLoggedAt < ERROR_LOG_INTERVAL_MS) return;
  lastErrorLoggedAt = now;
  console.warn("⚠️ Redis unavailable (retrying in background):", err.message);
});

// Starts connecting in the background. The app works without Redis
// (no cache, rate limits bypassed) and picks it up when it comes back.
export const connectRedis = async () => {
  if (redisClient.isOpen) return;
  redisClient.connect().catch((err) => {
    console.warn("⚠️ Redis connection stopped:", err.message);
  });
};

export const getRedisClient = () => redisClient;

export default redisClient;
