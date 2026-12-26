import { Router, Request, Response } from "express";
import { db } from "../db";

export const deadLettersRouter = Router();

interface DeadLetterRow {
  id: string;
  type: string;
  payload: string;
  status: string;
  created_at: string;
  last_error: string | null;
  last_http_status: number | null;
  last_attempted_at: string | null;
  endpoint_id: string | null;
  total_attempts: number | null;
}

// ── GET /dead-letters ─────────────────────────────────────────────────────────
deadLettersRouter.get("/", (_req: Request, res: Response) => {
  const rows = db
    .prepare(
      `SELECT e.id, e.type, e.payload, e.status, e.created_at,
              d.error_message AS last_error,
              d.http_status AS last_http_status,
              d.attempted_at AS last_attempted_at,
              d.endpoint_id,
              d.attempt AS total_attempts
       FROM events e
       LEFT JOIN deliveries d ON d.event_id = e.id AND d.id = (
         SELECT id FROM deliveries WHERE event_id = e.id ORDER BY attempted_at DESC LIMIT 1
       )
       WHERE e.status IN ('dead_lettered', 'failed')
       ORDER BY e.created_at DESC`
    )
    .all() as DeadLetterRow[];

  res.json(
    rows.map((row) => ({
      id: row.id,
      type: row.type,
      payload: JSON.parse(row.payload),
      status: row.status,
      createdAt: row.created_at,
      lastError: row.last_error,
      lastHttpStatus: row.last_http_status,
      lastAttemptedAt: row.last_attempted_at,
      endpointId: row.endpoint_id,
      totalAttempts: row.total_attempts ?? 5,
    }))
  );
});
