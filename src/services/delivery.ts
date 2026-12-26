import { randomUUID } from "crypto";
import { db } from "../db";
import { signPayload } from "../lib/signature";

export const MAX_ATTEMPTS = 5;

export interface DeliveryRecord {
  id: string;
  eventId: string;
  endpointId: string;
  status: "success" | "failed";
  httpStatus: number | null;
  errorMessage: string | null;
  attemptedAt: string;
  durationMs: number;
  attempt: number;
}

export interface DeliverEventResult {
  delivery?: DeliveryRecord;
  eventStatus?: "pending" | "delivering" | "delivered" | "failed" | "dead_lettered";
  skipped?: boolean;
  reason?: string;
  notFound?: "event" | "endpoint";
}

/**
 * Calculates exponential backoff in seconds:
 * Attempt 1 -> 2^0 = 1s
 * Attempt 2 -> 2^1 = 2s
 * Attempt 3 -> 2^2 = 4s
 * Attempt 4 -> 2^3 = 8s
 */
export function getBackoffDelaySeconds(attempt: number): number {
  return Math.pow(2, attempt - 1);
}

/**
 * Executes a single delivery attempt for an event to an endpoint.
 * On failure, if retryable and attempt < MAX_ATTEMPTS, automatically schedules the next attempt.
 */
