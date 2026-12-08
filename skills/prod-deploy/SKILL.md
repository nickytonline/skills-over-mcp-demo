---
name: prod-deploy
description: Deploy a Northstar service to production with the standard pre-flight checks, canary rollout and rollback plan.
metadata:
  groups: "developer"
---

# Production deploy

Read `skill://prod-deploy/runbook.md` with `read_skill_file`, then draft a
deploy plan for the service and version the engineer names. The plan lists the
pre-flight checks, the canary steps with the metrics to watch, and the exact
rollback command.

This skill gives guidance only. Do not claim a deploy ran, a canary passed or a
rollback happened unless a tool result in this conversation shows it. Ask for
explicit approval before running any command against production.
