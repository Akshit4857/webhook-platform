# Webhook Delivery Platform — Build Status

> Living document. Updated after every step is completed or a key decision is made.

---

## Progress

| # | Step | Status | Completed |
|---|------|--------|-----------|
| 1 | Project setup + Event model | ✅ Done | 2026-10-29 |
| 2 | Endpoint registration | ✅ Done | 2026-10-29 |
| 3 | Sign payload (HMAC) | ✅ Done | 2026-10-29 |
| 4 | Deliver once (happy path) | ✅ Done | 2026-10-29 |
| 5 | Retry + backoff | ✅ Done | 2026-10-29 |
| 6 | Dead-letter queue | ✅ Done | 2026-10-29 |
| 7 | Idempotency keys | ✅ Done | 2026-10-29 |
| 8 | Simple dashboard / logs | ✅ Done | 2026-10-29 |
| 9 | Failure demo + README | ✅ Done | 2026-10-29 |

---

## Step 1 — Project setup + Event model ✅

**Completed:** 2026-10-29

### 🧠 In simple words
Think of this step like setting up a **post office** from scratch.  
Before you can deliver any letters (webhooks), you need:
- A **building** → Express server — the HTTP API that listens for requests on port 3000
- A **storage room** → SQLite database — saves every incoming event so nothing is lost
- A **reception desk** → `/events` route — the single door through which events enter the system
- A **form checker** → Zod validation — rejects malformed data before it ever touches the DB

Right now someone can call our API, drop off an event like `"order.shipped"`, and we save it with a `"pending"` status — meaning *"received but not yet delivered anywhere."*

### What was built
- Node.js + TypeScript scaffold (`tsconfig.json`, `package.json`)
- Express server at `src/index.ts` (port 3000, configurable via `PORT`)
- SQLite database via `better-sqlite3` with WAL mode — file: `events.db`
- Schema: `events(id, type, payload, status, created_at)`
- Zod validation schema for incoming events
- Three working routes:
  - `POST /events` — validates + persists event with status `"pending"`, returns `{id, type, status, createdAt}`
  - `GET /events/:id` — fetch by UUID, returns 404 if not found
  - `GET /health` — returns `{ok: true}`

### Commands
```bash
npm run dev    # dev server with hot-reload (ts-node-dev)
npm run build  # compile TypeScript → dist/
npm start      # run compiled dist/index.js (needs build first)
```

### Decisions
- Used `crypto.randomUUID()` (built-in Node 19+) — no extra dep for IDs
- SQLite chosen for local start; will swap to PostgreSQL at Step 5 when BullMQ comes in
- `payload` stored as JSON string in SQLite (`TEXT` column), parsed on read

### Files
```
src/
  index.ts         Express app entry
  db.ts            SQLite init + schema
  schemas.ts       Zod schemas
  routes/
    events.ts      POST /events, GET /events/:id
    health.ts      GET /health
```

---

## Step 2 — Endpoint registration ✅

**Completed:** 2026-10-29

### 🧠 In simple words
Right now our post office receives letters but has **no list of addresses to deliver them to**.  
In this step we built that **address book**.

A "webhook endpoint" is just a URL that someone (a customer, another service) gives us and says:  
*"Hey, whenever something happens — send the data to this URL."*  
We store their URL + a randomly generated **secret** in the database. The secret is shown **only once on registration** — after that it’s never returned (used in Step 3 for HMAC signing).

### What was built
- New `endpoints` table in SQLite: `id, url, secret, is_active, created_at`
- `POST /endpoints` — register a URL, auto-generate 32-byte hex secret, return `{id, url, secret, isActive, createdAt}` (secret only here)
- `GET /endpoints` — list all endpoints **without** secrets
- `GET /endpoints/:id` — fetch one endpoint **without** secret, or 404

### Decisions
- Secret generated with `crypto.randomBytes(32).toString('hex')` — 64-char hex, cryptographically random
- `is_active` stored as `INTEGER` (0/1) in SQLite, mapped to boolean `isActive` in JSON
- Secret excluded from list + get-by-id responses — principle of least exposure
- URL validated by Zod `.url()` + `.refine()` to enforce http/https only

