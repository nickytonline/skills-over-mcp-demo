import { readFileSync } from "node:fs";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { Schema } from "effect";

export const MCP_URL = "https://skills.localhost.pomerium.io:8443/mcp";

const demoCredentials = Schema.Struct({ password: Schema.String });

const skillList = Schema.Struct({
  identity: Schema.Struct({ email: Schema.String }),
  skills: Schema.Array(
    Schema.Struct({
      frontmatter: Schema.Struct({ name: Schema.String }),
    }),
  ),
});

interface AceHost {
  env?: { editor?: { getValue: () => string } };
}

export function demoPassword() {
  const parsed = JSON.parse(readFileSync(".local/demo-users.json", "utf8"));

  return Schema.decodeUnknownSync(demoCredentials)(parsed).password;
}

function inspectorToken() {
  const token = process.env.E2E_INSPECTOR_TOKEN;

  if (token === undefined) {
    throw new Error("E2E_INSPECTOR_TOKEN is set by playwright.config.ts");
  }

  return token;
}

/**
 * Adds the demo MCP server in the Inspector UI (Streamable HTTP), runs the
 * OAuth flow and signs in on the Keycloak form. Returns a handle for tools.
 */
export async function connectAs(page: Page, email: string, serverId: string) {
  await page.goto(`/?MCP_INSPECTOR_API_TOKEN=${inspectorToken()}`);

  await page.getByRole("button", { name: "Add Servers" }).click();
  await page.getByRole("menuitem", { name: "+ Add manually" }).click();
  const addDialog = page.getByRole("dialog");
  await addDialog.getByLabel("Transport").click();
  await page.getByRole("option", { name: /streamable-http/ }).click();
  await addDialog.getByPlaceholder("my-server").fill(serverId);
  await addDialog.getByPlaceholder("https://example.com/mcp").fill(MCP_URL);
  await addDialog.getByRole("button", { name: "Add", exact: true }).click();

  const toggle = page.getByRole("switch", {
    name: `Connect or disconnect "${serverId}"`,
  });

  const card = page
    .locator("div")
    .filter({ has: toggle })
    .filter({ has: page.getByRole("button", { name: "Settings" }) })
    .last();

  // Pomerium rejects the empty scope the Inspector sends by default during
  // dynamic client registration, so give the client an explicit scope.
  await card.getByRole("button", { name: "Settings" }).click();
  const settings = page.getByRole("dialog");
  await settings.getByRole("button", { name: "OAuth Settings" }).click();
  const scopes = settings.getByPlaceholder(/mcp tools/);
  await scopes.fill("openid");
  await page.waitForTimeout(1000);
  await settings.getByRole("button", { name: "Close" }).click();

  await toggle.click({ force: true });

  await page.getByLabel("Username or email").fill(email);
  await page.getByRole("textbox", { name: "Password" }).fill(demoPassword());
  await page.getByRole("button", { name: "Sign In" }).click();

  await expect(page.getByText(/^Connected/).first()).toBeVisible();
  await page.getByText("Tools", { exact: true }).first().click();
  await expect(page.getByText("list_skills", { exact: true })).toBeVisible();
}

async function runTool(page: Page, tool: string) {
  await page.getByText(tool, { exact: true }).click();
  const runs = page.getByText(/^Run #\d+$/);
  const before = await runs.count();
  await page.getByRole("button", { name: "Execute Tool" }).click();
  await expect(runs).toHaveCount(before + 1);
}

async function resultText(page: Page) {
  return page
    .locator(".ace_editor")
    .first()
    .evaluate((element: AceHost) => {
      // Ace virtualises long documents, so ask the editor for the full text.
      return element.env?.editor?.getValue() ?? "";
    });
}

/** Calls `list_skills` and returns the signed-in email and sorted skill names. */
export async function listSkills(page: Page) {
  await runTool(page, "list_skills");
  await expect(page.getByText("Tool Error")).toHaveCount(0);
  const parsed = JSON.parse(await resultText(page));
  const result = Schema.decodeUnknownSync(skillList)(parsed);

  return {
    email: result.identity.email,
    names: result.skills.map((skill) => skill.frontmatter.name).sort(),
  };
}

/** Calls `get_skill` for a URI and returns whether the tool reported an error. */
export async function getSkillFails(page: Page, uri: string) {
  await page.getByText("get_skill", { exact: true }).click();
  await page.getByLabel(/^uri/).fill(uri);
  const runs = page.getByText(/^Run #\d+$/);
  const before = await runs.count();
  await page.getByRole("button", { name: "Execute Tool" }).click();
  await expect(runs).toHaveCount(before + 1);

  return page.getByText("Tool Error").isVisible();
}

/** Drops stored OAuth tokens so the next persona signs in again. */
export async function clearOAuth(page: Page) {
  await page.getByRole("button", { name: "Clear OAuth" }).first().click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Clear OAuth" })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(/^Connected/)).toHaveCount(0);
}

/** Ends the Pomerium session for the demo route in this browser context. */
export async function signOutOfPomerium(context: BrowserContext) {
  const page = await context.newPage();

  try {
    await page.goto(
      "https://skills.localhost.pomerium.io:8443/.pomerium/sign_out",
    );
  } finally {
    await page.close();
  }
}
