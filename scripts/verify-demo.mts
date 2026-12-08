import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { Schema } from "effect";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

const origin = "https://skills.localhost.pomerium.io:8443";
const endpoint = `${origin}/mcp`;
const callback = "http://127.0.0.1:49158/callback";

const credentials = Schema.decodeUnknownSync(
  Schema.Struct({
    password: Schema.String,
    users: Schema.Array(Schema.String),
  }),
)(JSON.parse(readFileSync(".local/demo-users.json", "utf8")));

const ignore = { onExcessProperty: "ignore" } as const;

async function jsonResponse(response: Response) {
  if (!response.ok)
    throw new Error(
      `HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`,
    );

  return response.json();
}

const metadata = Schema.decodeUnknownSync(
  Schema.Struct({
    authorization_endpoint: Schema.String,
    token_endpoint: Schema.String,
    registration_endpoint: Schema.String,
    code_challenge_methods_supported: Schema.Array(Schema.String),
  }),
  ignore,
)(
  await jsonResponse(
    await fetch(`${origin}/.well-known/oauth-authorization-server`),
  ),
);

assert(metadata.code_challenge_methods_supported.includes("S256"));

type Cookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
};

class LoginBrowser {
  cookies: Cookie[] = [];
  visitedPaths: string[] = [];

  async request(url: string, init: RequestInit = {}) {
    const target = new URL(url);
    this.visitedPaths.push(target.origin + target.pathname);
    assert(
      [
        "skills.localhost.pomerium.io",
        "authenticate.localhost.pomerium.io",
        "keycloak.localhost.pomerium.io",
      ].includes(target.hostname),
      "Unexpected login destination",
    );
    const headers = new Headers(init.headers);

    const cookies = this.cookies.filter(
      (cookie) =>
        (target.hostname === cookie.domain ||
          target.hostname.endsWith(`.${cookie.domain}`)) &&
        target.pathname.startsWith(cookie.path) &&
        (!cookie.secure || target.protocol === "https:"),
    );

    headers.set(
      "cookie",
      cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; "),
    );

    const response = await fetch(url, {
      ...init,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });

    for (const raw of response.headers.getSetCookie()) {
      const [pair, ...attributes] = raw.split(";").map((part) => part.trim());
      const separator = pair.indexOf("=");

      const cookie: Cookie = {
        name: pair.slice(0, separator),
        value: pair.slice(separator + 1),
        domain: target.hostname,
        path: "/",
        secure: false,
      };

      for (const attribute of attributes) {
        const [key, value] = attribute.split("=");

        if (key.toLowerCase() === "domain")
          cookie.domain = value.replace(/^\./, "");

        if (key.toLowerCase() === "path") cookie.path = value;

        if (key.toLowerCase() === "secure") cookie.secure = true;
      }

      assert(
        target.hostname === cookie.domain ||
          target.hostname.endsWith(`.${cookie.domain}`),
      );
      this.cookies = this.cookies.filter(
        (item) =>
          !(
            item.name === cookie.name &&
            item.domain === cookie.domain &&
            item.path === cookie.path
          ),
      );

      if (cookie.value) this.cookies.push(cookie);
    }

    return response;
  }

  async follow(start: string, init: RequestInit = {}) {
    let url = start;
    let response = await this.request(url, init);

    for (
      let redirects = 0;
      redirects < 20 && response.status >= 300 && response.status < 400;
      redirects++
    ) {
      const location = response.headers.get("location");

      if (!location) throw new Error("Redirect without Location");
      url = new URL(location, url).href;

      if (url.startsWith(callback)) return { url, response };
      response = await this.request(url);
    }

    return { url, response };
  }
}

