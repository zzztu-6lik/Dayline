import { randomUUID } from "node:crypto";
import { ensureTags } from "../shared/category.ts";
import { DEFAULT_DURATION_MS, classify, sortEvents } from "../shared/conflict.ts";
import { DAY_MS, addDays, dayKeyOf, startOfDayMs } from "../shared/datetime.ts";
import { occurrenceStarts, type RepeatRule } from "../shared/recurrence.ts";
import type {
  Candidate,
  ClassifyKind,
  ConflictChoice,
  DaylineEvent,
  EventDraft,
  EventSeries,
  PendingItem,
} from "../shared/types.ts";
import * as notesStore from "./notes.ts";
import { getSettings, saveSettings, type Settings } from "./settings.ts";
import * as store from "./store.ts";

const DEFAULT_REMIND_BEFORE_MIN = 30;

/** 统一计算提醒方式，所有写入口都会经过这里。 */
export function resolveRemindBeforeMin(
  startMs: number,
  allDay: boolean,
  requested: number | null | undefined,
  now = Date.now(),
): number | null {
  if (allDay) return null;
  const minutes = requested ?? DEFAULT_REMIND_BEFORE_MIN;
  if (minutes <= 0) return 0;
  // 创建时已经进入提前提醒窗口，改为准点提醒，避免错过提前通知。
  return startMs - minutes * 60_000 <= now ? 0 : minutes;
}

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
    // 没标签就按标题猜一个，否则日历上一片灰（AI 写进来的以前全是空）
    tags: ensureTags(draft.title, [...(draft.tags ?? []), ...(options.tags ?? [])]),
    notePath: null,
    seriesId: null,
    remindBeforeMin: resolveRemindBeforeMin(startMs, allDay, draft.remindBeforeMin),
    remindedAt: null,
  };
}

/** 判定只需要看目标时间附近的事件，没必要把整库读出来。 */
export function saveStudyPlan(startMs: number, markdown: string) {
  const day = dayKeyOf(startMs);
  const existing = store.listEventsByDayKey(day).find(e => e.source === "study-plan");
  const previous = existing?.notePath ? notesStore.readNote(existing.id)?.content : undefined;
  if (existing?.notePath && previous === undefined) throw new Error("原计划文件不可读，已停止追加");
  const section = /^#{2,3} /m.test(markdown) ? markdown : "## 学习任务\n\n" + markdown;
  const content = previous
    ? (previous.trimEnd().endsWith(section) ? previous : previous.trimEnd() + "\n\n" + section)
    : `# ${day} 学习计划\n\n${section}`;
  if (existing) return notesStore.saveNote(existing.id, content);
  const id = randomUUID();
  const now = new Date().toISOString();
  store.insertEvent({
    ...materialize({ title: "学习计划", startMs, allDay: true, source: "study-plan" }),
    id, createdAt: now, updatedAt: now, batchId: null,
  });
  try {
    return notesStore.saveNote(id, content);
  } catch (error) {
    store.deleteEvent(id);
    throw error;
  }
}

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

// ---------------------------------------------------------------- 重复日程

/** 重复日程预生成到多久以后：够用，又不会凭空塞满日历 */
export const SERIES_HORIZON_DAYS = 120;

export interface SeriesCreateResult {
  ok: boolean;
  seriesId: string | null;
  created: number;
  /** 会撞上的那几次，返回给用户看 */
  conflicts: { startMs: number; events: DaylineEvent[] }[];
}