export async function deliverEventToEndpoint(
  eventId: string,
  endpointId: string,
  attempt = 1
): Promise<DeliverEventResult> {
  const event = db
    .prepare("SELECT * FROM events WHERE id = ?")
    .get(eventId) as
    | {
        id: string;
        type: string;
        payload: string;
        status: string;
        created_at: string;
      }
    | undefined;

  if (!event) {
    console.warn(`[Delivery] Event ${eventId} not found.`);
    return { notFound: "event" };
  }

  const endpoint = db
    .prepare("SELECT * FROM endpoints WHERE id = ?")
    .get(endpointId) as
    | {
        id: string;
        url: string;
        secret: string;
        is_active: number;
        created_at: string;
      }
    | undefined;

  if (!endpoint) {
    console.warn(`[Delivery] Endpoint ${endpointId} not found.`);
    return { notFound: "endpoint" };
  }

  if (endpoint.is_active !== 1) {
    console.warn(`[Delivery] Endpoint ${endpointId} is inactive. Skipping delivery.`);
    return {
      skipped: true,
      reason: "Endpoint is inactive",
    };
  }

  const parsedPayload = JSON.parse(event.payload);
  const { headerValue, body } = signPayload(endpoint.secret, parsedPayload);

  const deliveryId = randomUUID();
  const attemptedAt = new Date().toISOString();
  const startTime = Date.now();

  let deliveryStatus: "success" | "failed" = "failed";
  let httpStatus: number | null = null;
  let errorMessage: string | null = null;
  let eventStatus: "pending" | "delivering" | "delivered" | "failed" | "dead_lettered" = "delivering";

  try {
    const response = await fetch(endpoint.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Webhook-Signature": headerValue,
        "X-Webhook-Id": event.id,
        "X-Webhook-Type": event.type,
      },
      body,
      signal: AbortSignal.timeout(10000), // 10 second timeout
    });

    httpStatus = response.status;

    if (response.status >= 200 && response.status < 300) {
      deliveryStatus = "success";
      eventStatus = "delivered";
      errorMessage = null;
    } else {
      deliveryStatus = "failed";
      errorMessage = response.statusText
        ? `HTTP ${response.status}: ${response.statusText}`
        : `HTTP ${response.status}`;
    }
  } catch (err: unknown) {
    deliveryStatus = "failed";
    httpStatus = null;
    if (err instanceof Error) {
      errorMessage =
        err.name === "TimeoutError"
          ? "Request timed out after 10000ms"
          : err.message;
    } else {
      errorMessage = "Unknown network error";
    }
  }

  const durationMs = Date.now() - startTime;

  // Insert delivery attempt into SQLite
  db.prepare(
    `INSERT INTO deliveries (
      id, event_id, endpoint_id, status, http_status, error_message, attempted_at, duration_ms, attempt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    deliveryId,
    event.id,
    endpoint.id,
    deliveryStatus,
    httpStatus,
    errorMessage,
    attemptedAt,
    durationMs,
    attempt
  );

  const httpDisplay = httpStatus !== null ? httpStatus : "n/a";
  console.log(
    `[delivery] event=${event.id} attempt=${attempt} status=${deliveryStatus} http=${httpDisplay} duration=${durationMs}ms`
  );

  if (deliveryStatus === "success") {
    eventStatus = "delivered";
    db.prepare("UPDATE events SET status = ? WHERE id = ?").run(eventStatus, event.id);
    console.log(
      `[Delivery Success] Event: ${event.id} -> Endpoint: ${endpoint.url} | Attempt: ${attempt}/${MAX_ATTEMPTS} | HTTP ${httpStatus} (${durationMs}ms)`
    );
  } else {
    // Retry on network errors (httpStatus === null), server errors (5xx), or rate limits (429)
    const isRetryable = httpStatus === null || httpStatus >= 500 || httpStatus === 429;

    if (isRetryable && attempt < MAX_ATTEMPTS) {
      eventStatus = "delivering";
      db.prepare("UPDATE events SET status = ? WHERE id = ?").run(eventStatus, event.id);

      const delaySec = getBackoffDelaySeconds(attempt);
      console.log(
        `[Delivery Failed] Event: ${event.id} | Attempt: ${attempt}/${MAX_ATTEMPTS} | Status: ${httpStatus ?? "Network Error"} (${errorMessage}) | Next retry in ${delaySec}s`
      );

      scheduleDelivery(event.id, endpoint.id, attempt + 1, delaySec * 1000);
    } else if (attempt >= MAX_ATTEMPTS) {
      eventStatus = "dead_lettered";
      db.prepare("UPDATE events SET status = ? WHERE id = ?").run(eventStatus, event.id);
      console.log(
        `[Dead Letter] ⚠️ Event: ${event.id} reached MAX_ATTEMPTS (${MAX_ATTEMPTS}) without success. Moved to dead_lettered queue.`
      );
    } else {
      eventStatus = "failed";
      db.prepare("UPDATE events SET status = ? WHERE id = ?").run(eventStatus, event.id);
      console.log(
        `[Delivery Final Failure] Event: ${event.id} | Non-retryable HTTP ${httpStatus}. Marked as failed.`
      );
    }
  }

  return {
    delivery: {
      id: deliveryId,
      eventId: event.id,
      endpointId: endpoint.id,
      status: deliveryStatus,
      httpStatus,
      errorMessage,
      attemptedAt,
      durationMs,
      attempt,
    },
    eventStatus,
  };
}

/**
 * In-process job queue using setTimeout:
 * Schedules a delivery attempt after delayMs milliseconds.
 */
export function scheduleDelivery(
  eventId: string,
  endpointId: string,
  attempt = 1,
  delayMs = 0
): void {
  if (delayMs <= 0) {
    setImmediate(() => {
      deliverEventToEndpoint(eventId, endpointId, attempt).catch((err) => {
        console.error(`[Delivery Error] Unexpected error delivering event ${eventId}:`, err);
      });
    });
  } else {
    setTimeout(() => {
      deliverEventToEndpoint(eventId, endpointId, attempt).catch((err) => {
        console.error(`[Delivery Error] Unexpected error delivering event ${eventId}:`, err);
      });
    }, delayMs);
  }
}

/**
 * Enqueues an initial delivery job (runs immediately on next tick)
 * and sets event.status to 'delivering'.
 */
export function enqueueDelivery(eventId: string, endpointId: string): void {
  console.log(`[Queue] Enqueuing delivery job for Event: ${eventId} -> Endpoint: ${endpointId}`);
  db.prepare("UPDATE events SET status = 'delivering' WHERE id = ?").run(eventId);
  scheduleDelivery(eventId, endpointId, 1, 0);
}