async function login(username: string) {
  const registration = Schema.decodeUnknownSync(
    Schema.Struct({ client_id: Schema.String }),
    ignore,
  )(
    await jsonResponse(
      await fetch(metadata.registration_endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Local group skills acceptance test",
          redirect_uris: [callback],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
      }),
    ),
  );

  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("hex");
  const auth = new URL(metadata.authorization_endpoint);
  auth.search = new URLSearchParams({
    response_type: "code",
    client_id: registration.client_id,
    redirect_uri: callback,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state,
    resource: endpoint,
  }).toString();
  const browser = new LoginBrowser();
  const page = await browser.follow(auth.href);
  const html = await page.response.text();

  const action = html
    .match(/<form[^>]*action="([^"]+)"/)?.[1]
    ?.replaceAll("&amp;", "&");

  if (!action)
    throw new Error(
      `Expected Keycloak login form, got ${page.response.status} at ${new URL(page.url).pathname}: ${html.slice(0, 150)}`,
    );
  const actionUrl = new URL(action, page.url);
  assert.equal(actionUrl.hostname, "keycloak.localhost.pomerium.io");

  const authorized = await browser.follow(actionUrl.href, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      username,
      password: credentials.password,
      credentialId: "",
    }),
  });

  const redirect = new URL(authorized.url);

  if (!redirect.href.startsWith(callback)) {
    throw new Error(
      `OAuth login did not reach loopback callback: ${authorized.response.status} ${redirect.pathname}: ${(await authorized.response.text()).slice(0, 200)}`,
    );
  }

  assert.equal(redirect.searchParams.get("state"), state);
  assert(
    !redirect.searchParams.has("error"),
    redirect.searchParams.get("error_description") ?? "OAuth denied",
  );
  const code = redirect.searchParams.get("code");
  assert(code);

  const tokens = Schema.decodeUnknownSync(
    Schema.Struct({
      access_token: Schema.String,
      refresh_token: Schema.String,
      token_type: Schema.String,
    }),
    ignore,
  )(
    await jsonResponse(
      await fetch(metadata.token_endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          client_id: registration.client_id,
          redirect_uri: callback,
          code_verifier: verifier,
          resource: endpoint,
        }),
      }),
    ),
  );

  assert.equal(tokens.token_type.toLowerCase(), "bearer");

  return { tokens, clientId: registration.client_id, browser };
}

const onboarderSkills = ["code-review", "new-hire-onboarding", "writing-tests"];

const developerSkills = [
  "code-review",
  "prod-debugging",
  "prod-deploy",
  "writing-tests",
];

const allSkills = [...new Set([...onboarderSkills, ...developerSkills])].sort();

const expected = new Map([
  ["new-hire@example.com", onboarderSkills],
  ["developer@example.com", developerSkills],
  ["both@example.com", allSkills],
  ["nobody@example.com", []],
]);

async function rpc(accessToken: string, method: string, params = {}) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-method": method,
      "mcp-protocol-version": "2026-07-28",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
          "io.modelcontextprotocol/clientInfo": {
            name: "demo-verifier",
            version: "1",
          },
        },
      },
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const body = await response.text();

  const data = response.headers
    .get("content-type")
    ?.includes("text/event-stream")
    ? body
        .split("\n")
        .find((line) => line.startsWith("data:"))
        ?.slice(5)
    : body;

  assert(data);

  return Schema.decodeUnknownSync(
    Schema.Struct({
      result: Schema.optional(Schema.Unknown),
      error: Schema.optional(
        Schema.Struct({ code: Schema.Number, message: Schema.String }),
      ),
    }),
    ignore,
  )(JSON.parse(data));
}

const reports: string[] = [];
const challenge = await fetch(endpoint);

assert.equal(challenge.status, 401);

assert(
  challenge.headers.get("www-authenticate")?.includes("resource_metadata"),
);

for (const headers of [
  new Headers({
    "x-pomerium-claim-groups": "developer",
    "x-pomerium-jwt-assertion": "forged",
  }),
  new Headers({ authorization: "Bearer invalid-demo-token" }),
]) {
  const rejected = await fetch(endpoint, { headers });

  assert.equal(rejected.status, 401);
}

