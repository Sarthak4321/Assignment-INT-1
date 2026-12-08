import { GoogleGenAI } from '@google/genai';
import { env } from './env.js';

/**
 * Singleton Google GenAI SDK client configured with validated credentials.
 * Keeping SDK instantiation in src/config/ prevents leaking client setup into services or controllers.
 */
export const aiClient = new GoogleGenAI({
  apiKey: env.GEMINI_API_KEY,
});

export const AI_CONFIG = Object.freeze({
  model: env.GEMINI_MODEL,
  timeoutMs: env.AI_TIMEOUT_MS,
  maxRetries: env.AI_MAX_RETRIES,
});
