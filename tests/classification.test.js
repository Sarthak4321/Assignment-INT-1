import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';

// Set deterministic test environment variables before importing modules that validate boot env.
process.env.NODE_ENV = 'test';
process.env.GEMINI_API_KEY = 'test-api-key-for-unit-tests';

const { validateEnv } = await import('../src/config/env.js');
const { classifyText, normalizeClassificationOutput } = await import(
  '../src/services/classificationService.js'
);
const { createApp } = await import('../src/app.js');

describe('Environment Configuration (src/config/env.js)', () => {
  it('fails fast when GEMINI_API_KEY is missing or empty', () => {
    assert.throws(
      () => validateEnv({ NODE_ENV: 'production', PORT: '3000' }),
      /Invalid environment configuration/
    );

    assert.throws(
      () => validateEnv({ GEMINI_API_KEY: '   ' }),
      /GEMINI_API_KEY/
    );
  });

  it('applies safe defaults when optional env vars are omitted', () => {
    const config = validateEnv({ GEMINI_API_KEY: 'valid-key' });
    assert.equal(config.PORT, 3000);
    assert.equal(config.GEMINI_MODEL, 'gemini-4-hydrogen');
    assert.equal(config.AI_TIMEOUT_MS, 15000);
    assert.equal(config.AI_MAX_RETRIES, 2);
  });
});

describe('Fallback Normalization (normalizeClassificationOutput)', () => {
  it('accepts valid JSON and canonicalizes category casing', () => {
    const result = normalizeClassificationOutput('{"category":"complaint","confidence":0.956}');
    assert.deepEqual(result, { category: 'Complaint', confidence: 0.96 });
  });

  it('strips markdown fences if returned unexpectedly', () => {
    const result = normalizeClassificationOutput('```json\n{"category":"Query","confidence":0.88}\n```');
    assert.deepEqual(result, { category: 'Query', confidence: 0.88 });
  });

  it('maps unknown category predictably to Other with capped fallback confidence', () => {
    const result = normalizeClassificationOutput('{"category":"Spam","confidence":0.99}');
    assert.deepEqual(result, { category: 'Other', confidence: 0.5 });
  });

  it('maps missing or invalid confidence predictably to Other with fallback confidence', () => {
    const missingConf = normalizeClassificationOutput('{"category":"Feedback"}');
    assert.deepEqual(missingConf, { category: 'Other', confidence: 0.5 });

    const outOfRangeConf = normalizeClassificationOutput('{"category":"Feedback","confidence":1.4}');
    assert.deepEqual(outOfRangeConf, { category: 'Other', confidence: 0.5 });
  });

  it('handles malformed JSON gracefully without throwing', () => {
    const result = normalizeClassificationOutput('not valid json');
    assert.deepEqual(result, { category: 'Other', confidence: 0.25 });
  });
});

describe('Classification Service (src/services/classificationService.js)', () => {
  it('measures latency and returns structured data from AI client', async () => {
    const mockAiClient = {
      models: {
        async generateContent() {
          return { text: JSON.stringify({ category: 'Feedback', confidence: 0.91 }) };
        },
      },
    };

    const result = await classifyText('Love the new UI!', {
      aiClient: mockAiClient,
      maxRetries: 0,
    });

    assert.equal(result.original_text, 'Love the new UI!');
    assert.equal(result.category, 'Feedback');
    assert.equal(result.confidence, 0.91);
    assert.equal(typeof result.processing_time_ms, 'number');
    assert.ok(result.processing_time_ms >= 1);
  });

  it('retries transient 429 rate-limit errors and succeeds on subsequent attempt', async () => {
    let attempts = 0;
    const mockAiClient = {
      models: {
        async generateContent() {
          attempts += 1;
          if (attempts === 1) {
            const err = new Error('Rate limited');
            err.status = 429;
            throw err;
          }
          return { text: JSON.stringify({ category: 'Query', confidence: 0.87 }) };
        },
      },
    };

    const result = await classifyText('How do I reset my password?', {
      aiClient: mockAiClient,
      maxRetries: 1,
      timeoutMs: 2000,
    });

    assert.equal(attempts, 2);
    assert.equal(result.category, 'Query');
    assert.equal(result.confidence, 0.87);
  });

  it('throws AIServiceError when AI gateway stays unavailable', async () => {
    const mockAiClient = {
      models: {
        async generateContent() {
          const err = new Error('Service unavailable');
          err.status = 503;
          throw err;
        },
      },
    };

    await assert.rejects(
      () =>
        classifyText('My package never arrived.', {
          aiClient: mockAiClient,
          maxRetries: 0,
          timeoutMs: 2000,
        }),
      (err) => err.code === 'AI_SERVICE_UNAVAILABLE' && err.statusCode === 503
    );
  });
});

describe('HTTP Integration Tests (POST /api/v1/classify)', () => {
  let server;
  let baseUrl;
  let mockBehavior = 'success';

  before(async () => {
    const app = createApp({
      classifyTextFn: async (text) => {
        if (mockBehavior === 'ai_down') {
          const { AIServiceError } = await import('../src/utils/errors.js');
          throw new AIServiceError();
        }
        return {
          original_text: text,
          category: 'Complaint',
          confidence: 0.96,
          processing_time_ms: 42,
        };
      },
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('GET /health returns 200 OK', async () => {
    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.data.status, 'ok');
    assert.ok(res.headers.get('x-request-id'));
  });

  it('POST /api/v1/classify returns 200 with expected response schema', async () => {
    mockBehavior = 'success';
    const res = await fetch(`${baseUrl}/api/v1/classify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'App crashes whenever I export a PDF.' }),
    });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    assert.deepEqual(body.data, {
      original_text: 'App crashes whenever I export a PDF.',
      category: 'Complaint',
      confidence: 0.96,
      processing_time_ms: 42,
    });
    assert.ok(Date.parse(body.timestamp));
  });

  it('rejects empty string, non-string, and >2000 char payloads with 400 VALIDATION_ERROR', async () => {
    const invalidPayloads = [
      { text: '' },
      { text: '    ' },
      { text: 12345 },
      {},
      { text: 'x'.repeat(2001) },
    ];

    for (const payload of invalidPayloads) {
      const res = await fetch(`${baseUrl}/api/v1/classify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json();

      assert.equal(res.status, 400);
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'VALIDATION_ERROR');
      assert.ok(body.error.message.length > 0);
      assert.ok(Date.parse(body.timestamp));
    }
  });

  it('rejects malformed JSON body with 400 VALIDATION_ERROR', async () => {
    const res = await fetch(`${baseUrl}/api/v1/classify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"text": "unclosed',
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
  });

  it('returns 503 AI_SERVICE_UNAVAILABLE when AI service fails', async () => {
    mockBehavior = 'ai_down';
    const res = await fetch(`${baseUrl}/api/v1/classify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Need help with billing.' }),
    });
    const body = await res.json();

    assert.equal(res.status, 503);
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'AI_SERVICE_UNAVAILABLE');
  });
});