### Files changed
```
src/db.ts               + endpoints table
src/schemas.ts          + createEndpointSchema
src/routes/endpoints.ts   (new file)
src/index.ts            + mount /endpoints router
README.md               + curl examples for 3 routes
```

---

## Step 3 — Sign payload (HMAC) ✅

**Completed:** 2026-10-29

### 🧠 In simple words
Imagine you send a letter in the mail, but the receiver has no way to verify it actually came from you — an attacker could intercept it and change the bank account number, or send fake letters in your name.  
HMAC signing is like putting an **unforgeable wax seal** with a timestamp on the envelope.

Here's how it works:
1. We take the current Unix timestamp (`t`) and the raw JSON body.
2. We combine them as `${timestamp}.${body}`.
3. We hash it with the endpoint's private secret using **HMAC-SHA256** to generate a signature (`v1`).
4. We send `t=...,v1=...` in the `X-Webhook-Signature` header.
5. When the receiver gets the webhook, they compute the exact same signature using their shared secret. If the result matches, **the wax seal is unbroken**!
6. If the timestamp is older than 5 minutes (300s), the receiver rejects it — protecting against **replay attacks** (someone recording your webhook and resending it later).
7. We compare signatures with **constant-time comparison** (`timingSafeEqual`) so hackers can't guess secrets by measuring response times down to nanoseconds.

### What was built
- `src/lib/signature.ts`:
  - `signPayload(secret, payload)`: Generates timestamp `t`, signature `v1`, formatted `headerValue`, and serialized `body`.
  - `verifySignature(secret, rawBody, headerValue, toleranceSec)`: Parses `t` & `v1`, enforces 300s expiration, and verifies using `crypto.timingSafeEqual`.
- `POST /dev/sign-test` endpoint in `src/routes/dev.ts`:
  - Validates `endpointId` and `payload`.
  - Retrieves secret from DB, signs payload, verifies signature, returns `{ headerValue, verified: true }`.
- `README.md` updated with signature format documentation and curl testing guide.

### Decisions
- Standard Stripe-like format: `t=<timestamp>,v1=<signature>` allows versioning signatures in the future without breaking changes.
- Prepended timestamp prevents replay attacks.
- `timingSafeEqual` prevents timing-channel side attacks.

### Files changed
```
src/lib/signature.ts   (new file)
src/schemas.ts         + signTestSchema
src/routes/dev.ts      (new file: POST /dev/sign-test)
src/index.ts           + mount /dev router
README.md              + HMAC signature specs & dev curl
status.md              + Step 3 marked Done
```

---

## Step 4 — Deliver once (happy path) ✅

**Completed:** 2026-10-29

### 🧠 In simple words
This is the milestone where our post office actually **walks to the customer's door and delivers the sealed letter**.

Up until now, we could accept events (Step 1), register recipient addresses (Step 2), and create wax seals (Step 3).  
In this step, we put them together:
1. We take an event and a target endpoint.
2. If the endpoint is inactive, we skip delivery.
3. We compute the HMAC signature using the endpoint's secret.
4. We send an HTTP POST request carrying:
   - The exact JSON body
   - `Content-Type: application/json`
   - `X-Webhook-Signature: t=...,v1=...`
   - `X-Webhook-Id: <event.id>`
   - `X-Webhook-Type: <event.type>`
5. We set a **10-second timeout** and measure the round-trip latency (`duration_ms`).
6. If the receiver replies with **HTTP 200–299**, the delivery succeeds and the event status changes to `"delivered"`.
7. If the receiver replies with an error (4xx/5xx) or the connection drops/times out, delivery fails and the event status becomes `"failed"`.
8. Regardless of success or failure, we **always record every attempt in the `deliveries` table** so we have a permanent audit trail.

### What was built
- `deliveries` table in SQLite:
  `id, event_id, endpoint_id, status, http_status, error_message, attempted_at, duration_ms`
- `src/services/delivery.ts`:
  - `deliverEventToEndpoint(eventId, endpointId)`: Checks inactive endpoints, signs payload, sends HTTP request with a 10s timeout, logs duration, records delivery attempt, and updates event status.
- `src/routes/deliveries.ts`:
  - `POST /deliveries`: Triggers one-shot delivery for `{ eventId, endpointId }`.
  - `GET /deliveries?eventId=...`: Fetches delivery history for an event (newest first).