/** 把系列展开到 [fromMs, toMs]，已存在的跳过（唯一索引兜底） */
export function materializeSeries(series: EventSeries, fromMs: number, toMs: number): number {
  const durationMs = series.endMs - series.startMs;
  const skips = store.listSeriesSkips(series.id);
  const starts = occurrenceStarts(
    { rule: series.rule, anchorMs: series.startMs, untilMs: series.untilMs },
    fromMs,
    toMs,
  );

  const now = new Date().toISOString();
  let added = 0;
  for (const start of starts) {
    if (skips.has(start)) continue;
    const event: DaylineEvent = {
      id: randomUUID(),
      title: series.title,
      startMs: start,
      endMs: start + durationMs,
      allDay: series.allDay,
      dayKey: dayKeyOf(start),
      notes: series.notes,
      status: "planned",
      source: series.source,
      sourceRef: series.sourceRef,
      tags: series.tags,
      batchId: null,
      notePath: null,
      seriesId: series.id,
      remindBeforeMin: null,
      remindedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    if (store.insertEventIfAbsent(event)) added += 1;
  }
  return added;
}

/**
 * 建一条重复日程。
 * 先把未来四个月全部展开校验一遍：只要有任意一次撞上已有安排，就整条不写，
 * 把撞的那几次告诉用户——不然用户会得到一个"每周三，但下周三没生成"的怪东西。
 */
export function createSeries(draft: EventDraft, rule: RepeatRule): SeriesCreateResult {
  if (!draft.title || !draft.title.trim()) throw new Error("事件标题不能为空");

  const base = materialize(draft, { source: draft.source });
  const untilMs = null;
  const horizon = Date.now() + SERIES_HORIZON_DAYS * DAY_MS;
  const starts = occurrenceStarts(
    { rule, anchorMs: base.startMs, untilMs },
    base.startMs,
    horizon,
  );

  const conflicts: { startMs: number; events: DaylineEvent[] }[] = [];
  for (const start of starts) {
    const probe: EventDraft = {
      ...base,
      startMs: start,
      endMs: start + (base.endMs - base.startMs),
    };
    const result = classify(probe, nearbyEvents(start));
    if (result.kind === "conflict") {
      conflicts.push({ startMs: start, events: result.conflicts });
    }
  }

  if (conflicts.length > 0) {
    return { ok: false, seriesId: null, created: 0, conflicts };
  }

  const series: EventSeries = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    title: base.title,
    startMs: base.startMs,
    endMs: base.endMs,
    allDay: base.allDay,
    notes: base.notes,
    tags: base.tags,
    source: base.source,
    sourceRef: base.sourceRef,
    rule,
    untilMs,
    active: true,
  };
  store.insertSeries(series);
  const created = materializeSeries(series, series.startMs, horizon);
  return { ok: true, seriesId: series.id, created, conflicts: [] };
}

/** 服务启动和每天跑一次：把活跃系列补到窗口末尾 */
export function ensureSeriesHorizon(): number {
  const horizon = Date.now() + SERIES_HORIZON_DAYS * DAY_MS;
  let added = 0;
  for (const series of store.listActiveSeries()) {
    added += materializeSeries(series, series.startMs, horizon);
  }
  return added;
}

/** 停止重复：过去发生的留着，未来的删掉 */
export function stopSeries(seriesId: string): { ok: boolean; removed: number } {
  const series = store.getSeries(seriesId);
  if (!series) return { ok: false, removed: 0 };
  const removed = store.deleteSeriesOccurrencesFrom(seriesId, Date.now());
  store.setSeriesActive(seriesId, false);
  return { ok: true, removed };
}

