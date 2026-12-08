import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import {
  createPrivateKey,
  createPublicKey,
  X509Certificate,
} from "node:crypto";

const args = process.argv.slice(2);

if (
  args.some((arg) => !["--trust", "--check", "--replace"].includes(arg)) ||
  (!args.includes("--trust") && !args.includes("--check"))
) {
  throw new Error(
    "Run npm run demo:cert:bootstrap -- --trust to explicitly authorize mkcert's local CA trust installation. Use --check for read-only inspection; --replace additionally permits switching existing demo TLS files.",
  );
}

try {
  execFileSync("mkcert", ["-version"], { stdio: "pipe" });
} catch (cause) {
  throw new Error("Install mkcert first: brew install mkcert", { cause });
}

const existing = ["ca.pem", "tls.pem", "tls-key.pem"].some((file) =>
  existsSync(`.local/${file}`),
);

let reusable = false;

if (existing) {
  try {
    const caRoot = execFileSync("mkcert", ["-CAROOT"], {
      encoding: "utf8",
    }).trim();

    const root = new X509Certificate(readFileSync(`${caRoot}/rootCA.pem`));
    const copiedRoot = new X509Certificate(readFileSync(".local/ca.pem"));

    if (root.fingerprint256 !== copiedRoot.fingerprint256) {
      throw new Error("Demo CA differs from existing mkcert root");
    }

    const leaf = new X509Certificate(readFileSync(".local/tls.pem"));

    const key = createPublicKey(
      createPrivateKey(readFileSync(".local/tls-key.pem")),
    );

    if (
      !leaf.publicKey
        .export({ type: "spki", format: "der" })
        .equals(key.export({ type: "spki", format: "der" }))
    ) {
      throw new Error("Demo certificate and private key do not match");
    }

    execFileSync("openssl", [
      "verify",
      "-CAfile",
      `${caRoot}/rootCA.pem`,
      ".local/tls.pem",
    ]);

    for (const host of [
      "skills.localhost.pomerium.io",
      "authenticate.localhost.pomerium.io",
    ]) {
      execFileSync("openssl", [
        "verify",
        "-CAfile",
        `${caRoot}/rootCA.pem`,
        "-verify_hostname",
        host,
        ".local/tls.pem",
      ]);
    }

    reusable = existsSync(".local/tls-key.pem");
  } catch (cause) {
    if (!args.includes("--replace")) {
      throw new Error(
        "Existing TLS does not validate under this mkcert CA. Nothing changed. Use --replace only if intentionally migrating these demo TLS files; credentials/realm stay unchanged.",
        { cause },
      );
    }
  }
}

if (args.includes("--check")) {
  process.stdout.write(
    `Read-only check: mkcert available; existing TLS ${reusable ? "reusable" : "requires issuance"}. No trust or files changed.\n`,
  );
} else {
  process.stdout.write(
    "Installing/trusting your mkcert development CA in local trust stores. Authorize any OS password prompt yourself. Existing mkcert root keys are retained.\n",
  );
  execFileSync("mkcert", ["-install"], { stdio: "inherit" });

  if (!reusable && existsSync(".env")) {
    execFileSync(process.execPath, ["scripts/use-mkcert.mts"], {
      stdio: "inherit",
    });
  }

  process.stdout.write(
    "CA bootstrap complete. Existing valid leaf reused when possible. For fresh app setup run npm run demo:setup -- --mkcert to issue the leaf and seed credentials. No app credentials or Docker state changed.\n",
  );
}
