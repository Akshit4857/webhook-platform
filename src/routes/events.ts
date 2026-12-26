import { Router, Request, Response } from "express";
import { randomUUID } from "crypto";
import { db } from "../db";
import { createEventSchema } from "../schemas";
import { enqueueDelivery } from "../services/delivery";

export const eventsRouter = Router();

// ── POST /events ──────────────────────────────────────────────────────────────
eventsRouter.post("/", (req: Request, res: Response) => {
  const idempotencyKey =
    req.header("Idempotency-Key") || req.header("idempotency-key");

  // If idempotency key provided, check if event already exists
  if (idempotencyKey) {
    const existing = db
      .prepare(
        "SELECT id, type, status, created_at FROM events WHERE idempotency_key = ?"
      )
      .get(idempotencyKey) as
      | { id: string; type: string; status: string; created_at: string }
      | undefined;

    if (existing) {
      res.status(200).json({
        id: existing.id,
        type: existing.type,
        status: existing.status,
        createdAt: existing.created_at,
      });
      return;
    }
  }

  const parsed = createEventSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: "Validation failed",
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const { type, payload } = parsed.data;
  const id = randomUUID();
  const status = "pending";
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO events (id, type, payload, status, created_at, idempotency_key)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, type, JSON.stringify(payload), status, createdAt, idempotencyKey ?? null);

  res.status(201).json({ id, type, status, createdAt });
});

// ── GET /events/:id ───────────────────────────────────────────────────────────
eventsRouter.get("/:id", (req: Request, res: Response) => {
  const row = db
    .prepare("SELECT * FROM events WHERE id = ?")
    .get(req.params.id) as
    | {
        id: string;
        type: string;
        payload: string;
        status: string;
        created_at: string;
      }
    | undefined;

  if (!row) {
    res.status(404).json({ error: "Event not found" });
    return;
  }

  res.json({
    id: row.id,
    type: row.type,
    payload: JSON.parse(row.payload),
    status: row.status,
    createdAt: row.created_at,
  });
});

// ── POST /events/:id/replay ───────────────────────────────────────────────────
eventsRouter.post("/:id/replay", (req: Request, res: Response) => {
  const event = db
    .prepare("SELECT * FROM events WHERE id = ?")
    .get(req.params.id) as { id: string; status: string } | undefined;

  if (!event) {
    res.status(404).json({ error: "Event not found" });
    return;
  }

  if (event.status !== "dead_lettered" && event.status !== "failed") {
    res.status(400).json({
      error: `Only 'dead_lettered' or 'failed' events can be replayed. Current status: '${event.status}'.`,
    });
    return;
  }

  // Determine target endpoint: from body or latest delivery attempt
  let targetEndpointId = req.body?.endpointId;
  if (!targetEndpointId) {
    const lastDelivery = db
      .prepare(
        "SELECT endpoint_id FROM deliveries WHERE event_id = ? ORDER BY attempted_at DESC LIMIT 1"
      )
      .get(event.id) as { endpoint_id: string } | undefined;
    targetEndpointId = lastDelivery?.endpoint_id;
  }

  if (!targetEndpointId) {
    res.status(400).json({
      error: "No endpoint found for replay. Provide { endpointId } in request body.",
    });
    return;
  }

  const endpoint = db
    .prepare("SELECT id, is_active FROM endpoints WHERE id = ?")
    .get(targetEndpointId) as { id: string; is_active: number } | undefined;

  if (!endpoint) {
    res.status(404).json({ error: "Target endpoint not found" });
    return;
  }

  if (endpoint.is_active !== 1) {
    res.status(400).json({ error: "Target endpoint is inactive" });
    return;
  }

  // Enqueue new delivery job starting at attempt 1
  enqueueDelivery(event.id, targetEndpointId);

  res.json({
    ok: true,
    eventId: event.id,
    status: "delivering",
  });
});
