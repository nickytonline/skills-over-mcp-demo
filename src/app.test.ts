import { createServer, type Server as HttpServer } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { Schema } from "effect";
import { parse as parseYaml } from "yaml";
import { createApp } from "./app.ts";
import { createIdentityVerifier } from "./identity.ts";

const keys = await generateKeyPair("ES256", { extractable: true });

const verifier = createIdentityVerifier(
  await exportSPKI(keys.publicKey),
  "authenticate.test",
  "skills.test",
);

let server: HttpServer;
let handler: ReturnType<typeof createApp>["handler"];
let baseUrl: string;
const clients: Client[] = [];

beforeEach(async () => {
  const app = createApp(verifier);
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

async function token(groups: string[] = [], email = "employee@example.com") {
  return new SignJWT({ email, groups })
    .setProtectedHeader({ alg: "ES256" })
    .setIssuer("authenticate.test")
    .setAudience("skills.test")
    .setSubject(email)
    .setIssuedAt()
    .setExpirationTime("1m")
    .sign(keys.privateKey);
}

async function connect(groups: string[]) {
  const client = new Client({ name: "test", version: "1.0.0" }, {});
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: { "x-pomerium-jwt-assertion": await token(groups) },
      },
    }),
  );

  return client;
}

async function rpc(
  assertion: string,
  method: string,
  params: { uri?: string; cursor?: string } = {},
) {
  const headers = new Headers({
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "x-pomerium-jwt-assertion": assertion,
    "mcp-method": method,
    "mcp-protocol-version": "2026-07-28",
  });

  // 2026-07-28 Streamable HTTP mirrors the target URI in Mcp-Name.
  if (params.uri !== undefined) headers.set("mcp-name", params.uri);

  const response = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
          "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
        },
      },
    }),
  });

  const text = await response.text();

  const data = response.headers
    .get("content-type")
    ?.includes("text/event-stream")
    ? text
        .split("\n")
        .find((line) => line.startsWith("data:"))
        ?.slice(5)
    : text;

  if (!data) throw new Error("Missing RPC response");

  return {
    response,
    body: Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.optional(Schema.Unknown),
        error: Schema.optional(
          Schema.Struct({
            message: Schema.String,
            code: Schema.Number,
            data: Schema.optional(Schema.Unknown),
          }),
        ),
      }),
      { onExcessProperty: "ignore" },
    )(JSON.parse(data)),
  };
}

const onboarderSkills = ["code-review", "new-hire-onboarding", "writing-tests"];

const developerSkills = [
  "code-review",
  "prod-debugging",
  "prod-deploy",
  "writing-tests",
];

const allSkills = [...new Set([...onboarderSkills, ...developerSkills])].sort();

const departments = [
  { groups: [], names: [] },
  { groups: ["unknown"], names: [] },
  { groups: ["onboarder"], names: onboarderSkills },
  { groups: ["developer"], names: developerSkills },
  { groups: ["onboarder", "developer", "onboarder"], names: allSkills },
];

