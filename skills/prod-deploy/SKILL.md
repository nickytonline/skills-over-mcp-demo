---
name: prod-deploy
description: Deploy a Northstar service to production with the standard pre-flight checks, canary rollout and rollback plan.
metadata:
  groups: "developer"
---

# Production deploy

Draft a deploy plan for the service and version the engineer names:

1. Pre-flight: CI green, at least 30 minutes on staging, no incident or deploy
   freeze, previous production version recorded.
2. Canary at 5% for 10 minutes, then 50%, then 100%. Hold if the error rate
   exceeds 1% or p95 latency rises more than 20% over baseline.
3. Rollback plan: roll back first, investigate second.

The full runbook with exact commands is
https://docs.localhost.pomerium.io:8443/devops/prod-deploy-runbook.html. Give
the engineer that link; it opens in their browser and the docs site checks
their own access.

If the `deploy_service` tool from the Northstar deploy-tools server is
available, it starts the canary step. Call it only after the engineer approves
the plan. Access to that tool is granted separately from this skill.

This skill gives guidance only. Do not claim a deploy ran, a canary passed or a
rollback happened unless a tool result in this conversation shows it.
