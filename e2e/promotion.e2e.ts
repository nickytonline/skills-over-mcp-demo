import { expect, test } from "@playwright/test";
import {
  clearOAuth,
  connectAs,
  getSkillFails,
  listSkills,
  signOutOfPomerium,
} from "./inspector.ts";
import { createUser, type TempUser } from "./keycloak.ts";

const email = "promotee@example.com";

let user: TempUser | undefined;

test.afterAll(async () => {
  await user?.remove();
});

test("onboarder promoted to developer sees the new skills after re-login", async ({
  browser,
}) => {
  user = await createUser(email, "onboarder");
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    await connectAs(page, email, `promotee-${Date.now()}`);

    const before = await listSkills(page);
    expect(before.email).toBe(email);
    expect(before.names).toEqual([
      "code-review",
      "new-hire-onboarding",
      "writing-tests",
    ]);
    expect(await getSkillFails(page, "skill://prod-deploy/SKILL.md")).toBe(
      true,
    );

    await user.setGroups("developer", "onboarder");

    // Drop the Inspector tokens and the Pomerium and Keycloak sessions so the
    // next login mints claims from the updated group membership.
    await clearOAuth(page);
    await signOutOfPomerium(context);

    await connectAs(page, email, `promotee-after-${Date.now()}`);

    const after = await listSkills(page);
    expect(after.email).toBe(email);
    expect(after.names).toEqual([
      "code-review",
      "prod-debugging",
      "prod-deploy",
      "writing-tests",
    ]);
    expect(
      await getSkillFails(page, "skill://new-hire-onboarding/SKILL.md"),
    ).toBe(true);
  } finally {
    await context.close();
  }
});
