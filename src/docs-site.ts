import { fileURLToPath } from "node:url";
import express from "express";
import { Schema } from "effect";
import { configuredIdentityVerifier, type Identity } from "./identity.ts";
import { runMcpEffect } from "./lib/utils.ts";
import { logger } from "./logger.ts";

const docsRoot = fileURLToPath(new URL("../docs-site/", import.meta.url));

/**
 * The fictional internal docs site the skills link to. It serves static files
 * only, and only to requests carrying a verified Pomerium assertion. Which
 * groups may open /devops/ is decided by the gateway route policy, not here.
 */
export function createDocsSiteApp(
  verifyIdentity: (
    assertion: string,
  ) => Promise<Identity> = configuredIdentityVerifier(),
) {
  const app = express();
  app.disable("x-powered-by");

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use(async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const assertion = req.headers["x-pomerium-jwt-assertion"];

    try {
      if (!Schema.is(Schema.String)(assertion) || !assertion) {
        throw new Error("Missing signed assertion");
      }

      await verifyIdentity(assertion);
      next();
    } catch {
      await runMcpEffect(logger.warn("Rejected unauthenticated docs request"));
      res.status(401).send("Verified Pomerium identity required");
    }
  });

  app.use(
    express.static(docsRoot, { dotfiles: "ignore", index: "index.html" }),
  );

  return app;
}
