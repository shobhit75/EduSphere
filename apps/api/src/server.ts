import { closeDatabase } from '@edusphere/database/client';
import { app } from './app.js';

const port = Number(process.env.API_PORT ?? 4000);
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
