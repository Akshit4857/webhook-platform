#!/usr/bin/env bash
set -e

PORT="${PORT:-3000}"
BASE_URL="http://localhost:$PORT"

echo "=========================================================="
echo "   ⚡ Webhook Platform — Live Automated Failure Demo"
echo "=========================================================="
echo "Targeting server at: $BASE_URL"
echo ""

# Check server is up
if ! curl -s "$BASE_URL/health" | grep -q "true"; then
  echo "❌ Error: Server not reachable on $BASE_URL. Please run 'npm run dev' first."
  exit 1
fi

echo "1️⃣  Registering unreachable endpoint (http://127.0.0.1:59999)..."
DOWN_EP=$(curl -s -X POST "$BASE_URL/endpoints" \
  -H "Content-Type: application/json" \
  -d '{"url":"http://127.0.0.1:59999"}')
DOWN_EP_ID=$(echo "$DOWN_EP" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).id))")
echo "    Created endpoint ID: $DOWN_EP_ID"
echo ""

echo "2️⃣  Creating event with Idempotency-Key..."
IDEM_KEY="demo-key-$(date +%s)"
EVENT=$(curl -s -X POST "$BASE_URL/events" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $IDEM_KEY" \
  -d '{"type":"invoice.payment_failed","payload":{"invoiceId":"INV-902","amount":340}}')
EVENT_ID=$(echo "$EVENT" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).id))")
echo "    Created event ID: $EVENT_ID"
echo ""

echo "3️⃣  Triggering delivery (starts 5 retries with exponential backoff)..."
curl -s -X POST "$BASE_URL/deliveries" \
  -H "Content-Type: application/json" \
  -d "{\"eventId\":\"$EVENT_ID\",\"endpointId\":\"$DOWN_EP_ID\"}"
echo ""
echo "    Waiting 16 seconds for all 5 retry attempts to exhaust..."

for i in {16..1}; do
  printf "\r    Waiting %2d seconds... " "$i"
  sleep 1
done
echo ""
echo ""

echo "4️⃣  Checking Dead-Letter Queue..."
DL_ENTRY=$(curl -s "$BASE_URL/dead-letters" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.stringify(JSON.parse(d).find(x=>x.id==='$EVENT_ID')||null)))")
echo "    Dead-letter queue record: $DL_ENTRY"
echo ""

echo "5️⃣  Patching endpoint to working destination (https://httpbin.org/post)..."
curl -s -X PATCH "$BASE_URL/endpoints/$DOWN_EP_ID" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://httpbin.org/post"}' > /dev/null
echo "    Endpoint updated successfully."
echo ""

echo "6️⃣  Replaying dead-lettered event..."
curl -s -X POST "$BASE_URL/events/$EVENT_ID/replay"
echo ""
sleep 3

echo "7️⃣  Final verification..."
FINAL_STATUS=$(curl -s "$BASE_URL/events/$EVENT_ID" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log(JSON.parse(d).status))")
echo "    Final event status: $FINAL_STATUS"

if [ "$FINAL_STATUS" = "delivered" ]; then
  echo ""
  echo "🎉 SUCCESS: Event successfully transitioned from dead_lettered to delivered!"
  echo "Open $BASE_URL/dashboard in your browser to inspect metrics and logs."
else
  echo "⚠️ Status is: $FINAL_STATUS"
fi
