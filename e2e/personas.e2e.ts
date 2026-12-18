import { expect, test } from "@playwright/test";
import { clearOAuth, connectAs, fetchSkill, listSkills } from "./inspector.ts";

interface Persona {
  email: string;
  expected: readonly string[];
}

const personas: readonly Persona[] = [
  {
    email: "new-hire@example.com",
    expected: ["code-review", "new-hire-onboarding", "writing-tests"],
  },
  {
    email: "developer@example.com",
    expected: ["code-review", "prod-debugging", "prod-deploy", "writing-tests"],
  },
  {
    email: "both@example.com",
    expected: [
      "code-review",
      "new-hire-onboarding",
      "prod-debugging",
      "prod-deploy",
      "writing-tests",
    ],
  },
  { email: "nobody@example.com", expected: [] },
];

for (const persona of personas) {
  test(`${persona.email} sees only permitted skills`, async ({ browser }) => {
    // A new context per persona keeps Keycloak and Pomerium sessions apart.
    const context = await browser.newContext();
    const page = await context.newPage();
    const serverId = `${persona.email.split("@")[0]}-${Date.now()}`;

    try {
      await connectAs(page, persona.email, serverId);

      expect(await listSkills(page)).toEqual(persona.expected);

      const first = persona.expected[0];

      if (first !== undefined) {
        expect(await fetchSkill(page, first)).toBe("matches");
      }

      // Inspector keys stored tokens by URL, so drop them for the next persona.
      await clearOAuth(page);
    } finally {
      await context.close();
    }
  });
}
