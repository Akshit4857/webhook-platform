# Webhook Platform

A lightweight, reliable webhook delivery engine built with **Node.js, TypeScript, Express, SQLite, and Zod**. Designed to handle real-world network unreliability with HMAC signing, exponential backoff retries, dead-letter queues, idempotent ingestion, and live observability.

---

## Problem

Building reliable webhook delivery is deceptively complex:
- **Flaky receivers & network partitions:** Endpoints crash, encounter cold starts, or drop connections mid-flight. Without retries, critical business events are silently lost.
- **Thundering herd / server spamming:** Retrying immediately after a failure overwhelms struggling downstream servers.
- **Tampering & MITM attacks:** Unsigned payloads allow attackers to forge webhooks or replay old transactions.
- **Double-delivery & double-charging:** Client-side retries cause duplicate events to be ingested and processed twice.
- **Permanent failures disappear:** When retries exhaust, events vanish into black holes with zero auditability or recovery mechanism.

---

## What This System Does

This platform implements an end-to-end webhook delivery lifecycle:
1. **Ingests events** with strict Zod schema validation and optional producer idempotency.
2. **Registers customer endpoints** and generates cryptographically secure 32-byte HMAC secrets.
3. **Cryptographically signs** every outbound HTTP payload using HMAC-SHA256 with timestamp headers.
4. **Asynchronously enqueues deliveries** and executes requests with a 10-second timeout.
5. **Automatically retries failures** using exponential backoff up to 5 attempts (`1s, 2s, 4s, 8s`).
6. **Dead-letters permanently failing events** and preserves a full diagnostic audit trail.
7. **Provides 1-click replay** to re-deliver events once customer endpoints are restored.
8. **Serves an interactive observability dashboard** ([`/dashboard`](http://localhost:3000/dashboard)) and metrics API.

---

## Core Guarantees

| Guarantee | How It Is Achieved |
|---|---|
| **At-Least-Once Delivery** | Deliveries retry up to 5 times across network drops, timeouts, and 5xx errors before moving to the dead-letter queue. |
| **Cryptographic Authenticity** | Outbound requests include `X-Webhook-Signature: t=<timestamp>,v1=<signature>`. Constant-time verification (`crypto.timingSafeEqual`) prevents timing-channel attacks. |
| **Idempotent Ingestion** | Producers can pass `Idempotency-Key`. Re-submitting the same key returns the existing event with HTTP 200 without creating duplicate database rows. |
| **Consumer Deduplication** | Every outbound delivery carries a permanent, immutable `X-Webhook-Id` matching the event UUID across all attempts. |
| **Zero Data Loss** | Exhausted events transition to `dead_lettered` status with full error diagnostics and can be replayed at any time. |

---

## Architecture Flow

```text
[Producer]
   │  POST /events (Zod schema validation + optional Idempotency-Key)
   ▼
[SQLite: events table] (Status: pending)
   │
   │  POST /deliveries (Returns 202 Accepted immediately)
   ▼
[In-Process Job Queue] (Status: delivering)
   │
   ├─► Computes HMAC-SHA256 signature: `${timestamp}.${body}`
   │
   ├─► Dispatches HTTP POST (10s timeout, X-Webhook-Id, X-Webhook-Signature)
   │
   ├───► HTTP 200–299 (Success)
   │        └─► Status: delivered | Recorded in deliveries table | Queue halts
   │
   └───► HTTP 5xx / 429 / Network Error (Failure)
            ├─► Attempt < 5: Backoff delay = 2^(attempt - 1)s ─► Re-enqueue
            └─► Attempt = 5: Status: dead_lettered ─► Dead-Letter Queue
                                                           │
                                                           └─► POST /events/:id/replay (Resets to Attempt 1)
```

---

## Quick Start

### Prerequisites
- Node.js 18+ (tested on Node 20 & 22)
- npm 9+

### 1. Install & Build
```bash
git clone <repo-url>
cd webhook-platform
npm install
npm run build
```

### 2. Run
```bash
# Start dev server with hot-reload (recommended)
npm run dev

# Or run the compiled production bundle
npm start
```
The server starts on **http://localhost:3000** (override with `PORT=8080 npm run dev`).

### 3. Open the Dashboard
Open your browser at: **[http://localhost:3000/dashboard](http://localhost:3000/dashboard)**

---

## API Reference

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/events` | Ingest event `{ type, payload }` (supports `Idempotency-Key` header) |
| `GET` | `/events/:id` | Fetch event details and current status |
| `POST` | `/events/:id/replay` | Replay a `dead_lettered` or `failed` event (optional body `{ endpointId }`) |
| `POST` | `/endpoints` | Register target endpoint `{ url }` (returns 32-byte hex secret once) |
| `GET` | `/endpoints` | List all endpoints (secrets omitted) |
| `GET` | `/endpoints/:id` | Fetch endpoint details (secret omitted) |
| `PATCH`| `/endpoints/:id` | Update endpoint target URL or active state `{ url, isActive }` |
| `POST` | `/deliveries` | Asynchronously enqueue a delivery job `{ eventId, endpointId }` |
| `GET` | `/deliveries?eventId=`| List delivery attempts for an event (newest first) |
| `GET` | `/dead-letters` | List all dead-lettered events and error diagnostics |
| `GET` | `/stats` | Aggregated system metrics (events by status, deliveries success rate) |
| `GET` | `/activity?limit=20` | Feed of newest delivery attempts |
| `GET` | `/dashboard` | Interactive live observability web dashboard |
| `POST` | `/dev/sign-test` | Test HMAC signature calculation and timing-safe verification |
| `GET` | `/health` | Healthcheck returning `{ ok: true }` |

---

## Signature Format

Every outbound request includes the `X-Webhook-Signature` header modeled after Stripe's standard:

```text
X-Webhook-Signature: t=1793280000,v1=5d41402abc4b2a76b9719d911017c592
```

1. **Timestamp:** `t` is the current Unix epoch in seconds.
2. **Payload String:** Signed content is `${t}.${rawJsonBody}`.
3. **Digest:** `v1` is the hex digest of `HMAC-SHA256(endpointSecret, signedPayload)`.
4. **Replay Protection:** Receivers should reject signatures where `Math.abs(Date.now()/1000 - t) > 300` (5 minutes tolerance).
5. **Timing-Safe Comparison:** Verification uses `crypto.timingSafeEqual` to eliminate timing-channel vulnerabilities.

---

## End-to-End Happy Path Demo

```bash
# 1. Create an event
EVENT=$(curl -s -X POST http://localhost:3000/events \
  -H "Content-Type: application/json" \
  -d '{"type":"invoice.paid","payload":{"invoiceId":"INV-101","total":450}}')
EVENT_ID=$(echo $EVENT | jq -r .id)

# 2. Register a live destination (e.g. httpbin.org/post)
ENDPOINT=$(curl -s -X POST http://localhost:3000/endpoints \
  -H "Content-Type: application/json" \
  -d '{"url":"https://httpbin.org/post"}')
ENDPOINT_ID=$(echo $ENDPOINT | jq -r .id)

# 3. Enqueue delivery
curl -s -X POST http://localhost:3000/deliveries \
  -H "Content-Type: application/json" \
  -d "{\"eventId\":\"$EVENT_ID\",\"endpointId\":\"$ENDPOINT_ID\"}" | jq

# 4. Verify status is "delivered"
sleep 2
curl -s "http://localhost:3000/events/$EVENT_ID" | jq .status
```

---

## Failure & Recovery Demo (Step-by-Step)

You can run the automated script with **`npm run demo`** or execute the steps manually:

```bash
# 1. Register an intentionally down endpoint
DOWN_EP=$(curl -s -X POST http://localhost:3000/endpoints \
  -H "Content-Type: application/json" \
  -d '{"url":"http://127.0.0.1:59999"}')
DOWN_EP_ID=$(echo $DOWN_EP | jq -r .id)

# 2. Ingest an event and enqueue delivery
EVENT=$(curl -s -X POST http://localhost:3000/events \
  -H "Content-Type: application/json" \
  -d '{"type":"order.cancelled","payload":{"orderId":"DEMO-888"}}')
EVENT_ID=$(echo $EVENT | jq -r .id)

curl -s -X POST http://localhost:3000/deliveries \
  -H "Content-Type: application/json" \
  -d "{\"eventId\":\"$EVENT_ID\",\"endpointId\":\"$DOWN_EP_ID\"}" | jq

# 3. Watch exponential backoff in the server console:
#    Attempt 1: immediate failure -> retry in 1s
#    Attempt 2: retry in 2s
#    Attempt 3: retry in 4s
#    Attempt 4: retry in 8s
#    Attempt 5: MAX_ATTEMPTS reached -> moved to dead_lettered

# 4. Check the dead-letter queue after ~16 seconds:
curl -s http://localhost:3000/dead-letters | jq

# 5. Fix the endpoint URL using PATCH:
curl -s -X PATCH "http://localhost:3000/endpoints/$DOWN_EP_ID" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://httpbin.org/post"}' | jq

# 6. Replay the dead-lettered event:
curl -s -X POST "http://localhost:3000/events/$EVENT_ID/replay" | jq

# 7. Check the event status — now successfully delivered!
sleep 2
curl -s "http://localhost:3000/events/$EVENT_ID" | jq .status
```

---

## Idempotency Demo

Prove that duplicate client requests never create duplicate events:

```bash
KEY="idem-demo-$(date +%s)"

# Call 1 -> Returns 201 Created with new UUID
curl -i -s -X POST http://localhost:3000/events \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $KEY" \
  -d '{"type":"charge.captured","payload":{"amount":1999}}' | grep -E "HTTP|id"

# Call 2 (Duplicate) -> Returns 200 OK with the EXACT SAME UUID
curl -i -s -X POST http://localhost:3000/events \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $KEY" \
  -d '{"type":"charge.captured","payload":{"amount":1999}}' | grep -E "HTTP|id"
```

---

## Design Decisions & Tradeoffs

1. **In-Process Queue vs. Redis/BullMQ:**
   - *Decision:* Started with an in-process asynchronous timer queue (`setTimeout` / `setImmediate`) with SQLite persistence.
   - *Tradeoff:* Zero infrastructure dependencies (runs anywhere without Docker/Redis), but jobs in memory would delay if the process crashed mid-flight. For production horizontal scaling, swapping the queue to BullMQ + Redis takes < 50 lines.
2. **SQLite with WAL Mode (`better-sqlite3`):**
   - *Decision:* Configured `db.pragma("journal_mode = WAL")` for high-concurrency non-blocking concurrent reads during deliveries.
   - *Tradeoff:* Single-node embedded storage. Transition to PostgreSQL would be seamless due to normalized table schemas.
3. **Exponential Backoff Formula (`2^(attempt - 1)`):**
   - *Decision:* Delay sequence: 1s, 2s, 4s, 8s (total ~15s).
   - *Tradeoff:* Fast enough for interactive demos and automated testing while preventing downstream request storms.
4. **Conservative Retry Filter:**
   - *Decision:* Automatically retries network errors, timeouts, HTTP 5xx, and HTTP 429. Non-retryable 4xx client errors (400, 404, 410) fail immediately to conserve resources.

---

## What Is Intentionally Out of Scope

- Multi-tenant authentication, API keys, and RBAC
- Complex cron schedules or worker pool partitioning
- Fan-out broadcast routing across hundreds of subscriptions per event
- Full React/Next.js frontend (dashboard is delivered via zero-dependency server-rendered HTML)

---

## Resume Blurb

> **Webhook Delivery Platform (Node.js, TypeScript, SQLite, Express)**  
> Engineered a resilient, zero-dependency webhook delivery engine guaranteeing at-least-once delivery with HMAC-SHA256 payload signing, exponential backoff retries, dead-letter queue recovery with 1-click replay, and producer/consumer idempotency.