/** 删一条事件；如果是重复系列的一次，留墓碑，免得下次展开又长回来 */
export function deleteEventCascade(id: string): boolean {
  const event = store.getEvent(id);
  if (!event) return false;
  if (event.seriesId) store.addSeriesSkip(event.seriesId, event.startMs);
  return store.deleteEvent(id);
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

// ---------------------------------------------------------------- 时长统计

export interface StatsCategory {
  tag: string;
  minutes: number;
  count: number;
}

export interface StatsDay {
  dayKey: string;
  minutes: number;
  count: number;
}

export interface StatsResult {
  from: number;
  to: number;
  /** 计时事件的计划总时长（不含全天事件） */
  minutesPlanned: number;
  /** 已经打了勾的那部分 */
  minutesDone: number;
  byCategory: StatsCategory[];
  byDay: StatsDay[];
  counts: { total: number; timed: number; allDay: number; done: number; skipped: number };
  top: { id: string; title: string; dayKey: string; minutes: number }[];
}

/**
 * 只统计"有开始和结束时间"的事件。
 * 全天事件没有时长概念，单独计数，不掺进小时数里——否则一天就算 24 小时。
 */
export function computeStats(fromMs: number, toMs: number): StatsResult {
  const events = rangeEvents(fromMs, toMs);

  const byCategory = new Map<string, StatsCategory>();
  const byDay = new Map<string, StatsDay>();
  const top: StatsResult["top"] = [];

  let minutesPlanned = 0;
  let minutesDone = 0;
  let timed = 0;
  let allDay = 0;
  let done = 0;
  let skipped = 0;

  for (const event of events) {
    if (event.status === "done") done += 1;
    if (event.status === "skipped") skipped += 1;
    if (event.allDay) {
      allDay += 1;
      continue;
    }

    const minutes = Math.max(0, Math.round((event.endMs - event.startMs) / 60_000));
    timed += 1;
    if (event.status === "skipped") continue;

    minutesPlanned += minutes;
    if (event.status === "done") minutesDone += minutes;

    const tag = event.tags[0] ?? "生活";
    const cat = byCategory.get(tag) ?? { tag, minutes: 0, count: 0 };
    cat.minutes += minutes;
    cat.count += 1;
    byCategory.set(tag, cat);

    const day = byDay.get(event.dayKey) ?? { dayKey: event.dayKey, minutes: 0, count: 0 };
    day.minutes += minutes;
    day.count += 1;
    byDay.set(event.dayKey, day);

    top.push({ id: event.id, title: event.title, dayKey: event.dayKey, minutes });
  }

  top.sort((a, b) => b.minutes - a.minutes);

  return {
    from: fromMs,
    to: toMs,
    minutesPlanned,
    minutesDone,
    byCategory: [...byCategory.values()].sort((a, b) => b.minutes - a.minutes),
    byDay: [...byDay.values()].sort((a, b) => a.dayKey.localeCompare(b.dayKey)),
    counts: { total: events.length, timed, allDay, done, skipped },
    top: top.slice(0, 5),
  };
}

// ---------------------------------------------------------------- 备份与恢复

export interface BackupBundle {
  app: "dayline";
  version: 1;
  exportedAt: string;
  events: DaylineEvent[];
  series: EventSeries[];
  skips: { seriesId: string; startMs: number }[];
  pending: PendingItem[];
  notes: { fileName: string; content: string }[];
  /** 不含推送地址和模型密钥——那两个是凭证，不跟着备份文件走 */
  settings: Partial<Settings>;
}

export function exportBundle(): BackupBundle {
  const settings = getSettings();
  const safe: Partial<Settings> = {
    pushEnabled: settings.pushEnabled,
    pushTime: settings.pushTime,
    llmBaseUrl: settings.llmBaseUrl,
    llmModel: settings.llmModel,
  };
  return {
    app: "dayline",
    version: 1,
    exportedAt: new Date().toISOString(),
    events: store.listAllEvents(),
    series: store.listAllSeries(),
    skips: store.listAllSkips(),
    pending: store.listPending("all"),
    notes: notesStore.listNotes(),
    settings: safe,
  };
}

export interface RestoreResult {
  events: number;
  series: number;
  pending: number;
  notes: number;
}

/**
 * 恢复备份：换机器、重装、手滑删库时用。
 * 只做整库替换（merge 容易产生重复 id 的脏数据），所以调用前要确认。
 */
export function restoreBundle(bundle: BackupBundle): RestoreResult {
  if (!bundle || bundle.app !== "dayline" || !Array.isArray(bundle.events)) {
    throw new Error("这不是 Dayline 的备份文件");
  }

  store.clearAllData();

  for (const series of bundle.series ?? []) {
    store.insertSeries({ ...series, active: series.active ?? true });
  }
  for (const skip of bundle.skips ?? []) {
    store.insertSkipRow(skip.seriesId, skip.startMs);
  }
  for (const event of bundle.events) {
    store.insertEvent({
      ...event,
      notePath: event.notePath ?? null,
      seriesId: event.seriesId ?? null,
    });
  }
  for (const item of bundle.pending ?? []) {
    store.insertPending({ ...item, reason: item.reason ?? "overlap" });
  }
  for (const note of bundle.notes ?? []) {
    notesStore.restoreNote(note.fileName, note.content);
  }
  if (bundle.settings) {
    saveSettings({
      pushEnabled: bundle.settings.pushEnabled,
      pushTime: bundle.settings.pushTime,
      llmBaseUrl: bundle.settings.llmBaseUrl,
      llmModel: bundle.settings.llmModel,
    });
  }

  return {
    events: bundle.events.length,
    series: bundle.series?.length ?? 0,
    pending: bundle.pending?.length ?? 0,
    notes: bundle.notes?.length ?? 0,
  };
}
