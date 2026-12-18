import { McpServer } from "@modelcontextprotocol/server";
import { getConfig } from "./config.ts";
import { createMcpApp } from "./http.ts";
import {
  authorizedCatalog,
  getSkillsInstructions,
  registerSkills,
} from "./skills.ts";
import { configuredIdentityVerifier, type Identity } from "./identity.ts";

/** Builds a skills-only MCP server for one verified identity. */
function createSkillsServer(identity: Identity) {
  const config = getConfig();

  // One filtered catalog per request feeds every surface: skills/list,
  // skills/get, resources/list, resources/read and the instructions.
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
      },
    },
  );

  registerSkills(server, catalog);

  return server;
}

/** Creates the Express app and MCP handler for the skills server. */
export function createApp(verifyIdentity = configuredIdentityVerifier()) {
  return createMcpApp("group-skills-mcp", verifyIdentity, createSkillsServer);
}
