import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 项目根目录，MCP 客户端用别的 cwd 拉起进程时也能找到同一个库 */
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS events (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  start_ms   INTEGER NOT NULL,
  end_ms     INTEGER NOT NULL,
  all_day    INTEGER NOT NULL DEFAULT 0,
  day_key    TEXT NOT NULL,
  notes      TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'planned',
  source     TEXT NOT NULL DEFAULT 'manual',
  source_ref TEXT,
  tags       TEXT NOT NULL DEFAULT '[]',
  batch_id   TEXT,
  note_path  TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_start ON events(start_ms);
CREATE INDEX IF NOT EXISTS idx_events_day ON events(day_key);

CREATE TABLE IF NOT EXISTS pending (
  id         TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'open',
  reason     TEXT NOT NULL DEFAULT 'overlap',
  incoming   TEXT NOT NULL,
  conflicts  TEXT NOT NULL,
  source     TEXT NOT NULL DEFAULT 'manual'
);

CREATE TABLE IF NOT EXISTS batches (
  id         TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  label      TEXT NOT NULL,
  ops        TEXT NOT NULL DEFAULT '[]',
  undone     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** 老库升级：表结构是 CREATE TABLE IF NOT EXISTS 建的，加列必须单独补 */
function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string): void {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[];
  if (!rows.some((row) => row.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function resolveDbPath(): string {
  const configured = process.env.DAYLINE_DB;
  if (configured) return path.resolve(configured);
  return path.join(projectRoot, "data", "dayline.db");
}

let cached: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (cached) return cached;
  const file = resolveDbPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // WAL 让网页进程和 MCP 进程可以同时读写同一个文件
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  ensureColumn(db, "events", "note_path", "TEXT");
  ensureColumn(db, "pending", "reason", "TEXT NOT NULL DEFAULT 'overlap'");
  cached = db;
  return db;
}

/** 测试用：换一个库文件 */
export function resetDbForTests(): void {
  cached?.close();
  cached = null;
}
