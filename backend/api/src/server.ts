import { createApp } from "./app";
import { env } from "./config/env";
import { initBullMqIfEnabled } from "./services/agentClient";

const app = createApp();
const bullMqActive = initBullMqIfEnabled();

app.listen(env.port, () => {
  console.log(
    `[opssentinel-backend] listening on http://localhost:${env.port} (agent=${env.agentServiceUrl}, bullmq=${bullMqActive})`
  );
});
