# Group-authorized Agent Skills over MCP

The runtime publishes only `skills/`. `.agents/skills/` contains inherited development guidance for editing the template, not employee skills.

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

All runtime entry points receive the **same per-request filtered catalog** from a verified Pomerium identity:

| Surface | Behavior |
| --- | --- |
| `list_skills` tool | Available workflow manifests plus caller's verified email/groups |
| `get_skill` tool | Text of an allowed SKILL.md; unauthorized/unknown URI gives `isError: true` |
| `read_skill_file` tool | Allowed supporting text; unauthorized/unknown URI gives `isError: true` |
| `skills/list` | Complete private manifest page with all allowed support files |
| `skills/get` | Allowed SKILL.md manifest; unauthorized/unknown URI returns Invalid params |
| `resources/list`, `resources/read` | Only allowed bundles and their supporting resources |
| `server/discover`, legacy initialize instructions | Only allowed workflow URIs |

No optional directory-read endpoint is exposed. A defined `skills/list` cursor is rejected; this small catalog is one complete page. Manifests include every resource URI, raw byte size and SHA-256 digest. Exact map lookup prevents path traversal and arbitrary filesystem reads.

## Cache and trust

HTTP responses are private/no-store. Skills results, resource reads and server/list discovery use zero TTL/private cache hints. Never change these to public just because the underlying disk catalog is static: the visible projection depends on identity.

Digests establish consistency with this server's manifest, **not independent trust**. Hosts should preserve origin identity, review/approve guidance as appropriate and avoid sharing it across accounts/conversations. The service cannot retract material already delivered to an authorized identity.

MCP Skills extension support and native host installation/activation are separate client capabilities. The ordinary tools intentionally let a local agent load instructions and perform a workflow without assuming automatic remote skill activation. Do not install all group bundles into a local host to simulate group authorization.

## Validation

`npm run test:ci` tests all access paths, signed identity failures, private caching and resource integrity. `npm run verify:skill-package` compares source support files with `npm pack`; `.env` and `.local` are excluded. `npm run demo:verify` runs real Keycloak/Pomerium/SDK acceptance tests against Docker. See the root README for trust configuration, host limitations and local-only security caveats.
