// worker.js
const { PrismaClient } = require("@prisma/client");
const Redis = require("ioredis");

const prisma = new PrismaClient();
const INSTANCE = process.env.WORKER_NAME || "worker-1";

const redis = new Redis({
  host: process.env.REDIS_HOST || "127.0.0.1",
  port: process.env.REDIS_PORT ? Number(process.env.REDIS_PORT) : 6379,
});

console.log(`[${INSTANCE}] Worker started, waiting for events...`);

async function processQueue() {
  while (true) {
    try {
      const [queue, raw] = await redis.blpop("analytics_queue", 0);
      if (!raw) continue;

      const data = JSON.parse(raw);

      if (data.type === "click") {
        await prisma.url.updateMany({
          where: { shortCode: data.shortCode },
          data: { clicks: { increment: 1 } },
        });
        console.log(`[${INSTANCE}] Click saved for ${data.shortCode}`);
      }

      if (data.type === "analytics") {
        await prisma.analytics.create({
          data: {
            shortCode: data.shortCode,
            timestamp: new Date(data.timestamp),
            ip: data.ip,
            country: data.country,
            device: data.device,
            browser: data.browser,
            os: data.os,
          },
        });
        console.log(`[${INSTANCE}] Analytics saved for ${data.shortCode}`);
      }
    } catch (err) {
      console.error(`[${INSTANCE}] Queue processing error:`, err);
      await new Promise(r => setTimeout(r, 1000)); // backoff
    }
  }
}

processQueue();
