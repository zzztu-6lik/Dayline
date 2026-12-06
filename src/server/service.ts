import { randomUUID } from "node:crypto";
import { DEFAULT_DURATION_MS, classify, sortEvents } from "../shared/conflict.ts";
import { DAY_MS, addDays, dayKeyOf, startOfDayMs } from "../shared/datetime.ts";
import type {
  Candidate,
  ClassifyKind,
  ConflictChoice,
  DaylineEvent,
  EventDraft,
  PendingItem,
} from "../shared/types.ts";
import * as store from "./store.ts";

export interface AddOutcome {
  kind: ClassifyKind;
  event: DaylineEvent | null;
  conflicts: DaylineEvent[];
  pendingId: string | null;
  batchId: string;
}

export interface AddOptions {
  batchId?: string;
  batchLabel?: string;
  source?: string;
  sourceRef?: string | null;
  tags?: string[];
}

/** 把草稿补全成一条可落库的事件。全天事件永远落在本地当天。 */
export function materialize(draft: EventDraft, options: AddOptions = {}): Omit<DaylineEvent, "id" | "batchId" | "createdAt" | "updatedAt"> {
  const allDay = !!draft.allDay;
  const startMs = allDay ? startOfDayMs(draft.startMs) : draft.startMs;
  const endMs = allDay
    ? startMs + DAY_MS
    : draft.endMs && draft.endMs > draft.startMs
      ? draft.endMs
      : draft.startMs + DEFAULT_DURATION_MS;
  return {
    title: draft.title.trim(),
    startMs,
    endMs,
    allDay,
    dayKey: dayKeyOf(startMs),
    notes: draft.notes ?? "",
    status: "planned",
    source: draft.source ?? options.source ?? "manual",
    sourceRef: draft.sourceRef ?? options.sourceRef ?? null,
    tags: [...(draft.tags ?? []), ...(options.tags ?? [])],
    notePath: null,
  };
}

/** 判定只需要看目标时间附近的事件，没必要把整库读出来。 */
function nearbyEvents(startMs: number): DaylineEvent[] {
  const from = startOfDayMs(startMs) - DAY_MS;
  const to = startOfDayMs(startMs) + 2 * DAY_MS;
  return store.listEvents(from, to);
}

/**
 * 唯一的写入口。
 * created / merged → 直接写入；duplicate → 跳过；conflict → 落进待定区，不写入。
 */
export function addEvent(draft: EventDraft, options: AddOptions = {}): AddOutcome {
  if (!draft.title || !draft.title.trim()) {
    throw new Error("事件标题不能为空");
  }
  const batchId = options.batchId ?? store.createBatch(options.batchLabel ?? "新增事件").id;
  const base = materialize(draft, options);
  const candidate: EventDraft = { ...base };
  const existing = nearbyEvents(base.startMs);
  const result = classify(candidate, existing);

  if (result.kind === "duplicate") {
    return { kind: "duplicate", event: null, conflicts: [], pendingId: null, batchId };
  }

  if (result.kind === "conflict" || result.kind === "similar") {
    const pending: PendingItem = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      status: "open",
      reason: result.kind === "similar" ? "similar" : "overlap",
      incoming: candidate,
      conflicts: result.conflicts,
      source: candidate.source ?? options.source ?? "manual",
    };
    store.insertPending(pending);
    return {
      kind: result.kind,
      event: null,
      conflicts: result.conflicts,
      pendingId: pending.id,
      batchId,
    };
  }

  const now = new Date().toISOString();
  const event: DaylineEvent = {
    ...base,
    id: randomUUID(),
    batchId,
    createdAt: now,
    updatedAt: now,
  };
  store.insertEvent(event);
  store.recordOp(batchId, { type: "insert", row: event });
  return { kind: result.kind, event, conflicts: [], pendingId: null, batchId };
}

export interface ResolveOutcome {
  ok: boolean;
  action: "created" | "replaced" | "discarded" | "missing";
  event: DaylineEvent | null;
  deleted: DaylineEvent[];
  reason?: string;
}

