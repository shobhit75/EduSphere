import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { createRequire } from 'node:module';
import { sql } from 'drizzle-orm';
import { closeDatabase, db } from '@edusphere/database/client';

const require = createRequire(import.meta.url);
const pinoHttp = require('pino-http') as () => express.RequestHandler;

const app = express();
const port = Number(process.env.API_PORT ?? 4000);
const webOrigin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: webOrigin }));
app.use(express.json({ limit: '1mb' }));
app.use(pinoHttp());

app.get('/api/v1/health/live', (_request, response) => {
  response.status(200).json({ service: 'edusphere-api', status: 'alive' });
});

app.get('/api/v1/health/ready', async (_request, response) => {
  try {
    await db.execute(sql`SELECT 1`);
    response.status(200).json({
      service: 'edusphere-api',
      status: 'ready',
      dependencies: { postgres: 'ready' },
      timestamp: new Date().toISOString(),
    });
  } catch {
    response.status(503).json({
      service: 'edusphere-api',
      status: 'not_ready',
      dependencies: { postgres: 'unavailable' },
    });
  }
});

app.get('/api/v1/health', async (_request, response) => {
  try {
    await db.execute(sql`SELECT 1`);
    response.status(200).json({
      service: 'edusphere-api',
      status: 'ok',
      timestamp: new Date().toISOString(),
    });
  } catch {
    response.status(503).json({
      service: 'edusphere-api',
      status: 'degraded',
      message: 'The database dependency is currently unavailable.',
    });
  }
});

app.use((_request, response) => {
  response.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'The requested API resource was not found.',
    },
  });
});

const server = app.listen(port, () => {
  console.log('EduSphere API listening on port ' + port);
});

const shutdown = (signal: string) => {
  console.log('Received ' + signal + '; shutting down gracefully.');
  server.close((error) => {
    if (error) {
      console.error('HTTP server shutdown failed.', error);
      process.exitCode = 1;
    }
    void closeDatabase()
      .catch((databaseError: unknown) => {
        console.error('Database pool shutdown failed.', databaseError);
        process.exitCode = 1;
      })
      .finally(() => process.exit());
  });
  setTimeout(() => {
    console.error('Shutdown timed out; forcing exit.');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
