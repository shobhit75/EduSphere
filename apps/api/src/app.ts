import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { createRequire } from 'node:module';
import { sql } from 'drizzle-orm';
import { db } from '@edusphere/database/client';
import { authRouter } from './auth/router.js';
import { oidcRouter } from './auth/oidc-router.js';
import { coursesRouter } from './courses/router.js';
import { learningRouter } from './learning/router.js';
import { assessmentsRouter } from './assessments/router.js';
import { certificatesRouter } from './certificates/router.js';

const require = createRequire(import.meta.url);
const pinoHttp = require('pino-http') as () => express.RequestHandler;

export const app = express();
const webOrigin = new URL(process.env.WEB_ORIGIN ?? 'http://localhost:3000').origin;

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: webOrigin, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(pinoHttp());

app.get('/api/v1/health/live', (_request, response) => {
  response.status(200).json({ service: 'edusphere-api', status: 'alive' });
});
app.get('/api/v1/health/ready', async (_request, response) => {
  try {
    await db.execute(sql`SELECT 1`);
    response.status(200).json({ service: 'edusphere-api', status: 'ready', dependencies: { postgres: 'ready' }, timestamp: new Date().toISOString() });
  } catch {
    response.status(503).json({ service: 'edusphere-api', status: 'not_ready', dependencies: { postgres: 'unavailable' } });
  }
});
app.get('/api/v1/health', async (_request, response) => {
  try {
    await db.execute(sql`SELECT 1`);
    response.status(200).json({ service: 'edusphere-api', status: 'ok', timestamp: new Date().toISOString() });
  } catch {
    response.status(503).json({ service: 'edusphere-api', status: 'degraded', message: 'The database dependency is currently unavailable.' });
  }
});

app.use('/api/v1/auth', oidcRouter);
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/courses', coursesRouter);
app.use('/api/v1/learning', learningRouter);
app.use('/api/v1/assessments', assessmentsRouter);
app.use('/api/v1/certificates', certificatesRouter);

app.use((_request, response) => {
  response.status(404).json({ error: { code: 'NOT_FOUND', message: 'The requested API resource was not found.' } });
});
app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled API error:', error);
  if (response.headersSent) return;
  response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected API error occurred.' } });
});
