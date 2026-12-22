# Contributing to Skills over MCP

Start with the [quick start](README.md#quick-start). See [AGENTS.md](AGENTS.md) for the request flow and [skill authoring](docs/AGENT_SKILLS.md) for bundle rules.

## Code of Conduct

This project and everyone participating in it is governed by our [Code of Conduct](CODE-OF-CONDUCT.md). By participating, you are expected to uphold this code. Please report unacceptable behavior to nick@nickyt.co.

## Contributing Process

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/your-feature-name`
3. Make your changes
4. Run the [development checks](README.md#develop). When changing login, policy or discovery, run `npm run demo:up` and the [browser tests](README.md#end-to-end-tests).
5. Use Conventional Commits and submit a pull request describing the expected behavior for each affected identity.

## Reporting Issues

Include the following details in a report.
- Clear description of the problem
- Steps to reproduce
- Expected vs actual behavior
- Relevant error messages with credentials, tokens, cookies and login URLs removed. Keep `.local/` and `.env` private.

## Questions?

Feel free to open an issue for discussion or contact nick@nickyt.co.

Thank you for contributing!
