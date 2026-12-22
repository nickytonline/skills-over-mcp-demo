---
name: pomerium-local
description: Run, verify, troubleshoot or stop this repository's local Skills over MCP demo with Pomerium, Keycloak and Docker Compose. Use when asked to start the demo, check group filtering or connect an MCP client.
---

# Run the demo

From the repository root, run `npm run demo:up`. The command installs missing dependencies on a fresh clone, generates local credentials once, starts the five services and tests both MCP servers. Use the Pomerium image pinned in `docker-compose.yml`. No Pomerium checkout, global skill, external identity provider or model API key is needed.

- Prefer Node 24 LTS (24.11+ as in CI). Check for npm, OpenSSL and a running local Docker engine with Compose v2 or newer. The host needs ports 8080 and 8443 and DNS for the demo names in `scripts/demo-hosts.mts` and `keycloak.localhost.pomerium.io`.
- For npm registry certificate errors, see the README quick start for a process-only CA bundle option.
- For Claude Code, follow [Try it in Claude Code](../../../README.md#try-it-in-claude-code). Run the client from an empty folder outside the checkout so it cannot discover the employee skills as project files. Keep the normal home directory and let the user complete interactive sign-in. The automated verifier needs no Claude login or Keychain access.
- If those ports are occupied, inspect `docker compose ls` and `docker ps`. Reuse an existing stack for this checkout by setting its `COMPOSE_PROJECT_NAME`. Leave unrelated containers alone.
- Keep `.env`, `.local/` and the Keycloak volume together. Never run setup over existing data, reset a realm, install system trust or disable certificate checks to recover from a failure. For browser or Inspector use, follow the README's browser setup.
- On failure, check `docker compose ps -a` and report the failing stage. Do not print configuration, passwords, authorization URLs, raw logs or tokens. Once the stack is ready, retry with `npm run demo:verify`.
- Report success only after verification passes on this run. Summarize the four catalogs and the independent runbook and deploy permissions from `.local/verification.md`. Give the two MCP URLs from the README and point to `.local/credentials.txt` for manual sign-in. No real deployment occurs.
- Leave the verified stack running unless asked to stop. Use `docker compose down` with the same project name to stop it and keep the data.

The setup skill lives in `.agents/skills/`. Keep the five employee skills in `skills/` on the server so the gateway and the server can enforce access for each identity.
