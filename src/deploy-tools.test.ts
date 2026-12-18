import { createServer, type Server as HttpServer } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { Schema } from "effect";
import { createDeployToolsApp } from "./deploy-tools.ts";
import { createIdentityVerifier } from "./identity.ts";

const keys = await generateKeyPair("ES256", { extractable: true });

const verifier = createIdentityVerifier(
  await exportSPKI(keys.publicKey),
  "authenticate.test",
  "deploy-tools.test",
);

let server: HttpServer;
let handler: ReturnType<typeof createDeployToolsApp>["handler"];
let baseUrl: string;
const clients: Client[] = [];

beforeEach(async () => {
  const app = createDeployToolsApp(verifier);
  handler = app.handler;
  server = createServer(app.app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const address = Schema.decodeUnknownSync(
    Schema.Struct({ port: Schema.Number }),
    { onExcessProperty: "ignore" },
  )(server.address());

  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
  await handler.close();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

async function token(groups: string[], email: string) {
  return new SignJWT({ email, groups })
    .setProtectedHeader({ alg: "ES256" })
    .setIssuer("authenticate.test")
    .setAudience("deploy-tools.test")
    .setSubject(email)
    .setIssuedAt()
    .setExpirationTime("1m")
    .sign(keys.privateKey);
}

async function connect(groups: string[], email: string) {
  const client = new Client({ name: "test", version: "1.0.0" }, {});
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: { "x-pomerium-jwt-assertion": await token(groups, email) },
      },
    }),
  );

  return client;
}

const DeployResult = Schema.Struct({
  dryRun: Schema.Literal(true),
  requestedBy: Schema.String,
  note: Schema.String,
});

describe("deploy tools backend", () => {
  it("rejects requests without a verified assertion", async () => {
    const response = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "x-pomerium-claim-groups": "developer" },
    });

    expect(response.status).toBe(401);
  });

  // This is the trap the gateway policy exists for. The backend does not
  // derive tool authorization from skill visibility, so an onboarder who
  // cannot see the prod-deploy skill can still call deploy_service here.
  // config/pomerium.yaml denies that call at the gateway with mcp_tool.
  it("does not derive tool authorization from skill visibility", async () => {
    const client = await connect(["onboarder"], "new-hire@example.com");

    expect(
      (await client.listTools()).tools.map((tool) => tool.name).sort(),
    ).toEqual(["deploy_service", "service_status"]);

    const result = await client.callTool({
      name: "deploy_service",
      arguments: { service: "shipment-planner", version: "1.4.2" },
    });

    expect(result.isError).toBeFalsy();

    const deploy = Schema.decodeUnknownSync(DeployResult, {
      onExcessProperty: "ignore",
    })(result.structuredContent);

    expect(deploy.requestedBy).toBe("new-hire@example.com");
    expect(deploy.note).toContain("Nothing was deployed");
  });

  it("rejects malformed tool input", async () => {
    const client = await connect(["developer"], "developer@example.com");

    const result = await client.callTool({
      name: "deploy_service",
      arguments: { service: "../etc", version: "latest" },
    });

    expect(result.isError).toBe(true);
  });
});
