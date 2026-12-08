import crypto from 'node:crypto';

/**
 * Lightweight structured HTTP request logger middleware.
 * Assigns a correlation request ID and logs status and response time once the response completes.
 */
export function requestLogger(req, res, next) {
  const startTime = performance.now();
  const requestId = req.headers['x-request-id'] || crypto.randomUUID();

  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  res.on('finish', () => {
    const durationMs = Math.round(performance.now() - startTime);
    const logLine = JSON.stringify({
      timestamp: new Date().toISOString(),
      request_id: requestId,
      method: req.method,
      path: req.originalUrl,
      status: res.statusCode,
      duration_ms: durationMs,
    });
    console.log(logLine);
  });

  next();
}
