import { createApp } from "./app";
import { env } from "./config/env";
import { disconnectPrisma, initPrismaIfConfigured } from "./config/prisma";
import { initBullMqIfEnabled } from "./services/agentClient";

async function bootstrap() {
  const postgresConnected = await initPrismaIfConfigured();
  const bullMqActive = initBullMqIfEnabled();
  const app = createApp();

  const server = app.listen(env.port, () => {
    console.log(
      `[opssentinel-backend] listening on http://localhost:${env.port} (agent=${env.agentServiceUrl}, postgres=${postgresConnected}, bullmq=${bullMqActive})`
    );
  });

  const shutdown = async () => {
    server.close();
    await disconnectPrisma();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

bootstrap().catch((err) => {
  console.error("[opssentinel-backend] fatal startup error:", (err as Error).message);
  process.exit(1);
});
