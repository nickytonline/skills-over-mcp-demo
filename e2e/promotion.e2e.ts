import { expect, test } from "@playwright/test";
import {
  clearOAuth,
  connectAs,
  listSkills,
  signOutOfPomerium,
} from "./inspector.ts";
import { createUser, type TempUser } from "./keycloak.ts";

const email = "promotee@example.com";

let user: TempUser | undefined;

test.afterAll(async () => {
  await user?.remove();
});

test("removing the onboarder group swaps the catalog on the next session", async ({
  browser,
}) => {
  user = await createUser(email, "onboarder");
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    await connectAs(page, email, `promotee-${Date.now()}`);

    expect(await listSkills(page)).toEqual([
      "code-review",
      "new-hire-onboarding",
      "writing-tests",
    ]);

    // Only the IdP changes. No redeploy, no server restart.
    await user.setGroups("developer", "onboarder");

    // Drop the Inspector tokens and the Pomerium and Keycloak sessions so the
    // next login mints claims from the updated group membership.
    await clearOAuth(page);
    await signOutOfPomerium(context);

    await connectAs(page, email, `promotee-after-${Date.now()}`);

    expect(await listSkills(page)).toEqual([
      "code-review",
      "prod-debugging",
      "prod-deploy",
      "writing-tests",
    ]);
  } finally {
    await context.close();
  }
});