const resourceMetadata = Schema.decodeUnknownSync(
  Schema.Struct({
    resource: Schema.String,
    authorization_servers: Schema.Array(Schema.String),
  }),
  ignore,
)(
  await jsonResponse(
    await fetch(`${origin}/.well-known/oauth-protected-resource/mcp`),
  ),
);

assert.equal(resourceMetadata.resource, endpoint);

assert(resourceMetadata.authorization_servers.includes(origin));

for (const username of credentials.users) {
  const { tokens, clientId } = await login(username);

  const client = new Client(
    { name: "group-skills-acceptance", version: "1.0.0" },
    {},
  );

  await client.connect(
    new StreamableHTTPClientTransport(new URL(endpoint), {
      requestInit: {
        headers: {
          authorization: `Bearer ${tokens.access_token}`,
          "x-pomerium-claim-groups": "onboarder,developer",
          "x-pomerium-jwt-assertion": "spoofed-client-assertion",
        },
      },
    }),
  );

  try {
    const resources = await client.listResources();

    const names = [
      ...new Set(resources.resources.map((file) => new URL(file.uri).hostname)),
    ].sort();

    assert.deepEqual(
      names,
      expected.get(username),
      "Verified claims differ from Keycloak membership",
    );
    const discovery = await rpc(tokens.access_token, "server/discover");
    assert(discovery.result);
    const manifests = await rpc(tokens.access_token, "skills/list");

    const manifest = Schema.decodeUnknownSync(
      Schema.Struct({
        cacheScope: Schema.Literal("private"),
        ttlMs: Schema.Literal(0),
        skills: Schema.Array(Schema.Struct({ uri: Schema.String })),
      }),
      ignore,
    )(manifests.result);

    assert.deepEqual(
      manifest.skills.map((skill) => new URL(skill.uri).hostname),
      names,
    );
    const resourceListing = await rpc(tokens.access_token, "resources/list");
    assert(
      Schema.is(
        Schema.Struct({
          cacheScope: Schema.Literal("private"),
          ttlMs: Schema.Literal(0),
        }),
      )(resourceListing.result),
    );
    const list = await client.callTool({ name: "list_skills", arguments: {} });

    const identity = Schema.decodeUnknownSync(
      Schema.Struct({
        identity: Schema.Struct({
          email: Schema.String,
          groups: Schema.Array(Schema.String),
        }),
      }),
      ignore,
    )(
      list.structuredContent ??
        JSON.parse(
          Schema.decodeUnknownSync(
            Schema.Struct({ text: Schema.String }),
            ignore,
          )(list.content[0]).text,
        ),
    );

    assert.equal(identity.identity.email, username);

    if (username === "developer@example.com") {
      const guidance: { uri: string; text: string }[] = [];

      for (const file of resources.resources) {
        const tool = file.uri.endsWith("/SKILL.md")
          ? "get_skill"
          : "read_skill_file";

        const result = await client.callTool({
          name: tool,
          arguments: { uri: file.uri },
        });

        assert(!result.isError);

        const content = Schema.decodeUnknownSync(
          Schema.Struct({ uri: Schema.String, text: Schema.String }),
          ignore,
        )(result.structuredContent);

        guidance.push(content);
      }

      writeFileSync(
        ".local/developer-tool-guidance.json",
        JSON.stringify({ email: identity.identity.email, guidance }, null, 2),
        { mode: 0o600 },
      );
    }

    for (const name of allSkills) {
      assert.equal(
        Boolean(client.getInstructions()?.includes(`skill://${name}/`)),
        names.includes(name),
      );
      assert.equal(
        JSON.stringify(discovery.result).includes(`skill://${name}/`),
        names.includes(name),
      );

      const extensionGet = await rpc(tokens.access_token, "skills/get", {
        uri: `skill://${name}/SKILL.md`,
      });

      assert.equal(Boolean(extensionGet.error), !names.includes(name));

      const get = await client.callTool({
        name: "get_skill",
        arguments: { uri: `skill://${name}/SKILL.md` },
      });

      assert.equal(Boolean(get.isError), !names.includes(name));
    }

    for (const file of resources.resources) {
      const read = await client.readResource({ uri: file.uri });

      const content = Schema.decodeUnknownSync(
        Schema.Struct({ text: Schema.String }),
        ignore,
      )(read.contents[0]);

      assert(content.text.length > 0);
    }

    const hidden = allSkills.find((name) => !names.includes(name));

    if (hidden) {
      await assert.rejects(
        client.readResource({ uri: `skill://${hidden}/SKILL.md` }),
      );

      const denied = await client.callTool({
        name: "read_skill_file",
        arguments: { uri: `skill://${hidden}/SKILL.md` },
      });

      assert.equal(denied.isError, true);

      const supportFiles = new Map([
        ["new-hire-onboarding", "checklist.md"],
        ["prod-deploy", "runbook.md"],
        ["prod-debugging", "playbook.md"],
        ["code-review", "guidelines.md"],
        ["writing-tests", "conventions.md"],
      ]);

      const hiddenSupport = `skill://${hidden}/${supportFiles.get(hidden)}`;

      await assert.rejects(client.readResource({ uri: hiddenSupport }));

      const supportDenied = await client.callTool({
        name: "read_skill_file",
        arguments: { uri: hiddenSupport },
      });

      assert.equal(supportDenied.isError, true);
    }

    const refreshed = Schema.decodeUnknownSync(
      Schema.Struct({ access_token: Schema.String }),
      ignore,
    )(
      await jsonResponse(
        await fetch(metadata.token_endpoint, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: tokens.refresh_token,
            client_id: clientId,
            resource: endpoint,
          }),
        }),
      ),
    );

    assert(refreshed.access_token);
    reports.push(
      `${username}: ${identity.identity.groups.join("+") || "no groups"} -> ${names.join(", ")}; denied other departments; OAuth/PKCE and refresh passed`,
    );
    process.stdout.write(`${reports.at(-1)}\n`);
  } finally {
    await client.close();
  }
}

