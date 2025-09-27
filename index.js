// index.js
const express = require("express");
const { PrismaClient } = require("@prisma/client");
const shortid = require("shortid");
const Redis = require("ioredis");
const UAParser = require("ua-parser-js");
const geoip = require("geoip-lite");

const app = express();
const prisma = new PrismaClient();

// Environment variables
const PORT = process.env.PORT || 3000;
const INSTANCE = process.env.INSTANCE_NAME || `server-${PORT}`;

const redis = new Redis({
  host: process.env.REDIS_HOST || "127.0.0.1",
  port: process.env.REDIS_PORT ? Number(process.env.REDIS_PORT) : 6379,
});

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

console.log(`[${INSTANCE}] Server starting...`);

// ----------------- Rate Limiter -----------------
function rateLimiter({ maxRequests, windowSeconds }) {
  return async (req, res, next) => {
    try {
      const ip = req.headers["x-forwarded-for"] || req.ip;
      const key = `rate:${ip}:${req.path}`;

      const current = await redis.incr(key);
      if (current === 1) await redis.expire(key, windowSeconds);

      if (current > maxRequests) {
        const ttl = await redis.ttl(key);
        return res
          .status(429)
          .json({ error: `Rate limit exceeded. Try again in ${ttl} seconds.` });
      }

      next();
    } catch (err) {
      console.error(`[${INSTANCE}] Rate limiter error:`, err);
      next();
    }
  };
}

// ----------------- Routes -----------------
app.get("/", (req, res) => {
  res.send(`[${INSTANCE}] Short URL service is up`);
});

app.post(
  "/shorten",
  rateLimiter({ maxRequests: 10, windowSeconds: 60 }),
  async (req, res) => {
    try {
      const { originalUrl } = req.body;
      if (!originalUrl) return res.status(400).json({ error: "originalUrl required" });

      const shortCode = shortid.generate();
      const url = await prisma.url.create({ data: { originalUrl, shortCode } });

      await redis.set(`url:${shortCode}`, originalUrl, "EX", 3600);

      res.status(201).json({
        originalUrl: url.originalUrl,
        shortUrl: `http://localhost:${PORT}/r/${url.shortCode}`,
        shortCode: url.shortCode,
        instance: INSTANCE,
      });
    } catch (err) {
      console.error(`[${INSTANCE}] Error in /shorten:`, err);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

app.get("/r/:code", async (req, res) => {
  const shortCode = req.params.code;

  try {
    let originalUrl = await redis.get(`url:${shortCode}`);
    if (!originalUrl) {
      const url = await prisma.url.findUnique({ where: { shortCode } });
      if (!url) return res.status(404).send("URL not found");
      originalUrl = url.originalUrl;
      await redis.set(`url:${shortCode}`, originalUrl, "EX", 3600);
    }

    // Push click + analytics events to queue
    const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.ip || req.socket?.remoteAddress || "unknown";
    const geo = geoip.lookup(ip) || {};
    const ua = new UAParser(req.headers["user-agent"]);
    const device = ua.getDevice().type || "desktop";

    await redis.rpush(
      "analytics_queue",
      JSON.stringify({
        type: "click",
        shortCode,
        timestamp: Date.now()
      })
    );

    await redis.rpush(
      "analytics_queue",
      JSON.stringify({
        type: "analytics",
        shortCode,
        timestamp: Date.now(),
        ip,
        country: geo.country || "unknown",
        device,
        browser: ua.getBrowser().name || "unknown",
        os: ua.getOS().name || "unknown",
      })
    );

    return res.redirect(originalUrl);
  } catch (err) {
    console.error(`[${INSTANCE}] Error in /r/:code:`, err);
    return res.status(500).send("Internal server error");
  }
});

app.listen(PORT, () => console.log(`[${INSTANCE}] Listening on port ${PORT}`));
