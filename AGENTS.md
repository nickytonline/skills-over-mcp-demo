# Contributor guide

This project is a local Keycloak/Pomerium skills-over-MCP demo (onboarder and developer groups) based on the MIT TypeScript MCP template.

## Architecture

- `src/identity.ts` verifies pinned-key ES256 Pomerium assertions and required claims. Never add caller-supplied group/email headers or a development identity bypass.
- `src/app.ts` authenticates before parsing MCP bodies and uses AsyncLocalStorage to create a new identity-filtered server per request.
- `src/skills.ts` loads and validates immutable content, filters one catalog and uses it for resources, extension methods and instructions. Access metadata is mandatory; cache behavior stays private/no-store.
- `src/tools.ts` exposes `list_skills`, `get_skill`, `read_skill_file`, using the same filtered catalog as other surfaces.
- `src/config.ts`, `src/logger.ts`, `src/lib/` retain the upstream Effect configuration/logging/schema patterns.
- `scripts/setup-demo.mts` generates ignored local credentials, Keycloak realm and certificates. Never embed credentials into tracked code.
- `scripts/verify-demo.mts` drives real authorization-code login, PKCE, refresh and MCP acceptance tests. It loads local CA trust only for its process.
- `docker-compose.yml` binds gateway/Keycloak only to loopback; never publish the MCP backend.
- `skills/` contains bundles whose `access` frontmatter lists the groups that may see them. See `docs/AGENT_SKILLS.md` for authoring invariants and `docs/DEMO_PROMPTS.md` for behavioral expectations.

## Commands

```sh
npm ci
npm run lint
npm run format:check
npm run build
npm run test:ci
npm run verify:skill-package
npm run demo:setup
docker compose up --build -d
npm run demo:verify
```

Do not run setup over existing generated credentials/data. Consult README before deliberately resetting local data. To use `npm run dev`, provide `POMERIUM_PUBLIC_KEY_FILE`, `POMERIUM_ISSUER`, `POMERIUM_AUDIENCE`; direct requests still need authentic signed assertions.

Use TypeScript ES modules, Effect schemas at untrusted boundaries, Vite+ formatting/lint/tests and the existing logger. Log method/request IDs, not raw tokens, cookies, credentials, user tool inputs or resource bytes. Genuine tool failures return `isError: true`; never claim external approval/writes occurred when returning advisory content.

Preserve current and legacy MCP interoperability. Tests must cover empty no-group identities, multiple-group union, wrong group denials across all retrieval paths, server-instruction filtering, missing/malformed assertions, temporal/signature/issuer/audience validation and concurrent identity isolation. Never advertise public caches for user-dependent guidance.
