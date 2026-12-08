import { readFileSync } from "node:fs";
import { importSPKI, jwtVerify } from "jose";
import { Schema } from "effect";

export type Identity = {
  readonly subject: string;
  readonly email: string;
  readonly groups: readonly string[];
};

const Claims = Schema.Struct({
  sub: Schema.String.check(Schema.isMinLength(1)),
  email: Schema.String.check(Schema.isMinLength(1)),
  groups: Schema.optional(Schema.Array(Schema.String)),
});

export function createIdentityVerifier(
  publicKey: string,
  issuer: string,
  audience: string,
) {
  const key = importSPKI(publicKey, "ES256");

  return async (assertion: string): Promise<Identity> => {
    const { payload } = await jwtVerify(assertion, await key, {
      algorithms: ["ES256"],
      issuer,
      audience,
      requiredClaims: ["exp", "iat", "sub", "email"],
      maxTokenAge: "5m",
      clockTolerance: 5,
    });

    const claims = Schema.decodeUnknownSync(Claims, {
      onExcessProperty: "ignore",
    })(payload);

    return {
      subject: claims.sub,
      email: claims.email,
      groups: [...new Set(claims.groups ?? [])],
    };
  };
}

export function configuredIdentityVerifier() {
  const keyFile = process.env.POMERIUM_PUBLIC_KEY_FILE;
  const issuer = process.env.POMERIUM_ISSUER;
  const audience = process.env.POMERIUM_AUDIENCE;

  if (!keyFile || !issuer || !audience) {
    throw new Error(
      "POMERIUM_PUBLIC_KEY_FILE, POMERIUM_ISSUER and POMERIUM_AUDIENCE are required",
    );
  }

  return createIdentityVerifier(
    readFileSync(keyFile, "utf8"),
    issuer,
    audience,
  );
}
