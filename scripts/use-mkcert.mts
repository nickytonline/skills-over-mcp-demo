import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { DEMO_TLS_HOSTS } from "./demo-hosts.mts";

let caRoot: string;

try {
  caRoot = execFileSync("mkcert", ["-CAROOT"], { encoding: "utf8" }).trim();
} catch (cause) {
  throw new Error(
    "mkcert is required for this option. Install it and explicitly establish CA trust first; no untrusted fallback will be generated.",
    { cause },
  );
}

if (
  !existsSync(join(caRoot, "rootCA.pem")) ||
  !existsSync(join(caRoot, "rootCA-key.pem"))
) {
  throw new Error(
    "No existing mkcert CA/key found. Establish your mkcert CA and trust explicitly before retrying. This script never runs mkcert -install.",
  );
}

if (!process.argv.includes("--check")) {
  const root = resolve(".local");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(root, "mkcert-"));

  try {
    execFileSync(
      "mkcert",
      [
        "-cert-file",
        join(staging, "tls.pem"),
        "-key-file",
        join(staging, "tls-key.pem"),
        ...DEMO_TLS_HOSTS,
      ],
      { stdio: "inherit" },
    );
    copyFileSync(join(caRoot, "rootCA.pem"), join(staging, "ca.pem"));
    execFileSync(
      "openssl",
      ["verify", "-CAfile", join(staging, "ca.pem"), join(staging, "tls.pem")],
      { stdio: "inherit" },
    );
    // Pomerium runs as another uid in the container; the 0700 .local directory
    // still keeps other host users out.
    chmodSync(join(staging, "tls-key.pem"), 0o644);

    for (const file of ["ca.pem", "tls.pem", "tls-key.pem"]) {
      renameSync(join(staging, file), join(root, file));
    }
  } finally {
    rmSync(staging, { recursive: true });
  }

  process.stdout.write(
    "Issued a demo leaf for every gateway host using the existing mkcert CA. No trust changes, CA private-key copies, or credential changes. Recreate only Pomerium to reload bind-mounted certificates.\n",
  );
}
