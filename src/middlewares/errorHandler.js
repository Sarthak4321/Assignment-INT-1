import { AppError, NotFoundError } from '../utils/errors.js';

/**
 * Catch-all middleware for unmatched routes.
 */
export function notFoundHandler(req, _res, next) {
  next(new NotFoundError(`Route ${req.method} ${req.originalUrl} does not exist.`));
}

/**
 * Centralized Express error handler.
 * Normalizes validation errors, malformed JSON bodies, AI gateway failures, and unexpected crashes
 * into a consistent JSON error envelope without leaking internal stack traces to clients.
 */
export function errorHandler(err, req, res, _next) {
  let statusCode = 500;
  let code = 'INTERNAL_SERVER_ERROR';
  let message = 'An unexpected internal error occurred.';

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
  } else if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    // Express json() throws a SyntaxError for malformed JSON payloads.
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Malformed JSON payload. Please verify your request syntax.';
  } else if (err?.type === 'entity.too.large') {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    message = 'Request payload is too large.';
  }

  // Log unexpected server errors and upstream AI outages for observability.
  if (statusCode >= 500) {
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        request_id: req.requestId || null,
        level: 'error',
        code,
        message: err?.message || message,
        stack: process.env.NODE_ENV === 'production' ? undefined : err?.stack,
      })
    );
  }

  res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
    },
    timestamp: new Date().toISOString(),
  });
}
