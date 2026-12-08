import type { McpServer } from "@modelcontextprotocol/server";
import { Effect, Schema } from "effect";
import { toMcpSchema } from "./lib/mcp-schema.ts";
import {
  createErrorResult,
  createTextResult,
  runMcpEffect,
} from "./lib/utils.ts";
import { logger } from "./logger.ts";
import type { authorizedCatalog } from "./skills.ts";
import { skillGuidance } from "./skills.ts";
import type { Identity } from "./identity.ts";

export function registerTools(
  server: McpServer,
  identity: Identity,
  catalog: ReturnType<typeof authorizedCatalog>,
): void {
  const annotations = {
    readOnlyHint: true,
    idempotentHint: true,
    openWorldHint: false,
  };

  const uriInput = toMcpSchema(Schema.Struct({ uri: Schema.String }));

  server.registerTool(
    "list_skills",
    {
      title: "Discover my employee skills",
      description:
        "List the skills available to your verified identity. Which skills you see depends on the groups in your IdP token (onboarder, developer).",
      annotations,
    },
    (ctx) =>
      runMcpEffect(
        logger
          .info(
            { toolName: "list_skills", requestId: ctx.mcpReq.id },
            "Tool executed",
          )
          .pipe(
            Effect.as(
              createTextResult({
                identity: {
                  email: identity.email,
                  groups: [...identity.groups],
                },
                skills: catalog.entries,
              }),
            ),
          ),
      ),
  );

  for (const name of ["get_skill", "read_skill_file"]) {
    server.registerTool(
      name,
      {
        title:
          name === "get_skill"
            ? "Load a permitted skill"
            : "Read a permitted supporting file",
        description:
          name === "get_skill"
            ? "Load a SKILL.md URI returned by list_skills and follow its workflow."
            : "Read a supporting skill:// URI from a permitted skill's manifest. Unknown or unauthorized files are unavailable.",
        inputSchema: uriInput,
        annotations,
      },
      (args, ctx) =>
        runMcpEffect(
          Effect.gen(function* () {
            if (
              name === "get_skill" &&
              !catalog.entries.some((entry) => entry.uri === args.uri)
            ) {
              yield* logger.warn(
                { toolName: name, requestId: ctx.mcpReq.id },
                "Skill access denied",
              );

              return createErrorResult({ error: "Skill unavailable" });
            }

            try {
              const guidance = skillGuidance(catalog, args.uri);
              yield* logger.info(
                { toolName: name, requestId: ctx.mcpReq.id },
                "Tool executed",
              );

              return createTextResult(guidance);
            } catch (error) {
              yield* logger.warn(
                { toolName: name, requestId: ctx.mcpReq.id },
                "Resource access denied",
              );

              return createErrorResult({
                error:
                  error instanceof Error
                    ? error.message
                    : "Resource unavailable",
              });
            }
          }),
        ),
    );
  }
}
