import { generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { DEMO_TLS_HOSTS } from "./demo-hosts.mts";

const root = resolve(".local");
const useMkcert = process.argv.includes("--mkcert");

if (existsSync(".env") || existsSync(root)) {
  throw new Error(
    "Local configuration already exists. Keep it to preserve credentials and the imported realm; see README for a deliberate reset.",
  );
}

if (useMkcert) {
  execFileSync(process.execPath, ["scripts/use-mkcert.mts", "--check"], {
    stdio: "inherit",
  });
}

mkdirSync(root, { mode: 0o700 });

const secret = () => randomBytes(32).toString("base64");
const password = () => randomBytes(18).toString("base64url");
const adminPassword = password();
const idpSecret = password();
const userPassword = password();

const { privateKey, publicKey } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

writeFileSync(`${root}/signing-private.pem`, privateKey, { mode: 0o600 });

writeFileSync(`${root}/signing-public.pem`, publicKey);

writeFileSync(
  ".env",
  [
    `POMERIUM_SHARED_SECRET=${secret()}`,
    `POMERIUM_COOKIE_SECRET=${secret()}`,
    `POMERIUM_IDP_CLIENT_SECRET=${idpSecret}`,
    `KEYCLOAK_ADMIN_PASSWORD=${adminPassword}`,
    "",
  ].join("\n"),
  { mode: 0o600 },
);

const users = [
  {
    username: "new-hire@example.com",
    firstName: "Nina",
    groups: ["/onboarder"],
  },
  {
    username: "developer@example.com",
    firstName: "Dev",
    groups: ["/developer"],
  },
  {
    username: "both@example.com",
    firstName: "Both Groups",
    groups: ["/onboarder", "/developer"],
  },
  { username: "nobody@example.com", firstName: "No Groups", groups: [] },
];

writeFileSync(
  `${root}/realm.json`,
  JSON.stringify(
    {
      realm: "northstar",
      enabled: true,
      displayName: "Northstar skills-over-MCP demo",
      sslRequired: "none",
      registrationAllowed: false,
      resetPasswordAllowed: false,
      loginWithEmailAllowed: true,
      groups: ["onboarder", "developer"].map((name) => ({ name })),
      clients: [
        {
          clientId: "pomerium",
          enabled: true,
          protocol: "openid-connect",
          publicClient: false,
          secret: idpSecret,
          standardFlowEnabled: true,
          directAccessGrantsEnabled: false,
          redirectUris: [
            "https://authenticate.localhost.pomerium.io:8443/oauth2/callback",
          ],
          webOrigins: ["https://authenticate.localhost.pomerium.io:8443"],
          attributes: {
            "post.logout.redirect.uris":
              "https://authenticate.localhost.pomerium.io:8443/.pomerium/signed_out",
          },
          defaultClientScopes: [
            "web-origins",
            "acr",
            "roles",
            "profile",
            "email",
          ],
          protocolMappers: [
            {
              name: "groups",
              protocol: "openid-connect",
              protocolMapper: "oidc-group-membership-mapper",
              config: {
                "claim.name": "groups",
                "full.path": "false",
                "id.token.claim": "true",
                "access.token.claim": "true",
                "userinfo.token.claim": "true",
              },
            },
          ],
        },
      ],
      users: users.map((user) => ({
        ...user,
        email: user.username,
        emailVerified: true,
        enabled: true,
        lastName: "Demo",
        requiredActions: [],
        credentials: [
          { type: "password", value: userPassword, temporary: false },
        ],
      })),
    },
    null,
    2,
  ),
  { mode: 0o600 },
);

writeFileSync(
  `${root}/demo-users.json`,
  JSON.stringify(
    {
      password: userPassword,
      users: users.map((user) => user.username),
    },
    null,
    2,
  ),
  { mode: 0o600 },
);

writeFileSync(
  `${root}/credentials.txt`,
  `LOCAL ONLY - NEVER REUSE THESE CREDENTIALS\n\nAll demo users: ${userPassword}\nKeycloak admin: demo-admin / ${adminPassword}\n`,
  { mode: 0o600 },
);

function openssl(args: string[]) {
  execFileSync("openssl", args, { stdio: "pipe" });
}

if (useMkcert) {
  execFileSync(process.execPath, ["scripts/use-mkcert.mts"], {
    stdio: "inherit",
  });
} else {
  openssl([
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "30",
    "-keyout",
    `${root}/ca-key.pem`,
    "-out",
    `${root}/ca.pem`,
    "-subj",
    "/CN=Group Skills Local Demo CA",
  ]);

  openssl([
    "req",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    `${root}/tls-key.pem`,
    "-out",
    `${root}/tls.csr`,
    "-subj",
    "/CN=skills.localhost.pomerium.io",
  ]);

  writeFileSync(
    `${root}/tls.ext`,
    [
      `subjectAltName=${DEMO_TLS_HOSTS.map((host) => `DNS:${host}`).join(",")}`,
      "basicConstraints=CA:FALSE",
      "keyUsage=digitalSignature,keyEncipherment",
      "extendedKeyUsage=serverAuth",
    ].join("\n"),
  );

  openssl([
    "x509",
    "-req",
    "-in",
    `${root}/tls.csr`,
    "-CA",
    `${root}/ca.pem`,
    "-CAkey",
    `${root}/ca-key.pem`,
    "-CAcreateserial",
    "-out",
    `${root}/tls.pem`,
    "-days",
    "30",
    "-extfile",
    `${root}/tls.ext`,
  ]);
}

// Containers read these bind-mounted files as other uids (Keycloak, Pomerium),
// which fails on Linux with 0600. The 0700 .local directory still keeps other
// host users out of them.
for (const file of ["realm.json", "signing-private.pem", "tls-key.pem"]) {
  chmodSync(`${root}/${file}`, 0o644);
}

process.stdout.write(
  "Generated ignored, local-only credentials and TLS certificates in .local/. Run docker compose up --build -d.\n",
);
