import { expect, test } from "@playwright/test";
import {
  DEPLOY_TOOLS_URL,
  callTool,
  clearOAuth,
  connectAs,
} from "./inspector.ts";

const deploy = { service: "shipment-planner", version: "1.4.2" };

// Skill AuthZ is not tool AuthZ: the new hire never sees the prod-deploy
// skill, but the deploy tools live on another server. The gateway's mcp_tool
// policy on that route is what stops the call.
test("the gateway denies deploy_service to the new hire but not to a developer", async ({
  browser,
}) => {
  for (const [email, allowed] of [
    ["new-hire@example.com", false],
    ["developer@example.com", true],
  ] as const) {
    const context = await browser.newContext();
    const page = await context.newPage();

    try {
      await connectAs(
        page,
        email,
        `deploy-${email.split("@")[0]}-${Date.now()}`,
        DEPLOY_TOOLS_URL,
      );

      const status = await callTool(page, "service_status", {
        service: deploy.service,
      });

      expect(status.failed).toBe(false);

      const result = await callTool(page, "deploy_service", deploy);

      expect(result.failed).toBe(!allowed);
      expect(result.text).toContain(
        allowed ? "Nothing was deployed" : "access denied",
      );

      await clearOAuth(page);
    } finally {
      await context.close();
    }
  }
});
