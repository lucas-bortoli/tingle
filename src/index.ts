import OpenAI from "openai";
import Tingle from "./tingle.ts";
import { loadConfig } from "./config.ts";
import createLogger from "./lib/logger.ts";
import * as openaiAuth from "./lib/openai-auth.ts";
import initializeServer from "./status-server.ts";

const logger = createLogger("Index");
const config = loadConfig(process.env);

await initializeServer(config.statusServer.port, config.statusServer.hostname);

openaiAuth.setCredentialsPath(config.openaiCredentialsFile);
await openaiAuth.initializeAuthInteractive();

const openai = new OpenAI({
  apiKey: openaiAuth.getTokenAutoRefresh,
  maxRetries: 0,
});

Tingle.create(config, openai).catch((error) => {
  logger.error("Creation failed:", error);
});
