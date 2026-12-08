import { expect, test } from "@playwright/test";
import {
  clearOAuth,
  connectAs,
  getSkillFails,
  listSkills,
} from "./inspector.ts";

interface Persona {
  email: string;
  expected: readonly string[];
  forbidden: string | undefined;
}

const personas: readonly Persona[] = [
  {
    email: "new-hire@example.com",
    expected: ["code-review", "new-hire-onboarding", "writing-tests"],
    forbidden: "skill://prod-deploy/SKILL.md",
  },
  {
    email: "developer@example.com",
    expected: ["code-review", "prod-debugging", "prod-deploy", "writing-tests"],
    forbidden: "skill://new-hire-onboarding/SKILL.md",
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
    forbidden: undefined,
  },
  {
    email: "nobody@example.com",
    expected: [],
    forbidden: "skill://code-review/SKILL.md",
  },
];

for (const persona of personas) {
  test(`${persona.email} sees only permitted skills`, async ({ browser }) => {
    // A new context per persona keeps Keycloak and Pomerium sessions apart.
    const context = await browser.newContext();
    const page = await context.newPage();
    const serverId = `${persona.email.split("@")[0]}-${Date.now()}`;

    try {
      await connectAs(page, persona.email, serverId);

      const listed = await listSkills(page);
      expect(listed.email).toBe(persona.email);
      expect(listed.names).toEqual(persona.expected);

      if (persona.forbidden !== undefined) {
        expect(await getSkillFails(page, persona.forbidden)).toBe(true);
      }

      // Inspector keys stored tokens by URL, so drop them for the next persona.
      await clearOAuth(page);
    } finally {
      await context.close();
    }
  });
}
