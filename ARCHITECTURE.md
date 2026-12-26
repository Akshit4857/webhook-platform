# System Architecture

Lightweight, reliable webhook delivery platform designed for high auditability, security, and developer clarity.

```
                          ┌──────────────────────────┐
                          │   POST /events (Zod)     │
                          │   (with Idempotency-Key) │
                          └─────────────┬────────────┘
                                        ▼
                               ┌─────────────────┐
                               │ SQLite Database │
                               │  (events table) │
                               └────────┬────────┘
                                        │
                                        ▼
                          ┌──────────────────────────┐
                          │     POST /deliveries     │
                          │    (Asynchronous Job)    │
                          └─────────────┬────────────┘
                                        ▼
                          ┌──────────────────────────┐
                          │ Worker: signPayload()    │
                          │   HMAC-SHA256 (t=...,v1=)│
                          └─────────────┬────────────┘
                                        ▼
                          ┌──────────────────────────┐
                          │ HTTP POST to Endpoint    │
                          │  (10s timeout, headers)  │
                          └──────┬────────────┬──────┘
                                 │            │
                         HTTP 2xx│            │Non-2xx / Network Error
                                 ▼            ▼
                         ┌──────────┐  ┌───────────────────────────┐
                         │delivered │  │ Exponential Backoff Retry │
                         └──────────┘  │ Delay = 2^(attempt - 1)   │
                                       └──────────────┬────────────┘
                                                      │
                                            Max attempts (5) reached
                                                      ▼
                                              ┌───────────────┐
                                              │ dead_lettered │
                                              └───────┬───────┘
                                                      │ POST /events/:id/replay
                                                      ▼
                                              ┌───────────────┐
                                              │  delivering   │
                                              └───────────────┘
```

## Data Model

### `events`
| Column | Type | Description |
|---|---|---|
| `id` | TEXT PK | UUID primary key (never changes across retries) |
| `type` | TEXT | Event name e.g. `order.shipped`, `payment.captured` |
| `payload` | TEXT | Raw JSON stringified payload |
| `status` | TEXT | `pending` \| `delivering` \| `delivered` \| `failed` \| `dead_lettered` |
| `created_at` | TEXT | ISO-8601 creation timestamp |
| `idempotency_key` | TEXT NULL | Optional unique client key for deduplication |

### `endpoints`
| Column | Type | Description |
|---|---|---|
| `id` | TEXT PK | UUID primary key |
| `url` | TEXT | Valid HTTP/HTTPS delivery destination |
| `secret` | TEXT | 32-byte hex secret (returned only once on create) |
| `is_active` | INTEGER | 1 = active, 0 = inactive (skips delivery) |
| `created_at` | TEXT | ISO-8601 creation timestamp |

### `deliveries`
| Column | Type | Description |
|---|---|---|
| `id` | TEXT PK | UUID primary key for each delivery attempt |
| `event_id` | TEXT FK | References `events.id` |
| `endpoint_id` | TEXT FK | References `endpoints.id` |
| `attempt` | INTEGER | Attempt number (1 to 5) |
| `status` | TEXT | `success` \| `failed` |
| `http_status` | INTEGER NULL | HTTP response code (e.g. 200, 500, or null on network error) |
| `error_message` | TEXT NULL | Diagnostic error text or timeout message |
| `attempted_at` | TEXT | ISO-8601 timestamp when attempt completed |
| `duration_ms` | INTEGER | Round-trip request latency in milliseconds |

## Event Lifecycle

```text
pending ──────> delivering ──────> delivered
                     │
                     └── (attempts 1–4 fail) ──> backoff delay ──> delivering
                     │
                     └── (attempt 5 fails)   ──> dead_lettered ──(replay)──> delivering
```
