import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { ZodError } from 'zod';
import { authRouter } from './auth/routes.js';
import { conversationsRouter } from './conversations/routes.js';
import { leadsRouter } from './leads/routes.js';
import { aiRouter } from './ai/routes.js';
import { analyticsRouter } from './analytics/routes.js';
import { settingsRouter } from './settings/routes.js';
import { apiSecurityMiddleware } from './security.js';

const app = express();

const port = Number(process.env.PORT ?? 3100);
const apiBasePath = process.env.API_BASE_PATH?.trim() || '/api';
const allowedOrigins = (process.env.WEB_ORIGIN ?? 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.set('trust proxy', true);
app.use(helmet());
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(morgan('dev'));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'saas-external-api' });
});

app.use(apiBasePath, apiSecurityMiddleware);
app.use(`${apiBasePath}/auth`, authRouter);
app.use(`${apiBasePath}/conversations`, conversationsRouter);
app.use(`${apiBasePath}/leads`, leadsRouter);
app.use(`${apiBasePath}/ai`, aiRouter);
app.use(`${apiBasePath}/analytics`, analyticsRouter);
app.use(`${apiBasePath}/settings`, settingsRouter);

app.use((_req, res) => {
  res.status(404).json({ message: 'Route not found.' });
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof ZodError) {
    res.status(400).json({
      message: 'Validation failed.',
      details: error.issues,
    });
    return;
  }

  if (error instanceof Error) {
    if (error.message.includes('Invalid')) {
      res.status(400).json({ message: error.message });
      return;
    }

    res.status(500).json({ message: error.message });
    return;
  }

  res.status(500).json({ message: 'Internal server error.' });
});

app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`saas-external-api listening on http://localhost:${port}${apiBasePath}`);
});
