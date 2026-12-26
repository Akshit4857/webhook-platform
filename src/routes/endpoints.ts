import { Router, Request, Response } from "express";
import { randomUUID, randomBytes } from "crypto";
import { db } from "../db";
import { createEndpointSchema } from "../schemas";

export const endpointsRouter = Router();

// Row type returned from SQLite
interface EndpointRow {
  id: string;
  url: string;
  secret: string;
  is_active: number;
  created_at: string;
}

// ── POST /endpoints ───────────────────────────────────────────────────────────
endpointsRouter.post("/", (req: Request, res: Response) => {
  const parsed = createEndpointSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: "Validation failed",
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const { url } = parsed.data;
  const id = randomUUID();
  const secret = randomBytes(32).toString("hex"); // 64-char hex string
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO endpoints (id, url, secret, is_active, created_at)
     VALUES (?, ?, ?, 1, ?)`
  ).run(id, url, secret, createdAt);

  // Return secret ONLY on create
  res.status(201).json({
    id,
    url,
    secret,
    isActive: true,
    createdAt,
  });
});

// ── GET /endpoints ────────────────────────────────────────────────────────────
endpointsRouter.get("/", (_req: Request, res: Response) => {
  const rows = db
    .prepare("SELECT id, url, is_active, created_at FROM endpoints ORDER BY created_at DESC")
    .all() as Pick<EndpointRow, "id" | "url" | "is_active" | "created_at">[];

  res.json(
    rows.map((r) => ({
      id: r.id,
      url: r.url,
      isActive: r.is_active === 1,
      createdAt: r.created_at,
    }))
  );
});

// ── GET /endpoints/:id ────────────────────────────────────────────────────────
endpointsRouter.get("/:id", (req: Request, res: Response) => {
  const row = db
    .prepare("SELECT id, url, is_active, created_at FROM endpoints WHERE id = ?")
    .get(req.params.id) as
    | Pick<EndpointRow, "id" | "url" | "is_active" | "created_at">
    | undefined;

  if (!row) {
    res.status(404).json({ error: "Endpoint not found" });
    return;
  }

  res.json({
    id: row.id,
    url: row.url,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
  });
});

// ── PATCH /endpoints/:id ──────────────────────────────────────────────────────
endpointsRouter.patch("/:id", (req: Request, res: Response) => {
  const row = db
    .prepare("SELECT * FROM endpoints WHERE id = ?")
    .get(req.params.id) as EndpointRow | undefined;

  if (!row) {
    res.status(404).json({ error: "Endpoint not found" });
    return;
  }

  let newUrl = row.url;
  if (typeof req.body.url === "string") {
    if (!req.body.url.startsWith("http://") && !req.body.url.startsWith("https://")) {
      res.status(400).json({ error: "url must be a valid http or https URL" });
      return;
    }
    newUrl = req.body.url;
  }

  const newIsActive =
    typeof req.body.isActive === "boolean"
      ? req.body.isActive
        ? 1
        : 0
      : row.is_active;

  db.prepare("UPDATE endpoints SET url = ?, is_active = ? WHERE id = ?").run(
    newUrl,
    newIsActive,
    row.id
  );

  res.json({
    id: row.id,
    url: newUrl,
    isActive: newIsActive === 1,
    createdAt: row.created_at,
  });
});
