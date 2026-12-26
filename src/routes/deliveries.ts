import { Router, Request, Response } from "express";
import { db } from "../db";
import { createDeliverySchema } from "../schemas";
import { enqueueDelivery, MAX_ATTEMPTS } from "../services/delivery";

export const deliveriesRouter = Router();

interface DeliveryDbRow {
  id: string;
  event_id: string;
  endpoint_id: string;
  status: "success" | "failed";
  http_status: number | null;
  error_message: string | null;
  attempted_at: string;
  duration_ms: number;
  attempt: number;
}

// ── POST /deliveries ──────────────────────────────────────────────────────────
deliveriesRouter.post("/", (req: Request, res: Response) => {
  const parsed = createDeliverySchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: "Validation failed",
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const { eventId, endpointId } = parsed.data;

  // Validate event exists
  const event = db.prepare("SELECT id FROM events WHERE id = ?").get(eventId);
  if (!event) {
    res.status(404).json({ error: "Event not found" });
    return;
  }

  // Validate endpoint exists
  const endpoint = db
    .prepare("SELECT id, is_active FROM endpoints WHERE id = ?")
    .get(endpointId) as { id: string; is_active: number } | undefined;

  if (!endpoint) {
    res.status(404).json({ error: "Endpoint not found" });
    return;
  }

  if (endpoint.is_active !== 1) {
    res.status(400).json({ error: "Endpoint is inactive" });
    return;
  }

  // Enqueue delivery job (starts attempt 1 immediately on next tick)
  enqueueDelivery(eventId, endpointId);

  res.status(202).json({
    message: "Delivery job enqueued",
    eventId,
    endpointId,
    status: "enqueued",
    maxAttempts: MAX_ATTEMPTS,
  });
});

// ── GET /deliveries?eventId=... ───────────────────────────────────────────────
deliveriesRouter.get("/", (req: Request, res: Response) => {
  const eventId = req.query.eventId as string | undefined;

  const query = eventId
    ? "SELECT * FROM deliveries WHERE event_id = ? ORDER BY attempted_at DESC"
    : "SELECT * FROM deliveries ORDER BY attempted_at DESC";

  const rows = (
    eventId ? db.prepare(query).all(eventId) : db.prepare(query).all()
  ) as DeliveryDbRow[];

  res.json(
    rows.map((row) => ({
      id: row.id,
      eventId: row.event_id,
      endpointId: row.endpoint_id,
      status: row.status,
      httpStatus: row.http_status,
      errorMessage: row.error_message,
      attemptedAt: row.attempted_at,
      durationMs: row.duration_ms,
      attempt: row.attempt ?? 1,
    }))
  );
});
