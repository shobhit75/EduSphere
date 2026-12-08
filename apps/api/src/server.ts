import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';

const app = express();
const port = Number(process.env.API_PORT ?? 4000);
const webOrigin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

app.disable('x-powered-by');
app.use(helmet());
app.use(cors({ origin: webOrigin }));
app.use(express.json({ limit: '1mb' }));
app.use(pinoHttp());

app.get('/api/v1/health', (_request, response) => {
  response.status(200).json({
    service: 'edusphere-api',
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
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
      console.error('Graceful shutdown failed.', error);
      process.exit(1);
    }
    process.exit(0);
  });
  setTimeout(() => {
    console.error('Shutdown timed out; forcing exit.');
    process.exit(1);
  }, 10000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
