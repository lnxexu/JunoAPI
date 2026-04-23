# SaaS External API

External API backend for the `Saas` frontend project.

This project is intentionally located outside the frontend workspace and follows the same modular folder style as the provided reference API.

## Stack

- Node.js + TypeScript
- Express
- Zod (validation)
- File-backed JSON data store (`data/store.json`)

## Setup

1. Install dependencies:

```bash
yarn install
```

2. Create environment file:

```bash
cp .env.example .env
```

3. Start development server:

```bash
yarn dev
```

API base URL defaults to `http://localhost:3100/api`.

## Environment Variables

- `PORT` (default: `3100`)
- `WEB_ORIGIN` (default: `http://localhost:5173`)
- `API_BASE_PATH` (default: `/api`)
- `API_BEARER_TOKEN` (optional; if set, all API requests require `Authorization: Bearer <token>`)
- `REQUIRE_HTTPS` (`true`/`false`, default: `false`)
- `EMAIL_MX_LOOKUP_ENABLED` (`true`/`false`, default: `true`)
- `EMAIL_MX_LOOKUP_TIMEOUT_MS` (default: `3000`)
- `SMTP_HOST` (required for real email sending)
- `SMTP_PORT` (required for real email sending)
- `SMTP_USER` (required for real email sending)
- `SMTP_PASS` (required for real email sending)
- `SMTP_FROM` (required for real email sending, e.g. `Juno <no-reply@yourdomain.com>`)
- `SMTP_SECURE` (`true`/`false`, defaults to `true` when port is `465`)
- `PASSWORD_RESET_EMAIL_CAPTURE_PATH` (optional dev/test fallback file when SMTP is not configured)

## Routes

- `POST /api/auth/signup`
- `GET /api/auth/me`
- `PATCH /api/auth/profile`
- `GET /api/conversations`
- `GET /api/conversations/:id`
- `GET /api/conversations/:id/messages`
- `POST /api/conversations/:id/messages`
- `POST /api/conversations/:id/read`
- `GET /api/leads`
- `PATCH /api/leads/:id/status`
- `GET /api/leads/export`
- `GET /api/ai/knowledge-base`
- `POST /api/ai/knowledge-base`
- `PATCH /api/ai/knowledge-base/:id`
- `DELETE /api/ai/knowledge-base/:id`
- `POST /api/ai/train`
- `POST /api/ai/test`
- `GET /api/analytics/stats`
- `GET /api/analytics/charts`
- `GET /api/settings/integrations`
- `POST /api/settings/ai-toggle`

## Production

```bash
yarn build
yarn start
```

Set `REQUIRE_HTTPS=true` behind a TLS-terminating reverse proxy for production.