- `README.md` updated with API docs and a complete local testing recipe.

### Decisions
- Native `fetch` with `AbortSignal.timeout(10000)` avoids extra dependencies and cleanly handles slow or frozen receiver servers.
- `deliveries` records store `http_status`, `error_message`, and `duration_ms` to make debugging delivery problems trivial.
- Every attempt is immutable; retries in Step 5 will simply append new delivery attempt rows.

### Files changed
```
src/db.ts                 + deliveries table
src/schemas.ts            + createDeliverySchema
src/services/delivery.ts  (new file: deliverEventToEndpoint)
src/routes/deliveries.ts  (new file: POST & GET /deliveries)
src/index.ts              + mount /deliveries router
README.md                 + deliveries API docs & test recipe
status.md                 + Step 4 marked Done
```

---

## Step 5 — Retry + backoff ✅

**Completed:** 2026-10-29

### 🧠 In simple words
In real life, delivery trucks don't turn around and throw your package in the garbage just because you weren't home at 2:00 PM. They come back later!  
And if a server is rebooting or under heavy load, hitting it 100 times in 1 second will only crash it harder.

In this step, we built **smart automated retries with exponential backoff**:
1. When `POST /deliveries` is called, it enqueues the job asynchronously (returns `202 Accepted` immediately).
2. The delivery worker tries the first delivery attempt right away (Attempt 1).
3. If the receiver fails with a server error (5xx), rate limit (429), or network error:
   - **Attempt 1 fails** → wait 1s (`2^0`) → retry
   - **Attempt 2 fails** → wait 2s (`2^1`) → retry
   - **Attempt 3 fails** → wait 4s (`2^2`) → retry
   - **Attempt 4 fails** → wait 8s (`2^3`) → retry
   - **Attempt 5 fails** → all 5 attempts exhausted!
4. If any attempt succeeds (HTTP 200–299), retries stop immediately, and the event is marked `"delivered"`.
5. If non-retryable client errors occur (e.g. 400 Bad Request), it stops retrying immediately.
6. Every single attempt is logged to the console and permanently saved in the `deliveries` table with an `attempt` column number (1 to 5).
7. While retrying, `events.status` stays as `"retrying"`. Only when all attempts fail does it become `"failed"`.

### What was built
- Added `attempt` column (integer default 1) to `deliveries` in SQLite with auto-migration.
- In-process timer job queue (`scheduleDelivery` / `enqueueDelivery`) using `setTimeout` / `setImmediate`.
- `getBackoffDelaySeconds(attempt)`: `2 ** (attempt - 1)` formula (1s, 2s, 4s, 8s).
- `POST /deliveries`: Asynchronously enqueues delivery jobs and returns `202 Accepted`.
- `GET /deliveries?eventId=...`: Returns delivery history including attempt numbers.
- Detailed console logs for every attempt, status code, and scheduled backoff delay.
- `README.md` updated with failure demo instructions.

### Decisions
- In-process timer queue was chosen over external Redis/BullMQ to keep the repository ultra-lightweight and dependency-free while delivering the exact same backoff behavior.
- Client errors (4xx except 429) do not trigger unnecessary retries, saving server and network bandwidth.

### Files changed
```
src/db.ts                 + attempt column on deliveries table & auto-migration
src/services/delivery.ts  + exponential backoff, retry worker, scheduleDelivery, enqueueDelivery
src/routes/deliveries.ts  + async 202 Accepted enqueuing, attempt field
README.md                 + failure demo & backoff documentation
status.md                 + Step 5 marked Done
```

---

## Step 6 — Dead-letter queue ✅

**Completed:** 2026-10-29

### 🧠 In simple words
What happens when you send a package, but the recipient's house was demolished or the address was completely wrong?  
The delivery truck tries 5 times, and finally stops. But they **never throw your mail in the incinerator**!  
They place it in the post office's **"Undeliverable Mail / Dead-Letter Office"**.

