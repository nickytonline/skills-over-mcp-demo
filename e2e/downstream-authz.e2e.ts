import { expect, test } from "@playwright/test";
import { demoPassword } from "./inspector.ts";

const RUNBOOK =
  "https://docs.localhost.pomerium.io:8443/devops/prod-deploy-runbook.html";

// The prod-deploy skill links to this runbook. Hiding the skill does not
// protect the link: if it leaks, the docs route's own policy decides.
for (const [email, allowed] of [
  ["new-hire@example.com", false],
  ["developer@example.com", true],
] as const) {
  test(`${email} ${allowed ? "can" : "cannot"} open the runbook link`, async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await page.goto(RUNBOOK);
      await page.getByLabel("Username or email").fill(email);
      await page
        .getByRole("textbox", { name: "Password" })
        .fill(demoPassword());

      const response = page.waitForResponse(
        (candidate) => candidate.url() === RUNBOOK,
      );

      await page.getByRole("button", { name: "Sign In" }).click();

      expect((await response).status()).toBe(allowed ? 200 : 403);

      if (allowed) {
        await expect(
          page.getByRole("heading", { name: /Production deploy runbook/ }),
        ).toBeVisible();
      }
    } finally {
      await context.close();
    }
  });
}
