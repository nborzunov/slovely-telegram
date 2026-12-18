# Slovely — Telegram

The Telegram interface for Slovely, an AI-powered Slovenian language tutor. It brings conversational language practice into chat while sharing the learner's account and history with the web client.

## Architecture

This service is a thin Telegram transport built with grammY, Node.js and strict TypeScript. Conversation, learning and persistence logic remain in [slovely-rest](https://github.com/nborzunov/slovely-rest). The bot handles Telegram interactions and calls the backend through a typed REST client.

- [typescript/src/application](typescript/src/application) — application coordination
- [typescript/src/presentation](typescript/src/presentation) — Telegram handlers
- [typescript/src/infrastructure](typescript/src/infrastructure) — external service integration

**Stack:** TypeScript, Node.js 22, grammY, Zod and Vitest.

## Local development

Requires Node.js 22 or later, a Telegram bot token, and a running Slovely REST API.

```bash
cp .env.example .env
npm ci
npm run dev
```

Review `.env.example` and `.env.defaults` to configure the REST connection and bot credentials. Both polling and webhook delivery modes are supported. The service exposes `/health` and `/ready` on its webhook HTTP port (8081 by default).

## Verification

```bash
npm run check
npm run contract:check
```

The check suite covers formatting, lint, type checking, tests and the production build. A separate end-to-end suite is available through `npm run test:e2e`.

Generated API types are checked in; contract regeneration requires the separately maintained API specification.

## Related repositories

- [slovely-web](https://github.com/nborzunov/slovely-web) — learner-facing web app
- [slovely-rest](https://github.com/nborzunov/slovely-rest) — backend API
- [slovely-admin](https://github.com/nborzunov/slovely-admin) — operator dashboard

## License

[MIT](LICENSE)
