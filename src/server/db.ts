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

CREATE TABLE IF NOT EXISTS event_series (
  id         TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  title      TEXT NOT NULL,
  start_ms   INTEGER NOT NULL,
  end_ms     INTEGER NOT NULL,
  all_day    INTEGER NOT NULL DEFAULT 0,
  notes      TEXT NOT NULL DEFAULT '',
  tags       TEXT NOT NULL DEFAULT '[]',
  source     TEXT NOT NULL DEFAULT 'manual',
  source_ref TEXT,
  rule       TEXT NOT NULL,
  until_ms   INTEGER,
  active     INTEGER NOT NULL DEFAULT 1
);

-- 删掉某一次重复时留个墓碑，重新展开时不再生成它
CREATE TABLE IF NOT EXISTS event_series_skips (
  series_id TEXT NOT NULL,
  start_ms  INTEGER NOT NULL,
  PRIMARY KEY (series_id, start_ms)
);

-- 每次真正发出去的推送都记一条，用来算当天的额度
CREATE TABLE IF NOT EXISTS push_log (
  id     TEXT PRIMARY KEY,
  at     TEXT NOT NULL,
  day_key TEXT NOT NULL,
  kind   TEXT NOT NULL,
  title  TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent'
);
CREATE INDEX IF NOT EXISTS idx_push_log_day ON push_log(day_key);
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
  ensureColumn(db, "events", "series_id", "TEXT");
  ensureColumn(db, "events", "remind_before_min", "INTEGER");
  ensureColumn(db, "events", "reminded_at", "TEXT");
  ensureColumn(db, "pending", "reason", "TEXT NOT NULL DEFAULT 'overlap'");
  // 重复展开必须幂等：同一个系列同一时刻只允许一条
  db.exec(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_events_series ON events(series_id, start_ms) WHERE series_id IS NOT NULL`,
  );
  cached = db;
  return db;
}

/** 测试用：换一个库文件 */
export function resetDbForTests(): void {
  cached?.close();
  cached = null;
}
