# skills-over-mcp-demo

Serve agent skills from a **remote MCP server** and let each person's **verified group claims** decide which skills their agent sees.

A new hire and an existing developer use the same agent and the same MCP URL, but they don't need the same skills yet:

| Login | Group claim | Skills the agent sees |
| --- | --- | --- |
| `new-hire@example.com` | `onboarder` | `new-hire-onboarding` ("finish this first"), `code-review`, `writing-tests` |
| `developer@example.com` | `developer` | `prod-deploy`, `prod-debugging`, `code-review`, `writing-tests` |
| `both@example.com` | `onboarder`, `developer` | all five (union) |
| `nobody@example.com` | none | empty catalog |

The new hire never sees `prod-deploy` or `prod-debugging`: they're not hidden by the prompt, they are absent from every MCP surface (tools, resources, the Skills extension, server instructions) and direct URI guesses fail.

## How it works

```
agent ──OAuth──▶ Pomerium ──signed identity assertion──▶ MCP server
                   │                                       (filters skills by groups)
                   └── OIDC login ──▶ Keycloak (groups claim)
```

- **Keycloak** is the identity provider and puts `groups` in the token.
- **Pomerium** is the MCP OAuth gateway. It handles dynamic client registration, PKCE and login, and forwards a signed JWT assertion to the server.
- **The MCP server** verifies that assertion (pinned ES256 key, issuer, audience, expiry) and never trusts caller-supplied group headers. Each skill declares which groups may see it in standard Agent Skills `metadata`, so every skill stays a valid Agent Skill:

```yaml
---
name: prod-deploy
description: Deploy a Northstar service to production with ...
metadata:
  groups: "developer"
---
```

See [docs/AGENT_SKILLS.md](docs/AGENT_SKILLS.md) for authoring rules and every retrieval surface.

## Run it

Requirements: Docker, Node 24+, [mkcert](https://github.com/FiloSottile/mkcert) (`brew install mkcert node@24`).

```sh
npm ci
npm run demo:setup -- --mkcert   # generates local-only credentials, realm and certs in .local/
docker compose up --build -d
npm run demo:verify              # real login, PKCE, refresh and per-persona assertions
cat .local/credentials.txt       # demo user password
```

The MCP endpoint is `https://skills.localhost.pomerium.io:8443/mcp`.

`demo:setup` refuses to run over existing `.local/` data. To reset, `docker compose down -v`, delete `.local/` and `.env`, and run setup again.

## Try it without spending tokens: MCP Inspector

```sh
npm run inspect
```

Written against Inspector 2.18 (pinned in `npm run inspect`; the UI changes between releases).

1. **Add Servers → + Add manually**. Transport `streamable-http`, name `skills`, URL `https://skills.localhost.pomerium.io:8443/mcp`.
2. Open the server's **Settings → OAuth Settings** and set **Scopes** to `openid`. The Inspector sends an empty scope by default and Pomerium's dynamic client registration rejects that with HTTP 400.
3. Turn the server's switch on. Sign in as `new-hire@example.com` with the password from `.local/credentials.txt`.
4. **Tools → `list_skills`** shows the three onboarder skills. Run `get_skill` with `skill://new-hire-onboarding/SKILL.md`.
5. Run `get_skill` with `skill://prod-deploy/SKILL.md`: it returns a tool error.
6. Disconnect, **Clear OAuth**, sign out (below), connect again as `developer@example.com` and list again: now the prod skills appear and the onboarding skill is gone.

Signing out between personas: visit `https://skills.localhost.pomerium.io:8443/.pomerium/sign_out`.

## End-to-end tests

Browser tests drive the MCP Inspector UI through a real Pomerium/Keycloak login, one test per persona, and assert exact skill visibility plus a denied `get_skill`. They need the stack running and Chromium installed (`npx playwright install chromium`):

```sh
docker compose up -d
npm run test:e2e
```

Playwright starts and stops the Inspector itself (isolated state in a temp dir, nothing written to `~/.mcp-inspector`). A fifth test, `e2e/promotion.e2e.ts`, creates a throwaway `promotee@example.com` through the Keycloak admin API (using `KEYCLOAK_ADMIN_PASSWORD` from `.env`), moves it from `onboarder` to `developer`, signs out of Pomerium and back in, asserts the skill list changes accordingly, and always deletes the user afterwards. Credentials are read from `.local/demo-users.json` at runtime. The first run is slow while `npx` fetches the Inspector, and port 6274 must be free. These tests are not part of `npm run test:ci`.

## Use it from a real agent

Add the URL to any MCP client that supports remote OAuth servers, for example `.vscode/mcp.json` (included). More prompts to try are in [docs/DEMO_PROMPTS.md](docs/DEMO_PROMPTS.md).

## Develop

```sh
npm run lint && npm run format:check && npm run build && npm run test:ci && npm run verify:skill-package
```

Based on [nickytonline/mcp-typescript-template](https://github.com/nickytonline/mcp-typescript-template) at `c36cc5e`. MIT licensed. All company material is fictional.

## Local-only security notes

Everything is bound to loopback with generated throwaway credentials. Never reuse them, never publish the MCP backend port, and never add a development identity bypass: the point of the demo is that groups come from a verified assertion.
