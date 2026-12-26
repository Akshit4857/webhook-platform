import { Router, Request, Response } from "express";

export const mockRouter = Router();

// Tracks per-event attempt counts for /mock/flaky so each event fails twice then succeeds on 3rd try
const flakyAttempts = new Map<string, number>();

/** Always returns 200 OK for happy-path webhook delivery demos. */
mockRouter.post("/success", (req: Request, res: Response) => {
  const webhookId = req.header("X-Webhook-Id") ?? "unknown";
  console.log(`[mock] POST /mock/success webhookId=${webhookId} -> 200 OK`);
  res.status(200).json({
    ok: true,
    mode: "success",
    webhookId,
  });
});

/** Fails with 500 on the first 2 attempts per X-Webhook-Id, then returns 200 OK on the 3rd. */
mockRouter.post("/flaky", (req: Request, res: Response) => {
  const webhookId = req.header("X-Webhook-Id") ?? "default";
  const attempt = (flakyAttempts.get(webhookId) ?? 0) + 1;

  if (attempt <= 2) {
    flakyAttempts.set(webhookId, attempt);
    console.log(`[mock] POST /mock/flaky webhookId=${webhookId} attempt=${attempt} -> 500`);
    res.status(500).json({
      ok: false,
      mode: "flaky",
      attempt,
      message: "Simulated transient failure (succeeds on 3rd attempt)",
    });
    return;
  }

  flakyAttempts.delete(webhookId);
  console.log(`[mock] POST /mock/flaky webhookId=${webhookId} attempt=${attempt} -> 200 OK`);
  res.status(200).json({
    ok: true,
    mode: "flaky",
    attempt,
    message: "Recovered on 3rd attempt",
  });
});

/** Always returns 500 so events exhaust retries and land in the dead-letter queue. */
mockRouter.post("/fail", (req: Request, res: Response) => {
  const webhookId = req.header("X-Webhook-Id") ?? "unknown";
  console.log(`[mock] POST /mock/fail webhookId=${webhookId} -> 500`);
  res.status(500).json({
    ok: false,
    mode: "fail",
    message: "Simulated permanent failure",
  });
});
