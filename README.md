# skills-over-mcp-demo

Serve Agent Skills from a **stateless, skills-only MCP server** and let each person's **verified JWT group claims** decide which skills their agent sees.

A new hire and an existing developer use the same agent and the same MCP URL, but they don't need the same skills yet:

| Login | Group claim | Skills the agent sees |
| --- | --- | --- |
| `new-hire@example.com` | `onboarder` | `new-hire-onboarding` ("finish this first"), `code-review`, `writing-tests` |
| `developer@example.com` | `developer` | `prod-deploy`, `prod-debugging`, `code-review`, `writing-tests` |
| `both@example.com` | `onboarder`, `developer` | all five (union) |
| `nobody@example.com` | none | empty catalog |

The new hire never sees `prod-deploy` or `prod-debugging`. The prompt doesn't hide them: they are absent from every MCP surface (`skills/list`, `skills/get`, `resources/list`, `resources/read` and the server instructions), and a guessed URI gets the same error as one that doesn't exist. Move the new hire from `onboarder` to `developer` in Keycloak and their next session gets the developer catalog, with no redeploy.

## How it works

```
                 ┌── skills.localhost.pomerium.io ──────▶ skills server  (skills only, filtered by groups)
agent ──OAuth──▶ Pomerium ── deploy-tools.localhost.pomerium.io ▶ deploy-tools   (tools, gated by mcp_tool policy)
browser ───────▶    │    └── docs.localhost.pomerium.io ──────▶ docs site      (/devops/ gated by group)
                    └── OIDC login ──▶ Keycloak (groups claim)
```

- **Keycloak** is the identity provider and puts `groups` in the token.
- **Pomerium** is the MCP OAuth gateway. It handles dynamic client registration, PKCE and login, and forwards a signed JWT assertion with the user's groups to each upstream server.
- **The skills server** (`src/app.ts`, `src/skills.ts`) exposes no tools. It speaks the Skills extension (`io.modelcontextprotocol/skills`) and resources, and verifies the assertion (pinned ES256 key, issuer, audience, expiry) on every request. It never trusts caller-supplied group headers.
- **The deploy-tools server** (`src/deploy-tools.ts`) is the fictional downstream tool server the `prod-deploy` skill describes. Its `deploy_service` tool only returns a dry-run plan.
- **The docs site** (`docs-site/`, served by `src/docs-site.ts`) holds the full production runbook under `/devops/`. The `prod-deploy` skill links to it instead of bundling it, and Pomerium only lets the `developer` group open that folder.

Each skill declares which groups may see it in standard Agent Skills `metadata`, so every skill stays a valid Agent Skill:

```yaml
---
name: prod-deploy
description: Deploy a Northstar service to production with ...
metadata:
  groups: "developer"
---
```

See [docs/AGENT_SKILLS.md](docs/AGENT_SKILLS.md) for authoring rules and every retrieval surface.

## The traps this demo covers

| Trap | What breaks in a naive setup | Where this repo handles it |
| --- | --- | --- |
| **One policy, every surface** | `skills/list` is filtered but `skills/get`, `resources/read` or the server instructions still leak a hidden skill | `authorizedCatalog()` builds one filtered catalog per request, and it is the only input to all five surfaces (`src/skills.ts`). Tested per group in `src/app.test.ts` |
| **Probing `skill://` URIs** | "forbidden" for a hidden skill but "not found" for a missing one tells a caller what exists | Every miss goes through one `unavailable(uri)` error that echoes only the caller's own URI. `src/app.test.ts` and `npm run demo:verify` assert denied and unknown errors are identical |
| **Per-request identity and caching** | A shared server instance or module-level "current user" leaks one user's catalog to another under concurrency. `cacheScope: "private"` is treated as access control | `createMcpApp()` verifies the assertion before parsing the body and builds a new server per request inside `AsyncLocalStorage` (`src/http.ts`). Results carry `cacheScope: "private"`, `ttlMs: 0` and HTTP `private, no-store` as hints only; authorization is recomputed on every request. Concurrent isolation is tested |
| **Skill AuthZ ≠ tool AuthZ** | Hiding the `prod-deploy` skill is assumed to stop the new hire from deploying, but the runbook link and the deploy tool live elsewhere and don't know about skills | Each downstream thing has its own gateway policy in `config/pomerium.yaml`: the docs route refuses `/devops/` without the `developer` claim, so a leaked runbook link still fails, and the deploy-tools route denies `deploy_service` with Pomerium's `mcp_tool` criterion. `src/deploy-tools.test.ts` shows the backend alone would accept the call |

## Run it

