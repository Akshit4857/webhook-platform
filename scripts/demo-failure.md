# Webhook Platform — Failure & Recovery Demo Script

Follow these exact ordered steps in your terminal to demonstrate the full failure, retry, dead-letter, and replay lifecycle.

---

### Step 1: Register an intentionally unreachable endpoint
```bash
DOWN_EP=$(curl -s -X POST http://localhost:3000/endpoints \
  -H "Content-Type: application/json" \
  -d '{"url":"http://127.0.0.1:59999"}')
DOWN_EP_ID=$(echo $DOWN_EP | jq -r .id)

echo "Unreachable endpoint registered with ID: $DOWN_EP_ID"
```

---

### Step 2: Create a webhook event
```bash
EVENT=$(curl -s -X POST http://localhost:3000/events \
  -H "Content-Type: application/json" \
  -d '{"type":"order.cancelled","payload":{"orderId":"DEMO-888","amount":250}}')
EVENT_ID=$(echo $EVENT | jq -r .id)

echo "Event created with ID: $EVENT_ID"
```

---

### Step 3: Enqueue delivery to the down endpoint
```bash
curl -s -X POST http://localhost:3000/deliveries \
  -H "Content-Type: application/json" \
  -d "{\"eventId\":\"$EVENT_ID\",\"endpointId\":\"$DOWN_EP_ID\"}" | jq .
```

---

### Step 4: Watch exponential backoff in the server console
In your server terminal, you will see attempts 1 through 5 scheduled with exponential delays:
```text
[delivery] event=... attempt=1 status=failed http=n/a duration=12ms
[Delivery Failed] Attempt: 1/5 | Status: Network Error | Next retry in 1s
[delivery] event=... attempt=2 status=failed http=n/a duration=3ms
[Delivery Failed] Attempt: 2/5 | Status: Network Error | Next retry in 2s
[delivery] event=... attempt=3 status=failed http=n/a duration=4ms
[Delivery Failed] Attempt: 3/5 | Status: Network Error | Next retry in 4s
[delivery] event=... attempt=4 status=failed http=n/a duration=2ms
[Delivery Failed] Attempt: 4/5 | Status: Network Error | Next retry in 8s
[delivery] event=... attempt=5 status=failed http=n/a duration=2ms
[Dead Letter] ⚠️ Event ... reached MAX_ATTEMPTS (5) without success. Moved to dead_lettered queue.
```

---

### Step 5: Verify the event is in the Dead-Letter Queue
Wait ~16 seconds for the 5 attempts to complete, then run:
```bash
curl -s http://localhost:3000/dead-letters | jq .
```
*(The event will appear here with `status: "dead_lettered"`, `totalAttempts: 5`, and `lastError: "fetch failed"`)*

---

### Step 6: Fix the endpoint URL (PATCH to a live server)
```bash
curl -s -X PATCH "http://localhost:3000/endpoints/$DOWN_EP_ID" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://httpbin.org/post"}' | jq .
```

---

### Step 7: Replay the dead-lettered event
```bash
curl -s -X POST "http://localhost:3000/events/$EVENT_ID/replay" | jq .
```

---

### Step 8: Verify the event is now delivered!
```bash
sleep 2
curl -s "http://localhost:3000/events/$EVENT_ID" | jq .
```
**Output:**
```json
{
  "id": "...",
  "type": "order.cancelled",
  "payload": { "orderId": "DEMO-888", "amount": 250 },
  "status": "delivered",
  "createdAt": "..."
}
```

---

### Step 9: Check the complete audit history
```bash
curl -s "http://localhost:3000/deliveries?eventId=$EVENT_ID" | jq .
```
You will see all 5 failed attempts preserved, followed by the successful replay attempt!