describe("verified group authorization across every MCP surface", () => {
  for (const { groups, names } of departments) {
    it(`filters discovery, instructions, manifests and resources for ${groups.join("+") || "shared"}`, async () => {
      const client = await connect(groups);
      const discovery = await rpc(await token(groups), "server/discover");
      expect(discovery.response.headers.get("cache-control")).toBe(
        "private, no-store",
      );
      const resources = await client.listResources();

      const visibleNames = [
        ...new Set(
          resources.resources.map((resource) => new URL(resource.uri).hostname),
        ),
      ].sort();

      expect(visibleNames).toEqual(names);
      const resourceList = await rpc(await token(groups), "resources/list");
      expect(resourceList.body.result).toMatchObject({
        cacheScope: "private",
        ttlMs: 0,
      });
      const manifest = await rpc(await token(groups), "skills/list");

      const result = Schema.decodeUnknownSync(
        Schema.Struct({
          cacheScope: Schema.String,
          ttlMs: Schema.Number,
          skills: Schema.Array(
            Schema.Struct({
              uri: Schema.String,
              frontmatter: Schema.Unknown,
              resources: Schema.Array(
                Schema.Struct({
                  uri: Schema.String,
                  digest: Schema.String,
                  size: Schema.Number,
                }),
              ),
            }),
          ),
        }),
        { onExcessProperty: "ignore" },
      )(manifest.body.result);

      expect(result.cacheScope).toBe("private");
      expect(result.ttlMs).toBe(0);
      expect(result.skills.map((skill) => new URL(skill.uri).hostname)).toEqual(
        names,
      );

      // Hosts such as Claude Code refuse a skill whose listed frontmatter is not
      // exactly the SKILL.md frontmatter, so it must be the file's own mapping.
      for (const skill of result.skills) {
        const text = readFileSync(
          fileURLToPath(
            new URL(
              `../skills/${new URL(skill.uri).hostname}/SKILL.md`,
              import.meta.url,
            ),
          ),
          "utf8",
        );

        expect(skill.frontmatter).toEqual(
          parseYaml(text.split(/^---\s*$/m)[1] ?? ""),
        );
      }

      // Skills-only: no fallback tools, so there is no tool surface to filter.
      expect(client.getServerCapabilities()?.tools).toBeUndefined();

      for (const name of allSkills) {
        const allowed = names.includes(name);
        expect(
          JSON.stringify(discovery.body.result).includes(`skill://${name}/`),
        ).toBe(allowed);
        expect(
          Boolean(client.getInstructions()?.includes(`skill://${name}/`)),
        ).toBe(allowed);
        const uri = `skill://${name}/SKILL.md`;

        const extensionGet = await rpc(await token(groups), "skills/get", {
          uri,
        });

        expect(Boolean(extensionGet.body.error)).toBe(!allowed);
      }

      for (const skill of result.skills) {
        for (const file of skill.resources) {
          const read = await client.readResource({ uri: file.uri });

          const content = Schema.decodeUnknownSync(
            Schema.Struct({ text: Schema.String }),
            { onExcessProperty: "ignore" },
          )(read.contents[0]);

          expect(
            `sha256:${createHash("sha256").update(content.text).digest("hex")}`,
          ).toBe(file.digest);
          expect(Buffer.byteLength(content.text)).toBe(file.size);

          const source = new URL(file.uri);

          expect(content.text).toBe(
            readFileSync(
              fileURLToPath(
                new URL(
                  `../skills/${source.hostname}${source.pathname}`,
                  import.meta.url,
                ),
              ),
              "utf8",
            ),
          );
        }
      }
    });
  }

  it("denies guessed restricted support paths, traversal and unknown URIs", async () => {
    const dev = await connect(["developer"]);
    const onboarder = await connect(["onboarder"]);

    const hidden = (await onboarder.listResources()).resources.filter(
      (resource) => new URL(resource.uri).hostname === "new-hire-onboarding",
    );

    expect(hidden.length).toBeGreaterThan(1);

    for (const uri of [
      ...hidden.map((file) => file.uri),
      "skill://prod-deploy/../new-hire-onboarding/SKILL.md",
      "file:///etc/passwd",
    ]) {
      await expect(dev.readResource({ uri })).rejects.toThrow();
    }
  });

  it("returns identical errors for denied and unknown skill:// URIs", async () => {
    const assertion = await token(["onboarder"]);

    // Denied: these exist but belong to the developer group. Unknown: these
    // do not exist anywhere. A caller must not be able to tell them apart.
    const pairs = [
      ["skill://prod-deploy/SKILL.md", "skill://no-such-skill/SKILL.md"],
      [
        "skill://prod-debugging/playbook.md",
        "skill://prod-debugging/no-such-file.md",
      ],
      [
        "skill://prod-debugging/playbook.md",
        "skill://code-review/no-such-file.md",
      ],
    ];

    for (const method of ["skills/get", "resources/read"]) {
      for (const [denied, unknown] of pairs) {
        if (method === "skills/get" && !denied.endsWith("/SKILL.md")) continue;

        const [deniedResult, unknownResult] = await Promise.all([
          rpc(assertion, method, { uri: denied }),
          rpc(assertion, method, { uri: unknown }),
        ]);

        expect(deniedResult.response.status).toBe(
          unknownResult.response.status,
        );
        // Same code and message; data only echoes the caller's own URI.
        expect(unknownResult.body.error).toMatchObject({
          message: "Resource not found",
          data: { uri: unknown },
        });
        expect(deniedResult.body.error).toEqual({
          ...unknownResult.body.error,
          data: { uri: denied },
        });
      }
    }
  });

  it("returns private, zero-TTL cache hints on resource reads", async () => {
    const read = await rpc(await token(["developer"]), "resources/read", {
      uri: "skill://prod-deploy/SKILL.md",
    });

    expect(read.body.error).toBeUndefined();
    expect(read.body.result).toMatchObject({ cacheScope: "private", ttlMs: 0 });
  });

  it("isolates concurrent identities and accepts both current and 2025 MCP clients", async () => {
    const [dev, onboarder, shared] = await Promise.all([
      connect(["developer"]),
      connect(["onboarder"]),
      connect([]),
    ]);

    const lists = await Promise.all(
      [dev, onboarder, shared].map((client) => client.listResources()),
    );

    expect(
      lists[0].resources.some((file) =>
        file.uri.includes("new-hire-onboarding"),
      ),
    ).toBe(false);
    expect(
      lists[1].resources.some((file) => file.uri.includes("prod-deploy")),
    ).toBe(false);
    expect(lists[2].resources).toEqual([]);

    const result = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "x-pomerium-jwt-assertion": await token(["developer"]),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "legacy", version: "1" },
        },
      }),
    });

    expect(result.status).toBe(200);
    expect(await result.text()).toContain("prod-deploy");
  });

  it("fails closed without assertions even with spoofed user and group headers", async () => {
    for (const path of [
      "/mcp",
      "/",
      "/skills",
      "/skills/prod-deploy/SKILL.md",
    ]) {
      const response = await fetch(`${baseUrl}${path}`, {
        headers: {
          "x-pomerium-claim-groups": "developer",
          "x-user-email": "new-hire@example.com",
        },
      });

      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain("SKILL.md");
    }

    expect((await fetch(`${baseUrl}/health`)).status).toBe(200);
  });

  it("rejects tampered, wrong-key, expired, wrong-audience, wrong-issuer, malformed-group and incomplete assertions", async () => {
    const otherKeys = await generateKeyPair("ES256");

    const cases = [
      (await token(["developer"])) + "corruption",
      await new SignJWT({ email: "x", groups: ["developer"] })
        .setProtectedHeader({ alg: "ES256" })
        .setSubject("x")
        .setIssuer("authenticate.test")
        .setAudience("skills.test")
        .setIssuedAt()
        .setExpirationTime("1m")
        .sign(otherKeys.privateKey),
    ];

    for (const variant of [
      "expired",
      "audience",
      "issuer",
      "groups",
      "missing",
      "future",
    ]) {
      let expiration = Math.floor(Date.now() / 1000) + 1200;

      if (variant === "expired")
        expiration = Math.floor(Date.now() / 1000) - 60;

      if (variant === "missing") expiration = 0;

      cases.push(
        await new SignJWT({
          email: "x",
          groups: variant === "groups" ? "onboarder" : ["onboarder"],
        })
          .setProtectedHeader({ alg: "ES256" })
          .setSubject("x")
          .setIssuer(variant === "issuer" ? "evil" : "authenticate.test")
          .setAudience(variant === "audience" ? "evil" : "skills.test")
          .setIssuedAt(
            variant === "future"
              ? Math.floor(Date.now() / 1000) + 600
              : Math.floor(Date.now() / 1000),
          )
          .setExpirationTime(expiration)
          .sign(keys.privateKey),
      );
    }

    for (const assertion of cases) {
      expect(
        (
          await fetch(`${baseUrl}/mcp`, {
            headers: { "x-pomerium-jwt-assertion": assertion },
          })
        ).status,
      ).toBe(401);
    }
  });

  it("authenticates before parsing bodies and rejects invalid cursors and JSON", async () => {
    expect(
      (
        await fetch(`${baseUrl}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{",
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await fetch(`${baseUrl}/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-pomerium-jwt-assertion": await token(),
          },
          body: "{",
        })
      ).status,
    ).toBe(400);
    expect(
      (await rpc(await token(), "skills/list", { cursor: "invalid" })).body
        .error,
    ).toBeDefined();
  });

  it("accepts a verified identity with an absent groups claim but rejects missing required temporal claims", async () => {
    const makeToken = () =>
      new SignJWT({ email: "employee@example.com" })
        .setProtectedHeader({ alg: "ES256" })
        .setSubject("employee")
        .setIssuer("authenticate.test")
        .setAudience("skills.test");

    const shared = await makeToken()
      .setIssuedAt()
      .setExpirationTime("1m")
      .sign(keys.privateKey);

    const result = await rpc(shared, "skills/list");
    expect(
      Schema.decodeUnknownSync(
        Schema.Struct({ skills: Schema.Array(Schema.Unknown) }),
      )(result.body.result).skills,
    ).toEqual([]);
    expect(JSON.stringify(result.body.result)).not.toContain("prod-deploy");

    for (const incomplete of [
      await makeToken().setIssuedAt().sign(keys.privateKey),
      await makeToken().setExpirationTime("1m").sign(keys.privateKey),
      await makeToken()
        .setIssuedAt(Math.floor(Date.now() / 1000) - 600)
        .setExpirationTime("1m")
        .sign(keys.privateKey),
      await makeToken()
        .setIssuedAt()
        .setExpirationTime("1m")
        .setNotBefore("10m")
        .sign(keys.privateKey),
    ]) {
      expect(
        (
          await fetch(`${baseUrl}/mcp`, {
            headers: { "x-pomerium-jwt-assertion": incomplete },
          })
        ).status,
      ).toBe(401);
    }
  });
});
