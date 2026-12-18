import { readFileSync } from "node:fs";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { Schema } from "effect";

export const MCP_URL = "https://skills.localhost.pomerium.io:8443/mcp";

export const DEPLOY_TOOLS_URL =
  "https://deploy-tools.localhost.pomerium.io:8443/mcp";

const demoCredentials = Schema.Struct({ password: Schema.String });

const SKILL_URI = /^skill:\/\/([a-z0-9-]+)\/SKILL\.md$/;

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
 * Adds an MCP server in the Inspector UI (Streamable HTTP), runs the OAuth
 * flow and signs in on the Keycloak form.
 */
export async function connectAs(
  page: Page,
  email: string,
  serverId: string,
  url = MCP_URL,
) {
  await page.goto(`/?MCP_INSPECTOR_API_TOKEN=${inspectorToken()}`);

  await page.getByRole("button", { name: "Add Servers" }).click();
  await page.getByRole("menuitem", { name: "+ Add manually" }).click();
  const addDialog = page.getByRole("dialog");
  await addDialog.getByLabel("Transport").click();
  await page.getByRole("option", { name: /streamable-http/ }).click();
  await addDialog.getByPlaceholder("my-server").fill(serverId);
  await addDialog.getByPlaceholder("https://example.com/mcp").fill(url);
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
}

/**
 * Opens the Inspector's Skills screen (skills/list over the Skills extension)
 * and returns the sorted names of the listed skills.
 */
export async function listSkills(page: Page) {
  await page.getByText("Skills", { exact: true }).first().click();
  const screen = page.getByTestId("skills-screen");
  await expect(screen).toBeVisible();

  const count = Number(await screen.getAttribute("data-skill-count"));
  const uris = await screen.getByText(SKILL_URI).allTextContents();

  expect(uris).toHaveLength(count);

  return uris.map((uri) => SKILL_URI.exec(uri.trim())?.[1] ?? uri).sort();
}

/**
 * Selects a listed skill and fetches it again with skills/get, returning the
 * Inspector's verdict comparing it with the listed entry.
 */
export async function fetchSkill(page: Page, name: string) {
  const screen = page.getByTestId("skills-screen");
  await screen.getByText(`skill://${name}/SKILL.md`, { exact: true }).click();
  await page.getByRole("button", { name: "Fetch with skills/get" }).click();
  const result = page.getByTestId("skills-get-result");
  await expect(result).toBeVisible();

  return result.getAttribute("data-verdict");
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

/**
 * Runs a tool from the Tools screen with string arguments. Returns whether
 * the call failed (a tool error or a gateway denial) and the result text.
 */
export async function callTool(
  page: Page,
  tool: string,
  args: Readonly<Record<string, string>>,
) {
  await page.getByText("Tools", { exact: true }).first().click();
  await page.getByText(tool, { exact: true }).click();

  for (const [name, value] of Object.entries(args)) {
    await page.getByLabel(new RegExp(`^${name}`)).fill(value);
  }

  const runs = page.getByText(/^Run #\d+$/);
  const before = await runs.count();
  await page.getByRole("button", { name: "Execute Tool" }).click();
  await expect(runs).toHaveCount(before + 1);

  // A gateway denial or tool error opens a "Tool Call Failed" panel and
  // leaves no result editor, so only read the editor after a success.
  const failure = page.getByRole("heading", { name: "Tool Call Failed" });

  if (await failure.isVisible()) {
    const message = await page.getByRole("alert").first().innerText();

    return { failed: true, text: message };
  }

  return { failed: false, text: await resultText(page) };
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
