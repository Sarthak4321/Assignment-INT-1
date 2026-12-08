/**
 * Custom operational error hierarchy.
 * Keeping typed domain errors decouples business/validation failures from Express HTTP formatting.
 */
export class AppError extends Error {
  /**
   * @param {string} message - User-safe error description.
   * @param {number} statusCode - HTTP status code.
   * @param {string} code - Machine-readable error identifier.
   */
  constructor(message, statusCode = 500, code = 'INTERNAL_SERVER_ERROR') {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  /**
   * @param {string} message - Human-readable validation failure reason.
   */
  constructor(message) {
    super(message, 400, 'VALIDATION_ERROR');
  }
}

export class AIServiceError extends AppError {
  /**
   * @param {string} message - User-safe AI gateway failure message.
   * @param {number} [statusCode=503] - HTTP status code (503 Service Unavailable by default).
   */
  constructor(message = 'The AI classification service is currently unavailable. Please try again later.', statusCode = 503) {
    super(message, statusCode, 'AI_SERVICE_UNAVAILABLE');
  }
}

export class NotFoundError extends AppError {
  /**
   * @param {string} message - Missing route description.
   */
  constructor(message = 'The requested resource was not found.') {
    super(message, 404, 'NOT_FOUND');
  }
}
