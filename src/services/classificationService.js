import { Type } from '@google/genai';
import { aiClient as defaultAiClient, AI_CONFIG } from '../config/ai.js';
import { AIServiceError } from '../utils/errors.js';

export const ALLOWED_CATEGORIES = Object.freeze(['Complaint', 'Query', 'Feedback', 'Other']);

const CATEGORY_LOOKUP = new Map(
  ALLOWED_CATEGORIES.map((category) => [category.toLowerCase(), category])
);

const DEFAULT_FALLBACK_CONFIDENCE = 0.5;
const UNPARSEABLE_FALLBACK_CONFIDENCE = 0.25;

/**
 * Gemini structured output schema enforcing a strict JSON object without markdown wrappers.
 */
const CLASSIFICATION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    category: {
      type: Type.STRING,
      enum: ALLOWED_CATEGORIES,
      description: 'Best matching category: Complaint, Query, Feedback, or Other.',
    },
    confidence: {
      type: Type.NUMBER,
      description: 'Calibrated confidence score strictly between 0 and 10.',
    },
  },
  required: ['category', 'confidence'],
};

/**
 * System prompt defining clear classification boundaries and tie-breaking rules
 * so the model behaves deterministically across ambiguous customer messages.
 */
export const CLASSIFICATION_SYSTEM_INSTRUCTION = `You are a deterministic customer-message classification engine.
Classify the user's text into exactly ONE of these four categories:
1. "Complaint": Dissatisfaction, bug reports, billing errors, broken features, delays, or service failures.
2. "Query": Questions seeking information, pricing, how-to guidance, account status, or clarification without expressing frustration.
3. "Feedback": Praise, feature suggestions, product reviews, or constructive opinions about an experience.
4. "Other": Greetings, off-topic chatter, spam, gibberish, or ambiguous messages that do not fit the three categories above.

Tie-breaking rules:
- If a message asks a question while expressing frustration about a failure or delay, classify it as "Complaint".
- If a message contains both praise and a concrete improvement idea without anger, classify it as "Feedback".
- Output strictly valid JSON matching the schema with a calibrated confidence score between 0 and 10.`;

/**
 * Determines whether an upstream AI SDK or network error is transient and safe to retry.
 * Authentication/configuration errors (401/403) and malformed requests (400) fail immediately.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
function isRetryableAIError(error) {
  const status = error?.status ?? error?.statusCode ?? error?.code;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }

  const networkCodes = new Set(['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED']);
  if (typeof error?.code === 'string' && networkCodes.has(error.code)) {
    return true;
  }

  if (error?.name === 'AbortError' || /timeout|timed out|rate limit|temporarily unavailable/i.test(error?.message || '')) {
    return true;
  }

  return false;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes an AI call with per-attempt timeout enforcement and bounded exponential backoff.
 *
 * @param {(signal: AbortSignal) => Promise<unknown>} operation
 * @param {{ timeoutMs: number, maxRetries: number }} options
 */
async function executeWithTimeoutAndRetry(operation, { timeoutMs, maxRetries }) {
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    let timeoutId;

    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        const timeoutErr = new Error(`AI request timed out after ${timeoutMs}ms`);
        timeoutErr.name = 'AbortError';
        controller.abort(timeoutErr);
        reject(timeoutErr);
      }, timeoutMs);
    });

    try {
      const result = await Promise.race([operation(controller.signal), timeoutPromise]);
      clearTimeout(timeoutId);
      return result;
    } catch (error) {
      clearTimeout(timeoutId);
      lastError = error;

      const hasRetriesLeft = attempt < maxRetries;
      if (!hasRetriesLeft || !isRetryableAIError(error)) {
        break;
      }

      // Exponential backoff: 250ms, 500ms, 1000ms...
      const backoffMs = 250 * 2 ** attempt;
      await sleep(backoffMs);
    }
  }

  throw new AIServiceError(
    'Unable to classify text because the AI provider is temporarily unavailable or timed out.'
  );
}

/**
 * Safely parses AI output and enforces deterministic fallback rules:
 * If the AI returns an unknown category, missing/invalid confidence, or malformed JSON,
 * predictably maps the result to "Other" with a deterministic fallback confidence score.
 *
 * @param {string | undefined | null} rawText
 * @returns {{ category: string, confidence: number }}
 */
export function normalizeClassificationOutput(rawText) {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return {
      category: 'Other',
      confidence: UNPARSEABLE_FALLBACK_CONFIDENCE,
    };
  }

  // Strip accidental markdown fences if a model ignores MIME constraints.
  const sanitized = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(sanitized);
  } catch {
    return {
      category: 'Other',
      confidence: UNPARSEABLE_FALLBACK_CONFIDENCE,
    };
  }

  const rawCategory = typeof parsed?.category === 'string' ? parsed.category.trim().toLowerCase() : '';
  const canonicalCategory = CATEGORY_LOOKUP.get(rawCategory);

  const rawConfidence = parsed?.confidence;
  const hasValidConfidence =
    typeof rawConfidence === 'number' &&
    Number.isFinite(rawConfidence) &&
    rawConfidence >= 0 &&
    rawConfidence <= 10;

  // Deterministic fallback rule: unknown category OR missing/invalid confidence -> "Other" + fallback confidence.
  if (!canonicalCategory || !hasValidConfidence) {
    const fallbackConfidence = hasValidConfidence
      ? Number(Math.min(rawConfidence, DEFAULT_FALLBACK_CONFIDENCE).toFixed(2))
      : DEFAULT_FALLBACK_CONFIDENCE;

    return {
      category: 'Other',
      confidence: fallbackConfidence,
    };
  }

  return {
    category: canonicalCategory,
    confidence: Number(rawConfidence.toFixed(2)),
  };
}

/**
 * Classifies input text using Google Gemini with structured JSON output.
 * Pure service function with zero Express (req/res) coupling.
 *
 * @param {string} text - Validated user input text.
 * @param {object} [deps] - Optional dependency overrides for isolated unit/integration testing.
 * @param {object} [deps.aiClient]
 * @param {string} [deps.model]
 * @param {number} [deps.timeoutMs]
 * @param {number} [deps.maxRetries]
 * @returns {Promise<{ original_text: string, category: string, confidence: number, processing_time_ms: number }>}
 */
export async function classifyText(text, deps = {}) {
  const aiClient = deps.aiClient ?? defaultAiClient;
  const model = deps.model ?? AI_CONFIG.model;
  const timeoutMs = deps.timeoutMs ?? AI_CONFIG.timeoutMs;
  const maxRetries = deps.maxRetries ?? AI_CONFIG.maxRetries;

  const startTime = performance.now();

  const response = await executeWithTimeoutAndRetry(
    (abortSignal) =>
      aiClient.models.generateContent({
        model,
        contents: `Classify the following customer text:\n"""\n${text}\n"""`,
        config: {
          systemInstruction: CLASSIFICATION_SYSTEM_INSTRUCTION,
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: CLASSIFICATION_RESPONSE_SCHEMA,
          abortSignal,
        },
      }),
    { timeoutMs, maxRetries }
  );

  const latencyMs = Math.max(1, Math.round(performance.now() - startTime));
  const { category, confidence } = normalizeClassificationOutput(response?.text);

  return {
    original_text: text,
    category,
    confidence,
    processing_time_ms: latencyMs,
  };
}
