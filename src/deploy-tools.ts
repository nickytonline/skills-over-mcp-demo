import { McpServer } from "@modelcontextprotocol/server";
import { Effect, Schema } from "effect";
import { createMcpApp } from "./http.ts";
import { configuredIdentityVerifier, type Identity } from "./identity.ts";
import { toMcpSchema } from "./lib/mcp-schema.ts";
import { createTextResult, runMcpEffect } from "./lib/utils.ts";
import { logger } from "./logger.ts";

const SERVICE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

const ServiceName = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
  Schema.isPattern(SERVICE_PATTERN),
);

const statusInput = toMcpSchema(Schema.Struct({ service: ServiceName }));

const deployInput = toMcpSchema(
  Schema.Struct({
    service: ServiceName,
    version: Schema.String.check(Schema.isPattern(VERSION_PATTERN)),
  }),
);

/**
 * The downstream tools the prod-deploy skill describes. This server knows
 * nothing about skills: hiding the prod-deploy skill from a caller does not
 * hide or protect these tools. Tool authorization is a separate decision,
 * enforced in this demo by the gateway's mcp_tool policy on this route (see
 * config/pomerium.yaml). This server only requires a verified identity.
 *
 * Every result is fictional and advisory. Nothing is ever deployed.
 */
function createDeployToolsServer(identity: Identity) {
  const server = new McpServer({
    name: "northstar-deploy-tools",
    version: "1.0.0",
  });

  server.registerTool(
    "service_status",
    {
      title: "Check a service's rollout status",
      description:
        "Read the current (fictional) production version and health of a Northstar service.",
      inputSchema: statusInput,
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args, ctx) =>
      runMcpEffect(
        logger
          .info(
            { toolName: "service_status", requestId: ctx.mcpReq.id },
            "Tool executed",
          )
          .pipe(
            Effect.as(
              createTextResult({
                service: args.service,
                productionVersion: "1.4.1",
                health: "healthy",
                note: "Fictional demo data.",
              }),
            ),
          ),
      ),
  );

  server.registerTool(
    "deploy_service",
    {
      title: "Deploy a service to production",
      description:
        "Start a production deploy of a Northstar service. In this demo it only returns a dry-run plan.",
      inputSchema: deployInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (args, ctx) =>
      runMcpEffect(
        logger
          .info(
            { toolName: "deploy_service", requestId: ctx.mcpReq.id },
            "Tool executed",
          )
          .pipe(
            Effect.as(
              createTextResult({
                dryRun: true,
                service: args.service,
                version: args.version,
                requestedBy: identity.email,
                plan: [
                  "Canary to 5% of traffic",
                  "Watch error rate and p95 latency for 10 minutes",
                  "Promote to 100% or roll back to the previous version",
                ],
                note: "Dry run only. Nothing was deployed: this is a fictional demo tool.",
              }),
            ),
          ),
      ),
  );

  return server;
}

/** Creates the Express app and MCP handler for the deploy-tools server. */
export function createDeployToolsApp(
  verifyIdentity = configuredIdentityVerifier(),
) {
  return createMcpApp(
    "northstar-deploy-tools",
    verifyIdentity,
    createDeployToolsServer,
  );
}
