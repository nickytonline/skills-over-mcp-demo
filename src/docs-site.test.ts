import { createServer, type Server as HttpServer } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import { Schema } from "effect";
import { createDocsSiteApp } from "./docs-site.ts";
import { createIdentityVerifier } from "./identity.ts";

const keys = await generateKeyPair("ES256", { extractable: true });

const verifier = createIdentityVerifier(
  await exportSPKI(keys.publicKey),
  "authenticate.test",
  "docs.test",
);

let server: HttpServer;
let baseUrl: string;

beforeEach(async () => {
  server = createServer(createDocsSiteApp(verifier));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const address = Schema.decodeUnknownSync(
    Schema.Struct({ port: Schema.Number }),
    { onExcessProperty: "ignore" },
  )(server.address());

  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

const runbook = "/devops/prod-deploy-runbook.html";

describe("docs site backend", () => {
  it("refuses requests without a verified assertion", async () => {
    const attempts: Record<string, string>[] = [
      {},
      { "x-pomerium-claim-groups": "developer" },
      { "x-pomerium-jwt-assertion": "forged" },
    ];

    for (const headers of attempts) {
      const response = await fetch(`${baseUrl}${runbook}`, { headers });

      expect(response.status).toBe(401);
      expect(await response.text()).not.toContain("ship deploy");
    }
  });

  it("serves the docs to a verified identity and leaves group checks to the gateway", async () => {
    const assertion = await new SignJWT({
      email: "developer@example.com",
      groups: ["developer"],
    })
      .setProtectedHeader({ alg: "ES256" })
      .setIssuer("authenticate.test")
      .setAudience("docs.test")
      .setSubject("developer")
      .setIssuedAt()
      .setExpirationTime("1m")
      .sign(keys.privateKey);

    const response = await fetch(`${baseUrl}${runbook}`, {
      headers: { "x-pomerium-jwt-assertion": assertion },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toContain("Production deploy runbook");
  });
});
