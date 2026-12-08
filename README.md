# AI-Assisted Text Classification API

A production-structured **Node.js (ES Modules)** and **Express.js** backend service powered by Google's **`@google/genai`** SDK. It classifies incoming customer text into **`Complaint`**, **`Query`**, **`Feedback`**, or **`Other`** with a calibrated confidence score and latency telemetry.

Designed with strict layered separation of concerns, fail-fast configuration validation, schema-enforced LLM structured outputs, deterministic fallbacks, and zero-dependency automated testing.

---

## Table of Contents

- [Key Engineering Highlights](#key-engineering-highlights)
- [Quick Start (Run in 60 Seconds)](#quick-start-run-in-60-seconds)
- [Architecture & Layer Responsibilities](#architecture--layer-responsibilities)
- [Prompt Engineering & Resiliency](#prompt-engineering--resiliency)
- [API Reference](#api-reference)
- [Testing with `curl` & PowerShell](#testing-with-curl--powershell)
- [Testing with Postman](#testing-with-postman)
- [Environment Variables Reference](#environment-variables-reference)
- [Project Structure](#project-structure)

---

## Key Engineering Highlights

- **Strict Layered Architecture:** HTTP handling (`controllers`), business/AI logic (`services`), payload validation (`validators`), and config (`config`) are strictly decoupled—`classificationService.js` has zero Express (`req`/`res`) dependencies.
- **Fail-Fast Boot Validation:** `src/config/env.js` validates environment variables with **Zod** on startup and refuses to boot with a clear diagnostic if `GEMINI_API_KEY` is missing.
- **Schema-Enforced AI Outputs:** Uses Gemini's native `responseMimeType: "application/json"` + `responseSchema` (`Type.OBJECT` + `enum`) to eliminate markdown code-fence hallucinations.
- **Deterministic Fallbacks:** Unknown categories, missing/out-of-range confidence scores, or unparseable responses predictably resolve to `"Other"` with deterministic fallback confidence scores.
- **Gateway Resiliency:** Per-attempt `AbortController` timeouts (`AI_TIMEOUT_MS`) combined with exponential backoff retries (`AI_MAX_RETRIES`) for transient `429` / `5xx` / network errors.
- **Zero-Dependency Test Suite:** Unit and HTTP integration tests written with Node's native `node:test` runner (`npm test`) using dependency injection.

---

## Quick Start (Run in 60 Seconds)

### Prerequisites
- **Node.js 20+** (verified on Node v22+)
- A **Google Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey)

### 1. Clone & Install

```bash
git clone <your-repository-url>
cd Asignment-INT
npm install
```

### 2. Configure `.env`

Copy the safe template [.env.example](./.env.example) to `.env` (which is gitignored) and insert your real `GEMINI_API_KEY`:

**macOS / Linux / Git Bash:**
```bash
cp .env.example .env
```

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
```

Open `.env` and replace `your_gemini_api_key_here` with your key:

```env
NODE_ENV=development
PORT=3000
GEMINI_API_KEY=your_actual_gemini_api_key
GEMINI_MODEL=gemini-4-hydrogen
AI_TIMEOUT_MS=15000
AI_MAX_RETRIES=2
```

> **Security Note:** Never commit `.env` or place real keys inside `.env.example`. `.gitignore` excludes `.env` automatically.

### 3. Run Automated Tests (Optional — No API Quota Used)

```bash
npm test
```

Runs 4 suites (15 tests) verifying env fail-fast validation, fallback normalization, retry/error handling, and full HTTP endpoints against a mocked AI client.

### 4. Start the Server

```bash
# Development (auto-reloads on file changes via node --watch)
npm run dev

# Production
npm start
```

The server listens on `http://localhost:3000` by default.

---

## Architecture & Layer Responsibilities

```text
  HTTP Client / Postman
           │
           │  POST /api/v1/classify  { "text": "..." }
           ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │ src/server.js                                                       │
  │   • Boots HTTP listener using validated config (src/config/env.js)  │
  │   • Handles graceful shutdown on SIGINT / SIGTERM                   │
  └────────────────────────────────┬────────────────────────────────────┘
                                   │
                                   ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │ src/app.js                                                          │
  │   • express.json({ limit: '16kb' })                                 │
  │   • requestLogger  ──► assigns X-Request-Id & logs latency JSON     │
  │   • GET /health    ──► liveness/readiness probe                     │
  │   • /api/v1        ──► classificationRoutes                         │
  │   • notFoundHandler ──► errorHandler (standardized JSON errors)     │
  └────────────────────────────────┬────────────────────────────────────┘
                                   │
                                   ▼
  ┌─────────────────────────────────────────────────────────────────────┐
  │ src/routes/classificationRoutes.js                                  │
  │   POST /classify  ──► validateClassifyRequest ──► handleClassify    │
  └──────────────┬────────────────────────────────────┬─────────────────┘
                 │                                    │
                 ▼                                    ▼
  ┌──────────────────────────────┐     ┌────────────────────────────────┐
  │ src/validators/              │     │ src/controllers/               │
  │   classifyValidator.js       │     │   classificationController.js  │
  │   • Zod strict body check    │     │   • Pure HTTP boundary         │
  │   • Rejects non-strings,     │     │   • Formats 200 JSON envelope  │
  │     empty/spaces, >2000 chars│     │   • Delegates errors to next() │
  └──────────────────────────────┘     └──────────────┬─────────────────┘
                                                      │
                                                      ▼
                                       ┌────────────────────────────────┐
                                       │ src/services/                  │
                                       │   classificationService.js     │
                                       │   • Zero Express dependencies  │
                                       │   • Measures processing_time_ms│
                                       │   • Timeout + retry backoff    │
                                       │   • Deterministic fallback     │
                                       └──────────────┬─────────────────┘
                                                      │
                                                      ▼
                                       ┌────────────────────────────────┐
                                       │ src/config/ai.js               │
                                       │   • Singleton GoogleGenAI SDK  │
                                       │   • JSON schema enforcement    │
                                       └────────────────────────────────┘
```

| Layer | File | Responsibility | Forbidden |
| :--- | :--- | :--- | :--- |
| **Config** | `src/config/env.js`, `src/config/ai.js` | Validate env vars at boot; instantiate Gemini client | HTTP handling or prompt logic |
| **Routes** | `src/routes/classificationRoutes.js` | Map endpoints to validator + controller chains | Business logic or direct `res.json()` |
| **Validators** | `src/validators/classifyValidator.js` | Enforce request payload types, length, and presence | Calling AI or formatting `200` data |
| **Controllers** | `src/controllers/classificationController.js` | Extract validated input, call service, format `200` JSON | Prompting, parsing AI output, or retries |
| **Services** | `src/services/classificationService.js` | Prompt Gemini, measure latency, retry, apply fallbacks | Importing Express (`req`/`res`/`next`) |
| **Middlewares** | `src/middlewares/requestLogger.js`, `errorHandler.js` | Request correlation/logging and centralized error formatting | Business/domain rules |

---

## Prompt Engineering & Resiliency

### Why the Prompt Is Structured This Way

1. **Native JSON Schema Enforcement (`responseMimeType` + `responseSchema`):**
   Asking an LLM in plain English to *"return JSON only"* still risks markdown fences (` ```json `) or conversational preambles. Enforcing `responseMimeType: "application/json"` with `responseSchema` (`Type.OBJECT`, `enum: ['Complaint', 'Query', 'Feedback', 'Other']`) guarantees machine-parseable output at the API level.
2. **Explicit Category Definitions & Tie-Breaking Rules:**
   Real customer messages often blur categories (e.g., *"Why was I charged twice?!"* is phrased as a question but is clearly a `Complaint`). `CLASSIFICATION_SYSTEM_INSTRUCTION` defines mutually exclusive boundaries and explicit tie-breakers:
   - Frustrated questions about failures, bugs, or billing errors -> **`Complaint`**
   - Neutral questions about pricing, how-to, or account status -> **`Query`**
   - Praise or constructive improvement suggestions -> **`Feedback`**
   - Greetings, spam, gibberish, or off-topic text -> **`Other`**
3. **Low Temperature (`0.1`):**
   Classification requires consistency over creativity. Low temperature minimizes label drift on repeated inputs.
4. **Prompt Injection Isolation:**
   System rules live strictly inside `systemInstruction`, while untrusted user text is wrapped in triple-quoted delimiters inside `contents`.

### Deterministic Fallback & Error Rules

| Scenario | Behavior | Output / HTTP Status |
| :--- | :--- | :--- |
| Valid category & confidence in `[0, 1]` | Canonicalizes casing & rounds confidence to 2 decimals | `200 OK` with model label & confidence |
| Unknown category returned by AI | Mapped predictably to `"Other"`; confidence capped at `0.5` | `200 OK` (`category: "Other"`) |
| Missing or out-of-range confidence | Mapped predictably to `"Other"` with `0.5` confidence | `200 OK` (`category: "Other"`, `confidence: 0.5`) |
| Empty or unparseable AI response | Mapped predictably to `"Other"` with `0.25` confidence | `200 OK` (`category: "Other"`, `confidence: 0.25`) |
| Invalid request payload | Rejected before calling Gemini | `400 VALIDATION_ERROR` |
| Transient `429` / `5xx` / timeout | Retried up to `AI_MAX_RETRIES` with exponential backoff (`250ms * 2^attempt`) | `200 OK` on recovery, else `503 AI_SERVICE_UNAVAILABLE` |

---

## API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Service health & uptime check |
| `POST` | `/api/v1/classify` | Classify input text into `Complaint`, `Query`, `Feedback`, or `Other` |

### `POST /api/v1/classify` Request Body

| Field | Type | Constraints |
| :--- | :--- | :--- |
| `text` | `string` | Required, non-empty after trimming whitespace, max `2000` characters |

### Success Response (`200 OK`)

```json
{
  "success": true,
  "data": {
    "original_text": "I was charged twice for my subscription this month and nobody has replied to my support ticket for three days!",
    "category": "Complaint",
    "confidence": 0.96,
    "processing_time_ms": 412
  },
  "timestamp": "2026-12-08T15:00:00.000Z"
}
```

### Error Response (`400` / `404` / `503` / `500`)

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The \"text\" field cannot be empty or whitespace only."
  },
  "timestamp": "2026-12-08T15:00:00.000Z"
}
```

| HTTP Status | Error `code` | Trigger |
| :--- | :--- | :--- |
| `400` | `VALIDATION_ERROR` | Missing/non-string `text`, empty/whitespace, `> 2000` chars, or malformed JSON |
| `404` | `NOT_FOUND` | Unknown route path |
| `503` | `AI_SERVICE_UNAVAILABLE` | Gemini timeout, rate-limit exhaustion, auth failure, or network outage |
| `500` | `INTERNAL_SERVER_ERROR` | Unexpected unhandled exception |

---

## Testing with `curl` & PowerShell

> Make sure `npm run dev` is running in another terminal first.

### Health Check

```bash
curl -s http://localhost:3000/health
```

### All 4 Categories (`curl` — macOS / Linux / Git Bash)

```bash
# 1. Complaint
curl -s -X POST http://localhost:3000/api/v1/classify \
  -H "Content-Type: application/json" \
  -d '{"text": "I was charged twice for my subscription this month and nobody has replied to my support ticket for three days!"}'

# 2. Query
curl -s -X POST http://localhost:3000/api/v1/classify \
  -H "Content-Type: application/json" \
  -d '{"text": "Do you offer annual billing discounts for teams of 20 or more users?"}'

# 3. Feedback
curl -s -X POST http://localhost:3000/api/v1/classify \
  -H "Content-Type: application/json" \
  -d '{"text": "The new dark mode dashboard looks super clean! Adding keyboard shortcuts for navigation would make it even better."}'

# 4. Other
curl -s -X POST http://localhost:3000/api/v1/classify \
  -H "Content-Type: application/json" \
  -d '{"text": "Hello there, happy Tuesday!"}'
```

### Windows PowerShell Equivalent

```powershell
Invoke-RestMethod -Uri "http://localhost:3000/api/v1/classify" `
  -Method Post `
  -ContentType "application/json" `
  -Body '{"text":"I was charged twice for my subscription this month!"}' | ConvertTo-Json -Depth 5
```

### Validation Failure Cases (`400 Bad Request`)

```bash
# Empty / whitespace-only string
curl -s -X POST http://localhost:3000/api/v1/classify \
  -H "Content-Type: application/json" \
  -d '{"text": "   "}'

# Non-string input (number)
curl -s -X POST http://localhost:3000/api/v1/classify \
  -H "Content-Type: application/json" \
  -d '{"text": 12345}'

# Payload exceeding 2000 characters
node -e "console.log(JSON.stringify({ text: 'a'.repeat(2001) }))" | \
  curl -s -X POST http://localhost:3000/api/v1/classify \
  -H "Content-Type: application/json" \
  -d @-
```

---

## Testing with Postman

A ready-to-run Postman v2.1 collection is included at [`postman_collection.json`](./postman_collection.json) with automated `pm.test(...)` assertions for status codes, response envelopes, confidence bounds (`0..1`), and latency tracking.

1. Open **Postman** and click **Import** (top-left).
2. Select [`postman_collection.json`](./postman_collection.json) from the project root.
3. Ensure your server is running (`npm run dev`).
4. Open **AI-Assisted Text Classification API** (uses `{{baseUrl}}` = `http://localhost:3000` by default).
5. Click **Run** (Collection Runner) to execute all **8 pre-configured requests**:
   - `Health Check`
   - `Classify - Complaint`
   - `Classify - Query`
   - `Classify - Feedback`
   - `Classify - Other`
   - `Validation Error - Empty String`
   - `Validation Error - Non-String Input`
   - `Validation Error - Exceeds 2000 Characters`

---

## Environment Variables Reference

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | **Yes** | — | Google AI Studio API key (server fails fast on boot if missing) |
| `PORT` | No | `3000` | HTTP server listening port (`1`–`65535`) |
| `NODE_ENV` | No | `development` | Runtime mode: `development`, `production`, or `test` |
| `GEMINI_MODEL` | No | `gemini-4-hydrogen` | Gemini model identifier passed to `@google/genai` |
| `AI_TIMEOUT_MS` | No | `15000` | Per-attempt AI request timeout in milliseconds (`1000`–`60000`) |
| `AI_MAX_RETRIES` | No | `2` | Maximum retry attempts on transient AI gateway errors (`0`–`5`) |

---

## Project Structure

```text
.
├── src/
│   ├── config/
│   │   ├── env.js                      # Fail-fast Zod env validation at boot
│   │   └── ai.js                       # Singleton @google/genai client setup
│   ├── controllers/
│   │   └── classificationController.js # HTTP request/response boundary
│   ├── middlewares/
│   │   ├── errorHandler.js             # Global error & 404 JSON envelope handler
│   │   └── requestLogger.js            # Structured JSON request logger + X-Request-Id
│   ├── routes/
│   │   └── classificationRoutes.js     # Declarative Express route definitions
│   ├── services/
│   │   └── classificationService.js    # AI prompting, latency, retries & fallbacks
│   ├── utils/
│   │   └── errors.js                   # Typed operational AppError classes
│   ├── validators/
│   │   └── classifyValidator.js        # Zod payload validation middleware
│   ├── app.js                          # Express app factory (decoupled for testing)
│   └── server.js                       # HTTP listener & graceful shutdown
├── tests/
│   └── classification.test.js          # Unit + HTTP integration tests (node --test)
├── .env.example                        # Safe environment variable template
├── .gitignore                          # Excludes node_modules, .env, logs, IDE files
├── package.json                        # ES module config, scripts & dependencies
├── postman_collection.json             # Postman v2.1 collection with test assertions
└── README.md
```