In our webhook platform:
1. When all 5 automatic retry attempts fail, the event is marked as `"dead_lettered"`.
2. Automatic retries stop so we don't waste CPU or hammer broken servers indefinitely.
3. Every single delivery attempt and error remains safely stored in SQLite for debugging.
4. Engineers or customer support can call `GET /dead-letters` to see all stuck events along with their failure reasons.
5. Once the customer fixes their webhook URL (e.g. via `PATCH /endpoints/:id`), they can call `POST /events/:id/replay`.
6. Replaying resets the event back to `"delivering"` and enqueues a fresh delivery cycle starting at Attempt 1.
7. As soon as the customer's server accepts it, the event reaches `"delivered"` status!

### What was built
- Event status lifecycle: `pending` → `delivering` → `delivered` | `failed` | `dead_lettered`.
- Auto dead-lettering: Reaching `MAX_ATTEMPTS` (5) transitions event to `dead_lettered` and stops retries.
- `GET /dead-letters`: Lists all dead-lettered events with last error message, last HTTP status, last attempted timestamp, and total attempt count.
- `POST /events/:id/replay`: Replays dead-lettered or failed events (allows specifying a new endpoint ID or reuses previous endpoint), resets status to `delivering`, and enqueues attempt 1.
- `PATCH /endpoints/:id`: Allows editing an endpoint's `url` or `isActive` status in-place.
- Console logs: Explicit `[Dead Letter] ⚠️ Event ... moved to dead_lettered queue.` alerts.
- `README.md` updated with dead-letter queue documentation and complete recovery demo.

### Decisions
- Replaying is strictly restricted to `dead_lettered` or `failed` events to avoid accidentally duplicating events that were already successfully delivered or are currently delivering.
- Endpoint URL can be patched in-place with `PATCH /endpoints/:id` or specified in the replay request body.

### Files changed
```
src/services/delivery.ts  + dead_lettered status transition and logging
src/routes/events.ts      + POST /events/:id/replay
src/routes/endpoints.ts   + PATCH /endpoints/:id
src/routes/deadLetters.ts (new file: GET /dead-letters)
src/index.ts              + mount /dead-letters router
README.md                 + dead-letter docs & recovery demo
status.md                 + Step 6 marked Done
```

---

## Step 7 — Idempotency keys ✅

**Completed:** 2026-10-29

### 🧠 In simple words
Imagine you order food on an app, but right when you click "Place Order", your WiFi blinks for 1 second. You don't know if the order went through, so you hit the button again.  
Without idempotency, your bank account would be **charged twice** and two identical pizzas would arrive at your door!

We solved this on both sides:
1. **Producer Side (When someone sends an event to us):**  
   The client includes an `Idempotency-Key: <unique-id>` header.  
   - First time: We store the event and return `201 Created`.
   - Second time with the same key: We recognize the fingerprint, skip inserting a new event, and immediately return the original event with `200 OK`.
2. **Consumer Side (When we deliver webhooks to customers):**  
   Every webhook we send includes `X-Webhook-Id: <event.id>`.  
   Across all 5 retry attempts, this `event.id` **never changes**. The customer simply checks if they have already processed that ID — if so, they return 200 without charging or shipping twice.

### What was built
- `events` table: added nullable unique column `idempotency_key` and unique index.
- `POST /events`:
  - Reads optional `Idempotency-Key` header.
  - If present and key exists in SQLite, returns existing event with `200 OK`.
  - Otherwise, inserts event with key and returns `201 Created`.
  - Fully backward compatible when header is missing.
- Outbound delivery headers: Verified `X-Webhook-Id: event.id` is stable and identical across retries.
- `README.md` updated with full idempotency guide, an idempotent Express receiver implementation, and terminal verification commands.

### Decisions
- SQLite `UNIQUE INDEX ... WHERE idempotency_key IS NOT NULL` allows any number of standard events without keys, while enforcing strict uniqueness when keys are provided.
- `X-Webhook-Id` is bound to the immutable event primary key, ensuring consumer deduplication is always reliable.

### Files changed
```
src/db.ts            + idempotency_key column and unique index
src/routes/events.ts + Idempotency-Key check & return 200 on duplicate
README.md            + producer/consumer idempotency specs & receiver example
status.md            + Step 7 marked Done
```

---

## Step 8 — Simple dashboard / logs ✅

**Completed:** 2026-10-29

### 🧠 In simple words
Up until now, our entire platform was like a post office where the doors and windows were blacked out — you had to write curl commands into a black terminal screen to guess what was happening inside.

