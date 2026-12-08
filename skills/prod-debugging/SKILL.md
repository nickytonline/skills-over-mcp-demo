---
name: prod-debugging
description: Investigate a production problem with a read-only, evidence-first workflow covering logs, metrics, recent deploys and a written timeline.
metadata:
  groups: "developer"
---

# Production debugging

Read `skill://prod-debugging/playbook.md` with `read_skill_file`, then guide the
engineer through the playbook for the symptom they describe.

Stay read-only unless the engineer explicitly approves a change. Report only
what tool output in this conversation shows, and label anything else as a
hypothesis. Finish with a short timeline and the most likely cause.
