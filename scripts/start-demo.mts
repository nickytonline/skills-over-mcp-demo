import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { mkcert: { type: "boolean" } } });

const files = [
  ".env",
  ".local/ca.pem",
  ".local/credentials.txt",
  ".local/demo-users.json",
  ".local/realm.json",
  ".local/signing-private.pem",
  ".local/signing-public.pem",
  ".local/tls-key.pem",
  ".local/tls.pem",
];

const fresh = !existsSync(".env") && !existsSync(".local");

if (!fresh && !files.every((file) => existsSync(file))) {
  throw new Error(
    "Incomplete demo configuration. Restore the missing files or follow the reset instructions in README.md. Nothing was overwritten.",
  );
}

execFileSync("docker", ["compose", "version"], { stdio: "inherit" });

execFileSync("docker", ["info", "--format", "{{.ServerVersion}}"], {
  stdio: "inherit",
});

if (fresh) execFileSync("openssl", ["version"], { stdio: "inherit" });

if (!existsSync("node_modules/@modelcontextprotocol/client")) {
  execFileSync("npm", ["ci"], { stdio: "inherit" });
}

if (fresh) {
  execFileSync(
    process.execPath,
    ["scripts/setup-demo.mts", ...(values.mkcert ? ["--mkcert"] : [])],
    { stdio: "inherit" },
  );
} else {
  process.stdout.write("Reusing existing credentials and TLS certificates.\n");
}

execFileSync(
  "docker",
  ["compose", "up", "--build", "-d", "--wait", "--wait-timeout", "240"],
  { stdio: "inherit" },
);

execFileSync("npm", ["run", "demo:verify"], { stdio: "inherit" });
