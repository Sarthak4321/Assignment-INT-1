import express from 'express';
import { requestLogger } from './middlewares/requestLogger.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import { createClassificationRouter } from './routes/classificationRoutes.js';

/**
 * Builds and configures the Express application without binding to a network port.
 * Decoupling app creation from server.listen() enables fast, isolated HTTP integration tests.
 *
 * @param {object} [deps] - Optional dependency overrides passed through to route controllers.
 * @returns {import('express').Express}
 */
export function createApp(deps = {}) {
  const app = express();

  // Disable X-Powered-By header to avoid advertising framework internals.
  app.disable('x-powered-by');

  // Parse JSON payloads with a tight body size limit to guard against oversized payload abuse.
  app.use(express.json({ limit: '16kb' }));

  // Structured HTTP request/response observability middleware.
  app.use(requestLogger);

  // Readiness / liveness probe for load balancers, Docker, and local smoke checks.
  app.get('/health', (_req, res) => {
    res.status(200).json({
      success: true,
      data: {
        status: 'ok',
        uptime_seconds: Math.floor(process.uptime()),
      },
      timestamp: new Date().toISOString(),
    });
  });

  // Versioned API routes.
  app.use('/api/v1', createClassificationRouter(deps));

  // Unmatched routes and centralized error handling must remain last in the middleware chain.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();
export default app;
