import Database from "better-sqlite3";
import path from "path";

const DB_PATH = path.join(process.cwd(), "events.db");

export const db = new Database(DB_PATH);

// Enable WAL mode for better concurrent read performance
db.pragma("journal_mode = WAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS events (
    id               TEXT PRIMARY KEY,
    type             TEXT NOT NULL,
    payload          TEXT NOT NULL,
    status           TEXT NOT NULL DEFAULT 'pending',
    created_at       TEXT NOT NULL,
    idempotency_key  TEXT UNIQUE
  )
`);

// Migration: add idempotency_key column if events table was created earlier
try {
  db.exec(`ALTER TABLE events ADD COLUMN idempotency_key TEXT`);
} catch {
  // column already exists
}
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_events_idempotency_key ON events (idempotency_key) WHERE idempotency_key IS NOT NULL`);

db.exec(`
  CREATE TABLE IF NOT EXISTS endpoints (
    id          TEXT PRIMARY KEY,
    url         TEXT NOT NULL,
    secret      TEXT NOT NULL,
    is_active   INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS deliveries (
    id             TEXT PRIMARY KEY,
    event_id       TEXT NOT NULL,
    endpoint_id    TEXT NOT NULL,
    status         TEXT NOT NULL,
    http_status    INTEGER,
    error_message  TEXT,
    attempted_at   TEXT NOT NULL,
    duration_ms    INTEGER NOT NULL,
    attempt        INTEGER NOT NULL DEFAULT 1
  )
`);

// Migration: add attempt column if deliveries table was created in Step 4
try {
  db.exec(`ALTER TABLE deliveries ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1`);
} catch {
  // column already exists
}
