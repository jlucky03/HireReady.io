import redisClient from "../config/redis.js";

export const redisRateLimiter = ({
  keyPrefix,
  limit,
  windowSeconds,
  message,
}) => {
  return async (req, res, next) => {
    try {
      // ── Graceful bypass when Redis is offline or closed ──
      if (!redisClient?.isOpen) {
        console.warn(
          `⚠️ Redis offline — rate limiter bypassed for [${keyPrefix}]`
        );
        return next();
      }

      const userKey = req.user?._id || req.ip;
      const key = `rl:${keyPrefix}:${userKey}`;

      const count = await redisClient.incr(key);

      if (count === 1) {
        await redisClient.expire(key, windowSeconds);
      }

      if (count > limit) {
        const ttl = await redisClient.ttl(key);

        return res.status(429).json({
          message:
            message ||
            `Too many requests. Try again after ${ttl} seconds.`,
          retryAfter: ttl,
        });
      }

      next();
    } catch (err) {
      // Never crash the request pipeline due to rate-limiter failures
      console.error("Rate limiter error:", err.message);
      next();
    }
  };
};