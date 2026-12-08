import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { Schema } from "effect";

const origin = "http://keycloak.localhost.pomerium.io:8080";

const redirect =
  "https://authenticate.localhost.pomerium.io:8443/.pomerium/signed_out";

const password = readFileSync(".env", "utf8")
  .split("\n")
  .find((line) => line.startsWith("KEYCLOAK_ADMIN_PASSWORD="))
  ?.slice("KEYCLOAK_ADMIN_PASSWORD=".length);

assert(password, "Missing local Keycloak admin password");

async function checked(response: Response) {
  if (!response.ok) throw new Error(`Keycloak admin HTTP ${response.status}`);

  return response;
}

const authentication = await checked(
  await fetch(`${origin}/realms/master/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "password",
      client_id: "admin-cli",
      username: "demo-admin",
      password,
    }),
  }),
);

const { access_token: token } = Schema.decodeUnknownSync(
  Schema.Struct({ access_token: Schema.String }),
)(await authentication.json());

const headers = {
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
};

const clientSchema = Schema.Struct({
  id: Schema.String,
  attributes: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});

const clients = Schema.decodeUnknownSync(
  Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
)(
  await (
    await checked(
      await fetch(
        `${origin}/admin/realms/northstar/clients?clientId=pomerium`,
        {
          headers,
        },
      ),
    )
  ).json(),
);

assert(Array.isArray(clients) && clients.length === 1, "Expected one client");

const client = Schema.decodeUnknownSync(clientSchema)(clients[0]);
const existing = client.attributes?.["post.logout.redirect.uris"] ?? "";
const allowed = existing.split("##").filter(Boolean);

if (!allowed.includes(redirect)) allowed.push(redirect);

await checked(
  await fetch(`${origin}/admin/realms/northstar/clients/${client.id}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      ...clients[0],
      attributes: {
        ...client.attributes,
        "post.logout.redirect.uris": allowed.join("##"),
      },
    }),
  }),
);

const updated = Schema.decodeUnknownSync(clientSchema)(
  await (
    await checked(
      await fetch(`${origin}/admin/realms/northstar/clients/${client.id}`, {
        headers,
      }),
    )
  ).json(),
);

assert(
  updated.attributes?.["post.logout.redirect.uris"]
    .split("##")
    .includes(redirect),
);

process.stdout.write(
  "Verified exact Keycloak post-logout redirect; existing client settings and realm data preserved.\n",
);

if (process.argv.includes("--two-departments")) {
  const users = Schema.decodeUnknownSync(
    Schema.Array(Schema.Struct({ id: Schema.String })),
  )(
    await (
      await checked(
        await fetch(
          `${origin}/admin/realms/northstar/users?username=brock%40example.com&exact=true`,
          { headers },
        ),
      )
    ).json(),
  );

  for (const user of users) {
    await checked(
      await fetch(`${origin}/admin/realms/northstar/users/${user.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ enabled: false }),
      }),
    );
  }

  const groups = Schema.decodeUnknownSync(
    Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  )(
    await (
      await checked(
        await fetch(`${origin}/admin/realms/northstar/groups`, { headers }),
      )
    ).json(),
  );

  for (const group of groups.filter((group) => group.name === "hr")) {
    await checked(
      await fetch(`${origin}/admin/realms/northstar/groups/${group.id}`, {
        method: "DELETE",
        headers,
      }),
    );
  }

  const realm = Schema.decodeUnknownSync(
    Schema.Record(Schema.String, Schema.Unknown),
  )(JSON.parse(readFileSync(".local/realm.json", "utf8")));

  const realmUsers = Schema.decodeUnknownSync(
    Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  )(realm.users);

  const realmGroups = Schema.decodeUnknownSync(
    Schema.Array(Schema.Struct({ name: Schema.String })),
  )(realm.groups);

  writeFileSync(
    ".local/realm.json",
    JSON.stringify(
      {
        ...realm,
        users: realmUsers.filter(
          (user) => user.username !== "brock@example.com",
        ),
        groups: realmGroups.filter((group) => group.name !== "hr"),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );

  const demoUsers = Schema.decodeUnknownSync(
    Schema.Struct({
      password: Schema.String,
      users: Schema.Array(Schema.String),
    }),
  )(JSON.parse(readFileSync(".local/demo-users.json", "utf8")));

  writeFileSync(
    ".local/demo-users.json",
    JSON.stringify(
      {
        ...demoUsers,
        users: demoUsers.users.filter((user) => user !== "brock@example.com"),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  process.stdout.write(
    "Retired HR group/persona: legacy user disabled (not deleted), HR group removed, seed files updated. Engineering/Finance passwords and data preserved.\n",
  );
}