const { browser: logoutBrowser } = await login("nobody@example.com");
const logoutStart = logoutBrowser.visitedPaths.length;
const logout = await logoutBrowser.follow(`${origin}/.pomerium/sign_out`);

assert(
  logoutBrowser.visitedPaths
    .slice(logoutStart)
    .includes(
      "http://keycloak.localhost.pomerium.io:8080/realms/northstar/protocol/openid-connect/logout",
    ),
  "Sign-out must actually pass through Keycloak logout",
);

assert.equal(
  new URL(logout.url).origin + new URL(logout.url).pathname,
  "https://authenticate.localhost.pomerium.io:8443/.pomerium/signed_out",
  "Logout must finish at Pomerium signed_out",
);

assert.equal(logout.response.status, 200);

reports.push("Independent Pomerium -> Keycloak logout -> signed_out passed");

const report = `# Local integration verification\n\nVerified ${new Date().toISOString()} against the running Docker Compose stack.\n\nReal Keycloak authorization-code login, Pomerium OAuth S256 PKCE and refresh, signed upstream assertion verification, SDK Streamable HTTP, spoofed assertion/group overwrite, unauthenticated/invalid-bearer rejection, filtered skills/list and skills/get, supporting resources and server discovery/instructions, tool retrieval, denied skill/support resource access and private/no-store caching through the gateway.\n\n${reports.map((line) => `- ${line}`).join("\n")}\n\nUnit tests additionally cover malformed/expired/wrong-key/absent assertions, temporal claims, absent/malformed groups, concurrent isolation, path traversal, resource integrity and catalog validation. This is not a VS Code or Copilot UI test and does not prove automatic remote skill activation in any host.\n`;

writeFileSync(".local/verification.md", report);

process.stdout.write(
  "Integration passed. Non-secret evidence saved to .local/verification.md.\n",
);
