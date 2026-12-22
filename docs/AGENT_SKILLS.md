# Group-authorized Agent Skills over MCP

The runtime publishes only `skills/`. The [local Pomerium setup skill](../.agents/skills/pomerium-local/SKILL.md) in `.agents/skills/` helps an agent start and verify the demo from a checkout. It stays outside the employee catalog.

## Author a bundle

Create `skills/<name>/SKILL.md` with YAML frontmatter:

```yaml
---
name: prod-deploy
description: Deploy a Northstar service to production with the standard pre-flight checks.
metadata:
  groups: "developer"
---
```

`name` must match the directory, use lowercase letters/digits/single hyphens, and be 1-64 characters. `description` is 1-1024 characters. **`metadata.groups` is mandatory**: a space-separated list drawn from `onboarder`, `developer` (metadata is the only place the Agent Skills spec allows custom fields). Unknown or missing groups fail startup; a skill shared by everyone lists every group.

Add non-hidden support files inside that directory. Refer to them by exact `skill://<name>/<path>` URIs and make the workflow load them before drafting an answer. Shared guidance must not refer to material for groups that cannot see it. Do not include real personal data, secrets, executable unreviewed downloads or claims that reading guidance changes an external system.

Markdown, JSON, plain text and CSV are served as text with their matching MIME types. Other types are binary resources. Symlinks and hidden files/directories are not followed/published. The server fails startup on invalid frontmatter, name mismatch, malformed UTF-8 text, missing SKILL.md, or a bundle exceeding 512 files or 16 MiB. Rebuild/restart after editing; content is immutable for the process lifetime.

## Retrieval surfaces

The server is skills-only: it registers no tools. All runtime entry points receive the **same per-request filtered catalog** from a verified Pomerium identity:

| Surface | Behavior |
| --- | --- |
| `skills/list` | Complete private manifest page with all allowed support files |
| `skills/get` | Allowed SKILL.md manifest |
| `resources/list` | Only allowed bundles and their supporting resources |
| `resources/read` | Bytes of an allowed resource |
| `server/discover`, legacy initialize instructions | Fallback for hosts without the Skills extension: only allowed `skill://` URIs |

A denied URI and an unknown URI return the **same** error from `skills/get` and `resources/read`: one not-found code and message whose data echoes only the URI the caller sent. Never add a distinct "forbidden" error or message for hidden skills; that difference lets a caller enumerate the catalog.

No optional directory-read endpoint is exposed. A defined `skills/list` cursor is rejected; this small catalog is one complete page. Manifests include every resource URI, raw byte size and SHA-256 digest. Exact map lookup prevents path traversal and arbitrary filesystem reads.

## Cache and trust

HTTP responses are private/no-store. Skills results, resource lists and reads, and server discovery use zero TTL/private cache hints. Never change these to public just because the underlying disk catalog is static: the visible projection depends on identity.

Cache hints are advice to well-behaved clients, not access control. A client or proxy may ignore them, so every request is authorized again from its own verified assertion.

## Skills are not tool authorization

Hiding a skill hides guidance, not capability or the documents it links to. Link to sensitive runbooks on a site that enforces its own access (here the `/devops/` docs route) instead of bundling them; a leaked link must still fail for the wrong group. The `prod-deploy` skill describes `deploy_service`, which lives on a separate deploy-tools server that knows nothing about skills. If that server's route only checked "is an employee", the new hire's agent could call `deploy_service` without ever seeing the runbook. This demo authorizes the tool separately at the gateway with Pomerium's `mcp_tool` criterion (see `config/pomerium.yaml`). Keep skill visibility and tool permissions as two policies, and make sure a hidden skill never implies a protected tool.

Digests establish consistency with this server's manifest, **not independent trust**. Hosts should preserve origin identity, review/approve guidance as appropriate and avoid sharing it across accounts/conversations. The service cannot retract material already delivered to an authorized identity.

MCP Skills extension support and native host installation/activation are separate client capabilities. This server assumes Skills extension support in the client; server instructions are the only fallback. Do not install all group bundles into a local host to simulate group authorization.

## Validation

`npm run test:ci` tests all access paths, identical denied/unknown errors, signed identity failures, private caching, resource integrity and the deploy-tools backend. `npm run verify:skill-package` compares source support files with `npm pack`; `.env` and `.local` are excluded. `npm run demo:verify` runs real Keycloak/Pomerium/SDK acceptance tests against Docker. See the root README for trust configuration, host limitations and local-only security caveats.
