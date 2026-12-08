import { readFileSync } from "node:fs";
import { Schema } from "effect";
import { demoPassword } from "./inspector.ts";

const KEYCLOAK_URL = "http://keycloak.localhost.pomerium.io:8080";
const REALM = "northstar";

const tokenResponse = Schema.Struct({ access_token: Schema.String });

const groupList = Schema.Array(
  Schema.Struct({ id: Schema.String, name: Schema.String }),
);

const userList = Schema.Array(Schema.Struct({ id: Schema.String }));

function adminPassword() {
  const line = readFileSync(".env", "utf8")
    .split("\n")
    .find((entry) => entry.startsWith("KEYCLOAK_ADMIN_PASSWORD="));

  if (line === undefined) {
    throw new Error("KEYCLOAK_ADMIN_PASSWORD is missing from .env");
  }

  return line.slice(line.indexOf("=") + 1).replace(/^["']|["']$/g, "");
}

async function call(token: string, path: string, init: RequestInit = {}) {
  const response = await fetch(`${KEYCLOAK_URL}/admin/realms/${REALM}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(
      `Keycloak ${init.method ?? "GET"} ${path} failed: ${response.status}`,
    );
  }

  return response;
}

async function adminToken() {
  const response = await fetch(
    `${KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`,
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "password",
        client_id: "admin-cli",
        username: "demo-admin",
        password: adminPassword(),
      }),
    },
  );

  if (!response.ok) {
    throw new Error(`Keycloak admin login failed: ${response.status}`);
  }

  return Schema.decodeUnknownSync(tokenResponse)(await response.json())
    .access_token;
}

async function groupId(token: string, name: string) {
  const response = await call(token, `/groups?search=${name}&exact=true`);
  const groups = Schema.decodeUnknownSync(groupList)(await response.json());
  const group = groups.find((entry) => entry.name === name);

  if (group === undefined) {
    throw new Error(`Keycloak group not found: ${name}`);
  }

  return group.id;
}

/** Handle for a throwaway Keycloak user managed through the admin REST API. */
export interface TempUser {
  email: string;
  setGroups: (add: string, remove: string) => Promise<void>;
  remove: () => Promise<void>;
}

/** Deletes any user with the email, so reruns after a crash start clean. */
export async function deleteUserByEmail(email: string) {
  const token = await adminToken();

  const response = await call(
    token,
    `/users?email=${encodeURIComponent(email)}&exact=true`,
  );

  const users = Schema.decodeUnknownSync(userList)(await response.json());

  for (const user of users) {
    await call(token, `/users/${user.id}`, { method: "DELETE" });
  }
}

/** Creates an enabled, verified user in one group, with the demo password. */
export async function createUser(
  email: string,
  group: string,
): Promise<TempUser> {
  await deleteUserByEmail(email);
  const token = await adminToken();

  const created = await call(token, "/users", {
    method: "POST",
    body: JSON.stringify({
      username: email,
      email,
      firstName: "Promo",
      lastName: "Tee",
      enabled: true,
      emailVerified: true,
      requiredActions: [],
      credentials: [
        { type: "password", value: demoPassword(), temporary: false },
      ],
    }),
  });

  const location = created.headers.get("location") ?? "";
  const userId = location.slice(location.lastIndexOf("/") + 1);

  await call(token, `/users/${userId}/groups/${await groupId(token, group)}`, {
    method: "PUT",
  });

  return {
    email,
    async setGroups(add, remove) {
      const fresh = await adminToken();
      await call(
        fresh,
        `/users/${userId}/groups/${await groupId(fresh, remove)}`,
        { method: "DELETE" },
      );
      await call(
        fresh,
        `/users/${userId}/groups/${await groupId(fresh, add)}`,
        {
          method: "PUT",
        },
      );
    },
    async remove() {
      await call(await adminToken(), `/users/${userId}`, { method: "DELETE" });
    },
  };
}
