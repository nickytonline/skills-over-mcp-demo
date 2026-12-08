import express from "express";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { Effect, Schema } from "effect";
import { logger } from "./logger.ts";
import { getConfig } from "./config.ts";
import { registerTools } from "./tools.ts";
import {
  authorizedCatalog,
  getSkillsInstructions,
  registerSkills,
} from "./skills.ts";
import { runMcpEffect } from "./lib/utils.ts";
import { configuredIdentityVerifier, type Identity } from "./identity.ts";
import { AsyncLocalStorage } from "node:async_hooks";

const identities = new AsyncLocalStorage<Identity>();

const getServer = () => {
  const config = getConfig();
  const identity = identities.getStore();

  if (!identity)
    throw new Error("Verified identity missing from request context");

  const catalog = authorizedCatalog(identity);
  const instructions = getSkillsInstructions(catalog);

  const server = new McpServer(
    {
      name: config.SERVER_NAME,
      version: config.SERVER_VERSION,
    },
    {
      instructions,
      cacheHints: {
        "server/discover": { cacheScope: "private", ttlMs: 0 },
        "tools/list": { cacheScope: "private", ttlMs: 0 },
        "resources/list": { cacheScope: "private", ttlMs: 0 },
      },
    },
  );

  registerTools(server, identity, catalog);
  registerSkills(server, catalog);

  return server;
};

/** Creates the Express app and MCP handler used by the production entrypoint. */
export function createApp(verifyIdentity = configuredIdentityVerifier()) {
  // createMcpHandler runs the factory fresh per request (2026-07-28 spec: no
  // initialize/initialized handshake, no Mcp-Session-Id). It also answers
  // 2025-era clients automatically via a stateless per-request fallback.
  const handler = createMcpHandler(getServer, {
    onerror: (error) => {
      void runMcpEffect(
        logger.error({ error: error.message }, "Error handling MCP request"),
      );
    },
  });

  const nodeHandler = toNodeHandler(handler, {
    onerror: (error) => {
      void runMcpEffect(
        logger.error(
          { error: error.message },
          "Error adapting MCP request for Node",
        ),
      );
    },
  });

  const app = express();
  app.disable("x-powered-by");

  app.use(async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    res.set("Vary", "X-Pomerium-Jwt-Assertion, Authorization, Cookie");

    if (req.path === "/health") return next();

    const assertion = req.headers["x-pomerium-jwt-assertion"];

    try {
      if (
        !Schema.is(Schema.String)(assertion) ||
        !assertion ||
        assertion.includes(",")
      ) {
        throw new Error("Missing or ambiguous signed assertion");
      }

      const identity = await verifyIdentity(assertion);
      identities.run(identity, next);
    } catch (error) {
      await runMcpEffect(
        logger.warn(
          {
            reason: error instanceof Error ? error.message : "Invalid identity",
          },
          "Rejected unauthenticated request",
        ),
      );
      res.status(401).json({ error: "Verified Pomerium identity required" });
    }
  });
  app.use(express.json({ limit: "64kb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/", (_req, res) => {
    const identity = identities.getStore();
    res.json({
      service: "group-skills-mcp",
      identity,
      mcp: "/mcp",
      message:
        "Connect an OAuth-capable MCP client to /mcp. This is a local-only fictional demo.",
    });
  });

  app.all("/mcp", (req, res) => {
    void runMcpEffect(
      Effect.tryPromise({
        try: () => nodeHandler(req, res, req.body),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            yield* logger.error(
              { error: error instanceof Error ? error.message : String(error) },
              "Unhandled error serving MCP request",
            );

            if (!res.headersSent) {
              res.status(500).json({
                jsonrpc: "2.0",
                error: { code: -32603, message: "Internal server error" },
                id: null,
              });
            } else {
              res.end();
            }
          }),
        ),
      ),
    );
  });

  return { app, handler };
}
