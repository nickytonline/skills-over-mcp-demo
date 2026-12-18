import { Effect } from "effect";
import { getConfig } from "./config.ts";
import { createDocsSiteApp } from "./docs-site.ts";
import { runMcpEffect } from "./lib/utils.ts";
import { logger } from "./logger.ts";

const config = getConfig();

createDocsSiteApp().listen(config.PORT, () => {
  void runMcpEffect(
    logger
      .info(`Northstar docs site running on port ${config.PORT}`)
      .pipe(Effect.asVoid),
  );
});
