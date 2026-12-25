import dotenv from "dotenv";
dotenv.config();

export const env = {
  nodeEnv: process.env.NODE_ENV || "development",
  port: Number(process.env.BACKEND_PORT || process.env.PORT || 4000),
  jwtSecret: process.env.JWT_SECRET || "dev-only-opssentinel-jwt-secret-change-in-production",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "8h",
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:3000",
  agentServiceUrl: process.env.AGENT_SERVICE_URL || "http://127.0.0.1:8000",
  internalServiceSecret: process.env.INTERNAL_SERVICE_SECRET || "",
  redisUrl: process.env.REDIS_URL || "redis://localhost:6379",
  enableBullmq: (process.env.ENABLE_BULLMQ || "false").toLowerCase() === "true",
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000),
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 120),
  databaseUrl: process.env.DATABASE_URL || "",
};
