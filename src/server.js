import { env } from './config/env.js';
import app from './app.js';

const server = app.listen(env.PORT, () => {
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'info',
      message: `AI Text Classification API listening on port ${env.PORT}`,
      environment: env.NODE_ENV,
      model: env.GEMINI_MODEL,
    })
  );
});

/**
 * Graceful shutdown handler to drain in-flight HTTP requests before exiting.
 *
 * @param {string} signal
 */
function shutdown(signal) {
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'info',
      message: `Received ${signal}. Closing HTTP server gracefully...`,
    })
  );

  server.close((err) => {
    if (err) {
      console.error('Error during HTTP server shutdown:', err);
      process.exit(1);
    }
    process.exit(0);
  });

  // Force exit if connections fail to drain within 10 seconds.
  setTimeout(() => {
    console.error('Forced shutdown after 10s timeout.');
    process.exit(1);
  }, 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
