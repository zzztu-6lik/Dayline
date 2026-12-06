import { randomUUID } from "node:crypto";
import { dayKeyOf } from "../shared/datetime.ts";
import { getDb } from "./db.ts";
import type { DaylineEvent, EventDraft, PendingItem, EventStatus } from "../shared/types.ts";

interface EventRow {
  id: string;
  title: string;
  start_ms: number;
  end_ms: number;
  all_day: number;
  day_key: string;
  notes: string;
  status: string;
  source: string;
  source_ref: string | null;
  tags: string;
  batch_id: string | null;
  note_path: string | null;
  created_at: string;
  updated_at: string;
}

interface PendingRow {
  id: string;
  created_at: string;
  status: string;
  reason: string | null;
  incoming: string;
  conflicts: string;
  source: string;
}

function rowToEvent(row: EventRow): DaylineEvent {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags);
    if (Array.isArray(parsed)) tags = parsed.filter((t): t is string => typeof t === "string");
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    title: row.title,
    startMs: Number(row.start_ms),
    endMs: Number(row.end_ms),
    allDay: Number(row.all_day) !== 0,
    dayKey: row.day_key,
    notes: row.notes,
    status: (row.status as EventStatus) ?? "planned",
    source: row.source,
    sourceRef: row.source_ref,
    tags,
    batchId: row.batch_id,
    notePath: row.note_path ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToPending(row: PendingRow): PendingItem {
  return {
    id: row.id,
    createdAt: row.created_at,
    status: (row.status as PendingItem["status"]) ?? "open",
    reason: (row.reason as PendingItem["reason"]) ?? "overlap",
    incoming: JSON.parse(row.incoming) as EventDraft,
    conflicts: JSON.parse(row.conflicts) as DaylineEvent[],
    source: row.source,
  };
}

export function listEvents(fromMs: number, toMs: number): DaylineEvent[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM events WHERE end_ms > ? AND start_ms < ? ORDER BY start_ms ASC`,
    )
    .all(fromMs, toMs) as unknown as EventRow[];
  return rows.map(rowToEvent);
}

export function listEventsByDayKey(dayKey: string): DaylineEvent[] {
  const rows = getDb()
    .prepare(`SELECT * FROM events WHERE day_key = ? ORDER BY all_day DESC, start_ms ASC`)
    .all(dayKey) as unknown as EventRow[];
  return rows.map(rowToEvent);
}

export function getEvent(id: string): DaylineEvent | null {
  const row = getDb().prepare(`SELECT * FROM events WHERE id = ?`).get(id) as unknown as
    | EventRow
    | undefined;
  return row ? rowToEvent(row) : null;
}

export function insertEvent(event: DaylineEvent): void {
  getDb()
    .prepare(
      `INSERT INTO events
        (id, title, start_ms, end_ms, all_day, day_key, notes, status, source, source_ref, tags, batch_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      event.id,
      event.title,
      event.startMs,
      event.endMs,
      event.allDay ? 1 : 0,
      event.dayKey,
      event.notes,
      event.status,
      event.source,
      event.sourceRef,
      JSON.stringify(event.tags),
      event.batchId,
      event.createdAt,
      event.updatedAt,
    );
}

export interface EventPatch {
  title?: string;
  startMs?: number;
  endMs?: number;
  allDay?: boolean;
  notes?: string;
  status?: EventStatus;
  tags?: string[];
}

export function updateEvent(id: string, patch: EventPatch): DaylineEvent | null {
  const current = getEvent(id);
  if (!current) return null;
  const next: DaylineEvent = {
    ...current,
    ...patch,
    tags: patch.tags ?? current.tags,
    updatedAt: new Date().toISOString(),
  };
  if (patch.startMs !== undefined || patch.allDay !== undefined) {
    next.dayKey = dayKeyOf(next.startMs);
  }
  getDb()
    .prepare(
      `UPDATE events SET title=?, start_ms=?, end_ms=?, all_day=?, day_key=?, notes=?, status=?, tags=?, updated_at=? WHERE id=?`,
    )
    .run(
      next.title,
      next.startMs,
      next.endMs,
      next.allDay ? 1 : 0,
      next.dayKey,
      next.notes,
      next.status,
      JSON.stringify(next.tags),
      next.updatedAt,
      id,
    );
  return next;
}