Requirements: Docker, Node 24+, [mkcert](https://github.com/FiloSottile/mkcert) (`brew install mkcert node@24`).

```sh
npm ci
npm run demo:setup -- --mkcert   # generates local-only credentials, realm and certs in .local/
docker compose up --build -d
npm run demo:verify              # real login, PKCE, refresh and per-persona assertions
cat .local/credentials.txt       # demo user password
```

| Endpoint | URL |
| --- | --- |
| Skills (MCP) | `https://skills.localhost.pomerium.io:8443/mcp` |
| Deploy tools (MCP) | `https://deploy-tools.localhost.pomerium.io:8443/mcp` |
| Docs (browser) | `https://docs.localhost.pomerium.io:8443/` |

`demo:setup` refuses to run over existing `.local/` data. To reset, `docker compose down -v`, delete `.local/` and `.env`, and run setup again.

Upgrading an existing checkout from before the deploy-tools server and docs site? Your certificate doesn't cover the new hosts yet. Run `npm run demo:tls:mkcert` to reissue it from the same mkcert CA (credentials and realm are unchanged), then `docker compose up --build -d`.

Your MCP client must support the Skills extension to discover skills. Server instructions are the one fallback: hosts that don't surface the extension still get instructions naming only that user's permitted `skill://` URIs, which they can read with `resources/read`.

## Live demo

The talk's flow, without spending tokens, using the MCP Inspector (2.18 supports the Skills extension):

```sh
npm run inspect
```

1. **Add Servers → + Add manually**. Transport `streamable-http`, name `skills`, URL `https://skills.localhost.pomerium.io:8443/mcp`.
2. Open the server's **Settings → OAuth Settings** and set **Scopes** to `openid`. The Inspector sends an empty scope by default and Pomerium's dynamic client registration rejects that with HTTP 400.
3. Turn the server's switch on. Sign in as `new-hire@example.com` with the password from `.local/credentials.txt`.
4. Open **Skills**: three skills, including `new-hire-onboarding`, and no `prod-*` skills. Select one and **Fetch with skills/get**.
5. **Flip the groups.** In the Keycloak admin console (`http://keycloak.localhost.pomerium.io:8080/admin/master/console/#/northstar`, `demo-admin` and the password in `.local/credentials.txt`), open the new hire's **Groups**, leave `onboarder` and join `developer`.
6. **Next session.** In the Inspector, **Clear OAuth**, visit `https://skills.localhost.pomerium.io:8443/.pomerium/sign_out`, then connect again as the new hire. The Skills screen now shows the developer catalog. Nothing was redeployed.
7. **The leaked link.** Undo step 5, sign out, and open `https://docs.localhost.pomerium.io:8443/devops/prod-deploy-runbook.html` in a browser as the new hire, as if a teammate had pasted it. Pomerium shows an access-denied page. The developer opens it fine.
8. **The tool trap.** Add a second server with URL `https://deploy-tools.localhost.pomerium.io:8443/mcp` (same OAuth scope fix) and sign in as the new hire. `service_status` works; `deploy_service` is denied by the gateway. Comment out the `deny:` block on the deploy-tools route in `config/pomerium.yaml` and save: Pomerium reloads the file within a second and the same call now succeeds. Restore the block afterwards.

More agent prompts are in [docs/DEMO_PROMPTS.md](docs/DEMO_PROMPTS.md). To use a real agent, add both URLs to any MCP client that supports remote OAuth servers, for example `.vscode/mcp.json` (included).

## End-to-end tests

Browser tests drive the MCP Inspector UI through a real Pomerium/Keycloak login. They need the stack running and Chromium installed (`npx playwright install chromium`):

```sh
docker compose up -d
npm run test:e2e
```

- `e2e/personas.e2e.ts`: one test per persona, asserting the exact Skills screen and a matching `skills/get`.
- `e2e/promotion.e2e.ts`: creates a throwaway `promotee@example.com` through the Keycloak admin API (using `KEYCLOAK_ADMIN_PASSWORD` from `.env`), moves it from `onboarder` to `developer`, signs out and back in, asserts the catalog swapped, and always deletes the user afterwards.
- `e2e/tool-authz.e2e.ts`: the gateway denies `deploy_service` to the new hire and allows it for a developer.
- `e2e/downstream-authz.e2e.ts`: the runbook link returns 403 for the new hire and opens for a developer.

Playwright starts and stops the Inspector itself (isolated state in a temp dir, nothing written to `~/.mcp-inspector`). Credentials are read from `.local/demo-users.json` at runtime. The first run is slow while `npx` fetches the Inspector, and port 6274 must be free. These tests are not part of `npm run test:ci`.

## Develop

```sh
npm run lint && npm run format:check && npm run build && npm run test:ci && npm run verify:skill-package
```

Based on [nickytonline/mcp-typescript-template](https://github.com/nickytonline/mcp-typescript-template) at `c36cc5e`. MIT licensed. All company material is fictional.

## Local-only security notes

Everything is bound to loopback with generated throwaway credentials. Never reuse them, never publish either backend port, and never add a development identity bypass: the point of the demo is that groups come from a verified assertion.
