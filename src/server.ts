import { bootstrap, sanitizeBootstrapError } from './bootstrap/startup.js';
import { shutdown } from './bootstrap/shutdown.js';
import { logger } from './core/logger/index.js';
import { startRetentionWorker, stopRetentionWorker } from './modules/notifications/index.js';
import {
  startAttachmentsCleanupWorker,
  stopAttachmentsCleanupWorker,
} from './modules/attachments/index.js';

import { startPiraeWorker, stopPiraeWorker } from './modules/risks/risk.worker.js';
import {
  startRiskRetentionWorker,
  stopRiskRetentionWorker,
} from './modules/risks/risk.retention.js';

bootstrap()
  .then(async () => {
    // Package F: retention worker is non-fatal. If BullMQ connection fails,
    // log + continue serving HTTP. Retention will retry on next process restart.
    try {
      startRetentionWorker();
    } catch (err: unknown) {
      logger.warn({ err }, 'Failed to start retention worker (non-fatal, HTTP server continues)');
    }

    // Phase 13-C: risk_assessments retention worker (non-fatal, Resolved-only >= 12 months)
    try {
      startRiskRetentionWorker();
    } catch (err: unknown) {
      logger.warn(
        { err },
        'Failed to start risk retention worker (non-fatal, HTTP server continues)',
      );
    }

    // Package F: attachments cleanup workers (non-fatal, like retention)
    try {
      startAttachmentsCleanupWorker();
    } catch (err: unknown) {
      logger.warn(
        { err },
        'Failed to start attachments cleanup workers (non-fatal, HTTP server continues)',
      );
    }

    // Phase 12-B: PIRAE evaluation worker + daily cron fan-out (non-fatal)
    try {
      await startPiraeWorker();
    } catch (err: unknown) {
      logger.warn({ err }, 'PIRAE worker failed to start (non-fatal)');
    }

    process.on('SIGTERM', () => {
      void (async () => {
        await stopPiraeWorker();
        await stopAttachmentsCleanupWorker();
        await stopRiskRetentionWorker();
        await stopRetentionWorker();
        await shutdown('SIGTERM');
      })();
    });
    process.on('SIGINT', () => {
      void (async () => {
        await stopPiraeWorker();
        await stopAttachmentsCleanupWorker();
        await stopRiskRetentionWorker();
        await stopRetentionWorker();
        await shutdown('SIGINT');
      })();
    });
    process.on('uncaughtException', (err: unknown) => {
      logger.fatal({ err: sanitizeBootstrapError(err) }, 'Uncaught exception');
      void (async () => {
        await stopPiraeWorker();
        await stopAttachmentsCleanupWorker();
        await stopRiskRetentionWorker();
        await stopRetentionWorker();
        await shutdown('uncaughtException');
      })();
    });
    process.on('unhandledRejection', (reason: unknown) => {
      logger.fatal({ reason: sanitizeBootstrapError(reason) }, 'Unhandled rejection');
      void (async () => {
        await stopPiraeWorker();
        await stopAttachmentsCleanupWorker();
        await stopRiskRetentionWorker();
        await stopRetentionWorker();
        await shutdown('unhandledRejection');
      })();
    });
  })
  .catch((err: unknown) => {
    logger.fatal({ err: sanitizeBootstrapError(err) }, 'Bootstrap failed');
    process.exit(1);
  });
