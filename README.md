# slovely-telegram

Telegram transport for Slovely — calls `slovely-rest` for all business logic.

```bash
cp .env.example .env
# Safe defaults are committed in .env.defaults; keep only secrets and overrides in .env.
npm install
npm run dev
```

Requires a running [slovely-rest](https://github.com/nborzunov/slovely-rest) instance.

The production service uses strict TypeScript, Node.js 22, and grammY. It supports polling and webhook modes. `/health` and `/ready` are served on `WEBHOOK_PORT` (8081 by default).

Run `npm run check && npm run contract:check` before deployment. The TypeScript cutover is accepted; Python runtime and rollback-image sources have been removed.
