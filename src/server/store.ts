import { randomUUID } from "node:crypto";
import { dayKeyOf } from "../shared/datetime.ts";
import { getDb } from "./db.ts";
import type { DaylineEvent, EventDraft, PendingItem, EventSeries, EventStatus } from "../shared/types.ts";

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
  series_id: string | null;
  remind_before_min: number | null;
  reminded_at: string | null;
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
    seriesId: row.series_id ?? null,
    remindBeforeMin: row.remind_before_min === null ? null : Number(row.remind_before_min),
    remindedAt: row.reminded_at ?? null,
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

/** 搜索：标题和备注里找，最近的优先 */
export function searchEvents(query: string, limit = 40): DaylineEvent[] {
  const needle = `%${query.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
  const rows = getDb()
    .prepare(
      `SELECT * FROM events
        WHERE title LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\'
        ORDER BY start_ms DESC
        LIMIT ?`,
    )
    .all(needle, needle, limit) as unknown as EventRow[];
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
        (id, title, start_ms, end_ms, all_day, day_key, notes, status, source, source_ref, tags, batch_id, note_path, series_id, remind_before_min, reminded_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      event.notePath,
      event.seriesId,
      event.remindBeforeMin,
      event.remindedAt,
      event.createdAt,
      event.updatedAt,
    );
}

/** 重复展开用：同一系列同一时刻已存在就跳过，不报错 */
export function insertEventIfAbsent(event: DaylineEvent): boolean {
  const res = getDb()
    .prepare(
      `INSERT OR IGNORE INTO events
        (id, title, start_ms, end_ms, all_day, day_key, notes, status, source, source_ref, tags, batch_id, note_path, series_id, remind_before_min, reminded_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      event.notePath,
      event.seriesId,
      event.remindBeforeMin,
      event.remindedAt,
      event.createdAt,
      event.updatedAt,
    );
  return Number(res.changes) > 0;
}

/** 备份用：整库读出来 */export function listAllEvents(): DaylineEvent[] {
  const rows = getDb()
    .prepare(`SELECT * FROM events ORDER BY start_ms ASC`)
    .all() as unknown as EventRow[];
  return rows.map(rowToEvent);
}

export function listAllSeries(): EventSeries[] {
  const rows = getDb()
    .prepare(`SELECT * FROM event_series ORDER BY created_at ASC`)
    .all() as unknown as SeriesRow[];
  return rows.map(rowToSeries);
}

export function listAllSkips(): { seriesId: string; startMs: number }[] {
  const rows = getDb()
    .prepare(`SELECT series_id, start_ms FROM event_series_skips`)
    .all() as unknown as { series_id: string; start_ms: number }[];
  return rows.map((row) => ({ seriesId: row.series_id, startMs: Number(row.start_ms) }));
}

/** 恢复备份时先清空；只清这三张表，设置另走 */
export function clearAllData(): void {
  const db = getDb();
  db.exec(`DELETE FROM events`);
  db.exec(`DELETE FROM event_series`);
  db.exec(`DELETE FROM event_series_skips`);
  db.exec(`DELETE FROM pending`);
  db.exec(`DELETE FROM batches`);
}

export function insertSkipRow(seriesId: string, startMs: number): void {
  getDb()
    .prepare(`INSERT OR IGNORE INTO event_series_skips (series_id, start_ms) VALUES (?, ?)`)
    .run(seriesId, startMs);
}

