import { z } from 'zod';
import { ValidationError } from '../utils/errors.js';

const MAX_TEXT_LENGTH = 2000;

/**
 * Strict schema for the classification payload.
 * Rejects non-strings (numbers, booleans, null, arrays, objects),
 * empty/whitespace-only strings, and payloads exceeding 2000 characters.
 */
export const classifyBodySchema = z.object({
  text: z
    .string({
      required_error: 'The "text" field is required.',
      invalid_type_error: 'The "text" field must be a string.',
    })
    .max(MAX_TEXT_LENGTH, `The "text" field must not exceed ${MAX_TEXT_LENGTH} characters.`)
    .refine((value) => value.trim().length > 0, {
      message: 'The "text" field cannot be empty or whitespace only.',
    }),
});

/**
 * Express middleware validating incoming classification request payloads.
 * Attaches the validated payload to req.validatedBody on success.
 */
export function validateClassifyRequest(req, _res, next) {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return next(new ValidationError('Request body must be a valid JSON object containing a "text" string.'));
  }

  const result = classifyBodySchema.safeParse(req.body);

  if (!result.success) {
    const firstIssue = result.error.issues[0];
    return next(new ValidationError(firstIssue?.message || 'Invalid request payload.'));
  }

  req.validatedBody = result.data;
  return next();
}