/** 用户回答「两个都留 / 替换 / 算了」之后落库。id 支持短前缀。 */
export function resolvePending(idOrPrefix: string, choice: ConflictChoice): ResolveOutcome {
  let item = store.getPending(idOrPrefix);
  if (!item) {
    const matches = store.findPendingByIdPrefix(idOrPrefix);
    if (matches.length > 1) {
      return {
        ok: false,
        action: "missing",
        event: null,
        deleted: [],
        reason: `id 前缀 ${idOrPrefix} 匹配到 ${matches.length} 条待定项，请给更长的 id`,
      };
    }
    item = matches[0] ?? null;
  }
  if (!item || item.status !== "open") {
    return { ok: false, action: "missing", event: null, deleted: [], reason: "这条待定项不存在或已经处理过了" };
  }
  const id = item.id;

  if (choice === "discard") {
    store.setPendingStatus(id, "discarded");
    return { ok: true, action: "discarded", event: null, deleted: [] };
  }

  const batch = store.createBatch(choice === "replace" ? "冲突：替换原事件" : "冲突：两个都留");
  const draft: EventDraft = { ...item.incoming };
  if (choice === "keep_both") {
    draft.tags = [...(draft.tags ?? []), "冲突已确认"];
  }

  const deleted: DaylineEvent[] = [];
  if (choice === "replace") {
    for (const conflict of item.conflicts) {
      const removed = store.getEvent(conflict.id);
      if (removed) {
        store.deleteEvent(removed.id);
        store.recordOp(batch.id, { type: "delete", row: removed });
        deleted.push(removed);
      }
    }
  }

  const now = new Date().toISOString();
  const base = materialize(draft);
  const event: DaylineEvent = {
    ...base,
    id: randomUUID(),
    batchId: batch.id,
    createdAt: now,
    updatedAt: now,
  };
  store.insertEvent(event);
  store.recordOp(batch.id, { type: "insert", row: event });
  store.setPendingStatus(id, "resolved");

  return { ok: true, action: choice === "replace" ? "replaced" : "created", event, deleted };
}

export interface ImportOutcome extends AddOutcome {
  candidate: Candidate;
}

/** 一批候选事件共用一个 batchId，方便整批撤销。 */
export function importCandidates(
  candidates: Candidate[],
  options: { label?: string; source?: string; sourceRef?: string | null } = {},
): ImportOutcome[] {
  const batch = store.createBatch(options.label ?? "导入对话");
  return candidates.map((candidate) => {
    const draft: EventDraft = {
      title: candidate.title,
      startMs: candidate.startMs,
      endMs: candidate.endMs,
      allDay: candidate.allDay,
      notes: candidate.notes,
      source: options.source ?? "import",
      sourceRef: options.sourceRef ?? null,
    };
    const outcome = addEvent(draft, { ...options, batchId: batch.id });
    return { ...outcome, candidate };
  });
}

export interface UndoOutcome {
  ok: boolean;
  restored: number;
  removed: number;
  reason?: string;
}

/** 撤销一整批 AI 写入：新增的删掉，被替换的还原。 */
export function undoBatch(batchId: string): UndoOutcome {
  const batch = store.getBatch(batchId);
  if (!batch) return { ok: false, restored: 0, removed: 0, reason: "找不到这一批记录" };
  if (batch.undone) return { ok: false, restored: 0, removed: 0, reason: "这一批已经撤销过了" };

  let restored = 0;
  let removed = 0;
  for (const op of [...batch.ops].reverse()) {
    if (op.type === "insert") {
      if (store.deleteEvent(op.row.id)) removed += 1;
    } else {
      const exists = store.getEvent(op.row.id);
      if (!exists) {
        store.insertEvent(op.row);
        restored += 1;
      }
    }
  }
  store.markBatchUndone(batchId);
  return { ok: true, restored, removed };
}

export function dayEvents(dayKey: string): DaylineEvent[] {
  return sortEvents(store.listEventsByDayKey(dayKey));
}

export function rangeEvents(fromMs: number, toMs: number): DaylineEvent[] {
  return sortEvents(store.listEvents(fromMs, toMs));
}

export function todaySnapshot(): { today: string; dayKey: string; events: DaylineEvent[] } {
  const now = Date.now();
  const key = dayKeyOf(now);
  return {
    today: new Date(now).toISOString(),
    dayKey: key,
    events: dayEvents(key),
  };
}

/** 逾期未完成：早于今天、还是 planned 的事件 */
export function overdueEvents(): DaylineEvent[] {
  const todayStart = startOfDayMs(Date.now());
  return store.listEvents(todayStart - 120 * DAY_MS, todayStart).filter((e) => e.status === "planned");
}

export function weekEndFrom(fromMs: number): number {
  return addDays(startOfDayMs(fromMs), 7);
}
