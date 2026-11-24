import { createClient } from "redis";

const redisClient = createClient({
  url: process.env.REDIS_URL || "redis://localhost:6379",
  protocol: 2,
  socket: {
    reconnectStrategy: false,
  },
});

redisClient.on("connect", () => {
  console.log("✅ Redis connected");
});

redisClient.on("error", (err) => {
  if (err.message?.includes("HELLO")) {
    console.warn("⚠️ Redis running in legacy mode (RESP2). Server will fallback gracefully if Redis commands fail.");
  } else {
    console.warn("⚠️ Redis error:", err.message);
  }
});

export const connectRedis = async () => {
  try {
    if (!redisClient.isOpen) {
      await redisClient.connect();
    }
  } catch (err) {
    console.warn("⚠️ Redis disabled or offline. Application running in fallback mode.");
  }
};

export const getRedisClient = () => redisClient;

export default redisClient;