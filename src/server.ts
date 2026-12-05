import { bootstrap, sanitizeBootstrapError } from './bootstrap/startup.js';
import { shutdown } from './bootstrap/shutdown.js';
import { logger } from './core/logger/index.js';

bootstrap()
  .then(() => {
    process.on('SIGTERM', () => {
      void shutdown('SIGTERM');
    });
    process.on('SIGINT', () => {
      void shutdown('SIGINT');
    });
    process.on('uncaughtException', (err: unknown) => {
      logger.fatal({ err: sanitizeBootstrapError(err) }, 'Uncaught exception');
      void shutdown('uncaughtException');
    });
    process.on('unhandledRejection', (reason: unknown) => {
      logger.fatal({ reason: sanitizeBootstrapError(reason) }, 'Unhandled rejection');
      void shutdown('unhandledRejection');
    });
  })
  .catch((err: unknown) => {
    logger.fatal({ err: sanitizeBootstrapError(err) }, 'Bootstrap failed');
    process.exit(1);
  });