export function deleteEvent(id: string): boolean {
  const res = getDb().prepare(`DELETE FROM events WHERE id = ?`).run(id);
  return Number(res.changes) > 0;
}

/** 只动笔记指针，不碰事件本身 */
export function setNotePath(id: string, notePath: string | null): void {
  getDb()
    .prepare(`UPDATE events SET note_path = ?, updated_at = ? WHERE id = ?`)
    .run(notePath, new Date().toISOString(), id);
}

/** MCP 里模型只看得到短 id，这里按前缀找回来 */
export function findEventsByIdPrefix(prefix: string): DaylineEvent[] {
  const rows = getDb()
    .prepare(`SELECT * FROM events WHERE id LIKE ? LIMIT 5`)
    .all(`${prefix}%`) as unknown as EventRow[];
  return rows.map(rowToEvent);
}

// ---------------------------------------------------------------- pending

export function listPending(status: PendingItem["status"] | "all" = "open"): PendingItem[] {
  const rows =
    status === "all"
      ? (getDb().prepare(`SELECT * FROM pending ORDER BY created_at ASC`).all() as unknown as PendingRow[])
      : (getDb().prepare(`SELECT * FROM pending WHERE status = ? ORDER BY created_at ASC`).all(
          status,
        ) as unknown as PendingRow[]);
  return rows.map(rowToPending);
}

export function getPending(id: string): PendingItem | null {
  const row = getDb().prepare(`SELECT * FROM pending WHERE id = ?`).get(id) as unknown as
    | PendingRow
    | undefined;
  return row ? rowToPending(row) : null;
}

/** 命令行里只会念短 id，这里按前缀找回来 */
export function findPendingByIdPrefix(prefix: string): PendingItem[] {
  const rows = getDb()
    .prepare(`SELECT * FROM pending WHERE id LIKE ? LIMIT 5`)
    .all(`${prefix}%`) as unknown as PendingRow[];
  return rows.map(rowToPending);
}

export function insertPending(item: PendingItem): void {
  getDb()
    .prepare(
      `INSERT INTO pending (id, created_at, status, reason, incoming, conflicts, source) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      item.id,
      item.createdAt,
      item.status,
      item.reason,
      JSON.stringify(item.incoming),
      JSON.stringify(item.conflicts),
      item.source,
    );
}

export function setPendingStatus(id: string, status: PendingItem["status"]): void {
  getDb().prepare(`UPDATE pending SET status = ? WHERE id = ?`).run(status, id);
}

// ---------------------------------------------------------------- batches

export interface BatchOp {
  type: "insert" | "delete";
  row: DaylineEvent;
}

export interface Batch {
  id: string;
  createdAt: string;
  label: string;
  ops: BatchOp[];
  undone: boolean;
}

interface BatchRow {
  id: string;
  created_at: string;
  label: string;
  ops: string;
  undone: number;
}

function rowToBatch(row: BatchRow): Batch {
  return {
    id: row.id,
    createdAt: row.created_at,
    label: row.label,
    ops: JSON.parse(row.ops) as BatchOp[],
    undone: Number(row.undone) !== 0,
  };
}

export function createBatch(label: string): Batch {
  const batch: Batch = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    label,
    ops: [],
    undone: false,
  };
  getDb()
    .prepare(`INSERT INTO batches (id, created_at, label, ops, undone) VALUES (?, ?, ?, ?, 0)`)
    .run(batch.id, batch.createdAt, batch.label, "[]");
  return batch;
}

export function getBatch(id: string): Batch | null {
  const row = getDb().prepare(`SELECT * FROM batches WHERE id = ?`).get(id) as unknown as
    | BatchRow
    | undefined;
  return row ? rowToBatch(row) : null;
}

export function recordOp(batchId: string, op: BatchOp): void {
  const batch = getBatch(batchId);
  if (!batch) return;
  const ops = [...batch.ops, op];
  getDb().prepare(`UPDATE batches SET ops = ? WHERE id = ?`).run(JSON.stringify(ops), batchId);
}

export function markBatchUndone(id: string): void {
  getDb().prepare(`UPDATE batches SET undone = 1 WHERE id = ?`).run(id);
}

export function listRecentBatches(limit = 20): Batch[] {
  const rows = getDb()
    .prepare(`SELECT * FROM batches ORDER BY created_at DESC LIMIT ?`)
    .all(limit) as unknown as BatchRow[];
  return rows.map(rowToBatch);
}