export interface EventPatch {
  title?: string;
  startMs?: number;
  endMs?: number;
  allDay?: boolean;
  notes?: string;
  status?: EventStatus;
  tags?: string[];
  remindBeforeMin?: number | null;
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
  // 改了时间或提醒设置，之前的「已提醒」标记就作废，否则新时间不会响
  if (patch.startMs !== undefined || patch.remindBeforeMin !== undefined) {
    next.remindedAt = null;
  }
  getDb()
    .prepare(
      `UPDATE events SET title=?, start_ms=?, end_ms=?, all_day=?, day_key=?, notes=?, status=?, tags=?, remind_before_min=?, reminded_at=?, updated_at=? WHERE id=?`,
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
      next.remindBeforeMin,
      next.remindedAt,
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

// ---------------------------------------------------------------- 提醒与推送记录

/** 到点该提醒的事件（窗口由调用方给，避免服务重启后漏掉） */
export function listDueReminders(now: number, windowMs: number, includeSent = false): DaylineEvent[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM events
        WHERE remind_before_min IS NOT NULL ${includeSent ? "" : "AND reminded_at IS NULL"}
          AND status = 'planned' AND all_day = 0
          AND (start_ms - remind_before_min * 60000) <= ?
          AND (start_ms - remind_before_min * 60000) > ?`,
    )
    .all(now, now - windowMs) as unknown as EventRow[];
  return rows.map(rowToEvent);
}

export function markReminded(id: string, atIso: string): void {
  getDb().prepare(`UPDATE events SET reminded_at = ? WHERE id = ?`).run(atIso, id);
}

export function logPush(
  kind: string,
  title: string,
  status: "sent" | "skipped" | "failed",
): void {
  const now = new Date();
  getDb()
    .prepare(`INSERT INTO push_log (id, at, day_key, kind, title, status) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(randomUUID(), now.toISOString(), dayKeyOf(now.getTime()), kind, title, status);
}

/** 当天已经算掉的推送条数（只数真正发出去的） */
export function countPushesToday(dayKey: string, kind?: string): number {
  const row = kind
    ? getDb()
        .prepare(`SELECT COUNT(*) AS n FROM push_log WHERE day_key = ? AND kind = ? AND status = 'sent'`)
        .get(dayKey, kind)
    : getDb()
        .prepare(`SELECT COUNT(*) AS n FROM push_log WHERE day_key = ? AND status = 'sent'`)
        .get(dayKey);
  return Number((row as { n: number }).n);
}

// ---------------------------------------------------------------- series

interface SeriesRow {
  id: string;
  created_at: string;
  title: string;
  start_ms: number;
  end_ms: number;
  all_day: number;
  notes: string;
  tags: string;
  source: string;
  source_ref: string | null;
  rule: string;
  until_ms: number | null;
  active: number;
}

function rowToSeries(row: SeriesRow): EventSeries {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags);
    if (Array.isArray(parsed)) tags = parsed.filter((t): t is string => typeof t === "string");
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    createdAt: row.created_at,
    title: row.title,
    startMs: Number(row.start_ms),
    endMs: Number(row.end_ms),
    allDay: Number(row.all_day) !== 0,
    notes: row.notes,
    tags,
    source: row.source,
    sourceRef: row.source_ref,
    rule: row.rule as EventSeries["rule"],
    untilMs: row.until_ms === null ? null : Number(row.until_ms),
    active: Number(row.active) !== 0,
  };
}

export function insertSeries(series: EventSeries): void {
  getDb()
    .prepare(
      `INSERT INTO event_series
        (id, created_at, title, start_ms, end_ms, all_day, notes, tags, source, source_ref, rule, until_ms, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      series.id,
      series.createdAt,
      series.title,
      series.startMs,
      series.endMs,
      series.allDay ? 1 : 0,
      series.notes,
      JSON.stringify(series.tags),
      series.source,
      series.sourceRef,
      series.rule,
      series.untilMs,
      series.active ? 1 : 0,
    );
}

export function getSeries(id: string): EventSeries | null {
  const row = getDb().prepare(`SELECT * FROM event_series WHERE id = ?`).get(id) as unknown as
    | SeriesRow
    | undefined;
  return row ? rowToSeries(row) : null;
}

export function listActiveSeries(): EventSeries[] {
  const rows = getDb()
    .prepare(`SELECT * FROM event_series WHERE active = 1`)
    .all() as unknown as SeriesRow[];
  return rows.map(rowToSeries);
}

export function setSeriesActive(id: string, active: boolean): void {
  getDb().prepare(`UPDATE event_series SET active = ? WHERE id = ?`).run(active ? 1 : 0, id);
}

export function addSeriesSkip(seriesId: string, startMs: number): void {
  getDb()
    .prepare(`INSERT OR IGNORE INTO event_series_skips (series_id, start_ms) VALUES (?, ?)`)
    .run(seriesId, startMs);
}

export function listSeriesSkips(seriesId: string): Set<number> {
  const rows = getDb()
    .prepare(`SELECT start_ms FROM event_series_skips WHERE series_id = ?`)
    .all(seriesId) as unknown as { start_ms: number }[];
  return new Set(rows.map((row) => Number(row.start_ms)));
}

/** 停掉重复时保留已经过去的，只删未来尚未发生的 */
export function deleteSeriesOccurrencesFrom(seriesId: string, fromMs: number): number {
  const res = getDb()
    .prepare(`DELETE FROM events WHERE series_id = ? AND start_ms >= ?`)
    .run(seriesId, fromMs);
  return Number(res.changes);
}
