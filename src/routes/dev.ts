import { Router, Request, Response } from "express";
import { db } from "../db";
import { signTestSchema } from "../schemas";
import { signPayload, verifySignature } from "../lib/signature";

export const devRouter = Router();

// ── POST /dev/sign-test ────────────────────────────────────────────────────────
devRouter.post("/sign-test", (req: Request, res: Response) => {
  const parsed = signTestSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: "Validation failed",
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const { endpointId, payload } = parsed.data;

  const endpoint = db
    .prepare("SELECT secret FROM endpoints WHERE id = ?")
    .get(endpointId) as { secret: string } | undefined;

  if (!endpoint) {
    res.status(404).json({ error: "Endpoint not found" });
    return;
  }

  const signed = signPayload(endpoint.secret, payload);
  const verified = verifySignature(endpoint.secret, signed.body, signed.headerValue);

  res.json({
    headerValue: signed.headerValue,
    verified,
  });
});
