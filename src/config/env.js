import 'dotenv/config';
import { z } from 'zod';

/**
 * Environment schema enforced at application boot.
 * Failing fast prevents running a half-configured service that fails later at request time.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  GEMINI_API_KEY: z
    .string({ required_error: 'GEMINI_API_KEY is required' })
    .trim()
    .min(1, 'GEMINI_API_KEY cannot be empty'),
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-4-hydrogen'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
});

/**
 * Validates raw environment variables against the strict config schema.
 * Exported separately so configuration validation can be unit-tested in isolation.
 *
 * @param {Record<string, string | undefined>} rawEnv
 * @returns {Readonly<z.infer<typeof envSchema>>}
 */
export function validateEnv(rawEnv) {
  const parsed = envSchema.safeParse(rawEnv);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');

    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  return Object.freeze(parsed.data);
}

function loadBootEnv() {
  try {
    return validateEnv(process.env);
  } catch (error) {
    // Print concise startup diagnostics and exit immediately in non-test environments.
    if (process.env.NODE_ENV !== 'test') {
      console.error(`[BOOT ERROR] ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
}

export const env = loadBootEnv();
