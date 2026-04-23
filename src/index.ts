import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import { authRouter } from './auth/routes.js';
import { conversationsRouter } from './conversations/routes.js';
import { leadsRouter } from './leads/routes.js';
import { aiRouter } from './ai/routes.js';
import { analyticsRouter } from './analytics/routes.js';
import { settingsRouter } from './settings/routes.js';
import { apiSecurityMiddleware } from './security.js';

const port = Number(process.env.PORT ?? 3100);
const normalizeBasePath = (rawBasePath: string | undefined) => {
  const trimmed = rawBasePath?.trim();

  if (!trimmed) {
    return '/api';
  }

  const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const withoutTrailingSlash = withLeadingSlash.replace(/\/+$/, '');

  return withoutTrailingSlash.length > 0 ? withoutTrailingSlash : '/';
};

const joinRoutePath = (basePath: string, routeSegment: string) => {
  return basePath === '/' ? `/${routeSegment}` : `${basePath}/${routeSegment}`;
};

const getMountedBasePaths = (configuredBasePath: string) => {
  const paths = new Set<string>([configuredBasePath]);

  // Keep backwards compatibility for clients that accidentally duplicate /api.
  if (configuredBasePath === '/api') {
    // Allow clients that call /auth/* without the /api prefix.
    paths.add('/');
    paths.add('/api/api');
  }

  // Support both /auth/* and /api/* when API is configured at root.
  if (configuredBasePath === '/') {
    paths.add('/api');
  }

  return [...paths];
};

const apiBasePath = normalizeBasePath(process.env.API_BASE_PATH);
const allowedOrigins = (process.env.WEB_ORIGIN ?? 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

export const createApp = () => {
  const app = express();
  const mountedBasePaths = getMountedBasePaths(apiBasePath);

  app.set('trust proxy', true);
  app.use(helmet());
  app.use(cors({ origin: allowedOrigins, credentials: true }));
  app.use(morgan('dev'));
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'saas-external-api' });
  });

  mountedBasePaths.forEach((mountedBasePath) => {
    app.use(mountedBasePath, apiSecurityMiddleware);
    app.use(joinRoutePath(mountedBasePath, 'auth'), authRouter);
    app.use(joinRoutePath(mountedBasePath, 'conversations'), conversationsRouter);
    app.use(joinRoutePath(mountedBasePath, 'leads'), leadsRouter);
    app.use(joinRoutePath(mountedBasePath, 'ai'), aiRouter);
    app.use(joinRoutePath(mountedBasePath, 'analytics'), analyticsRouter);
    app.use(joinRoutePath(mountedBasePath, 'settings'), settingsRouter);
  });

  app.use((_req, res) => {
    res.status(404).json({ message: 'Route not found.' });
  });

  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof ZodError) {
      res.status(400).json({
        message: error.issues.map((issue) => issue.message),
        error: 'Validation failed.',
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

  return app;
};

const isEntrypoint = process.argv[1]
  ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  : false;

if (isEntrypoint) {
  const app = createApp();
  app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`saas-external-api listening on http://localhost:${port}${apiBasePath}`);
  });
}