In this step, we turned on the lights and installed a **glass observation window**:
1. Anyone can visit **`http://localhost:3000/dashboard`** in their browser.
2. At a glance, you see:
   - Big metric cards showing how many events arrived, how many were delivered, how many are retrying, and how many are in the dead-letter office.
   - The delivery success rate percentage across all time.
   - The dead-letter queue table with a 1-click **⚡ Replay** button for every failed package.
   - A live activity table of the newest 20 delivery attempts, with exact timestamps, status badges, HTTP response codes, and round-trip durations in milliseconds.
3. It **auto-refreshes every 3 seconds** so you can watch background jobs and exponential retries happen in real time!
4. Structured logs in the server terminal now follow a consistent, searchable format:
   `[delivery] event=<id> attempt=<n> status=<success|failed> http=<code|n/a> duration=<ms>`

### What was built
- `GET /stats`: Computes events by status, total & active endpoints, and all-time success/failure metrics.
- `GET /activity?limit=20`: Returns recent delivery attempts joined with event types and endpoint URLs.
- `GET /dashboard`: Full interactive, responsive HTML/CSS dashboard with live auto-refresh and 1-click replay.
- `src/services/delivery.ts`: Upgraded attempt logs to structured `[delivery] event=... attempt=... status=... http=... duration=...` format.
- `README.md` updated with dashboard URL and documentation.

### Decisions
- Built with zero frontend frameworks (vanilla HTML/CSS/JS embedded in server response) to keep the project completely lightweight, fast to compile, and with 0 extra client build steps.

### Files changed
```
src/routes/observability.ts (new file: /stats, /activity, /dashboard)
src/services/delivery.ts    + structured [delivery] attempt logs
src/index.ts                + mount observability router
README.md                   + dashboard docs & observability guide
status.md                   + Step 8 marked Done
```

---

## Step 9 — Failure demo + README ✅

**Completed:** 2026-10-29

### 🧠 In simple words
This is the **grand showcase** for our platform.  
Anyone looking at this project — whether an engineer, interviewer, or team member — can now:
1. Understand the problem and why reliable delivery is hard in seconds.
2. Clone, install, and run the server without fiddling with Docker or Redis.
3. Run `npm run demo` to see a full failure recovery demonstration execute in real time in their terminal:
   - Registers a dead endpoint (`http://127.0.0.1:59999`)
   - Emits an event with an `Idempotency-Key`
   - Watches all 5 attempts fail with exponential backoff (`1s, 2s, 4s, 8s`)
   - Catches the dead-lettered event in the queue
   - Patches the endpoint to a working server
   - Replays the event and watches it transition to `"delivered"`!
4. Open the live dashboard at **`http://localhost:3000/dashboard`** to see metrics and 1-click recovery in action.
5. Review the systems architecture and clean design tradeoffs in [`ARCHITECTURE.md`](./ARCHITECTURE.md).

### What was built
- Comprehensive portfolio-grade `README.md` with:
  - Problem statement, core guarantees, and architecture diagrams
  - API reference table
  - Signature specifications & verification rules
  - Copy-pasteable Happy Path, Failure, and Idempotency terminal demos
  - Design tradeoffs, out-of-scope boundaries, and 1–2 line resume blurb
- `scripts/demo-failure.md`: Step-by-step ordered guide that always works cleanly on localhost.
- `scripts/demo.sh` + `npm run demo`: Fully automated interactive bash failure demo.
- `ARCHITECTURE.md`: Systems architecture document outlining pipeline flow, data models, and lifecycle state transitions.
- `package.json`: Updated with `dev`, `start`, `build`, and `demo` scripts.

### Files changed
```
README.md               (full portfolio polish rewrite)
ARCHITECTURE.md         (new file: data model & state lifecycle)
scripts/demo-failure.md (new file: ordered failure walkthrough)
scripts/demo.sh         (new file: automated failure demo script)
package.json            + npm run demo script
status.md               + Step 9 marked Done (All 9 steps complete!)
```

---

## Blockers / Open Questions

| Date | Item | Resolution |
|------|------|------------|
| — | — | — |

---

## Notes

- `npm start` requires `npm run build` first (compiles TS → `dist/`)
- `npm run dev` uses `ts-node-dev` and hot-reloads on save — use this during development
