import { DAY_MS, dayKeyOf, startOfDayMs } from "./datetime.ts";
import type { ClassifyKind, ClassifyResult, DaylineEvent, EventDraft } from "./types.ts";

export const MINUTE_MS = 60_000;
/** 没写结束时间时，定时事件默认占 1 小时 */
export const DEFAULT_DURATION_MS = 60 * MINUTE_MS;
/** 同一标题、同一时间，差 1 分钟以内就算重复 */
const DUPLICATE_TOLERANCE_MS = MINUTE_MS;

export interface Interval {
  start: number;
  end: number;
  allDay: boolean;
}

type TimeShape = { startMs: number; endMs?: number | null; allDay?: boolean };

/**
 * 把事件归一成一个半开区间 [start, end)。
 * 全天事件永远占据「本地时区的当天 00:00 → 次日 00:00」。
 */
export function intervalOf(e: TimeShape): Interval {
  const allDay = !!e.allDay;
  const start = allDay ? startOfDayMs(e.startMs) : e.startMs;
  if (allDay) {
    return { start, end: start + DAY_MS, allDay: true };
  }
  const end = e.endMs && e.endMs > start ? e.endMs : start + DEFAULT_DURATION_MS;
  return { start, end, allDay: false };
}

/**
 * 冲突判定规则（Dayline 的核心约定，改这里就等于改产品行为）：
 *
 * - 只有「两个定时事件的时间区间真的重叠」才算冲突；
 * - 全天事件表示「这一天要做」，可以和任何事件共存，因此不参与冲突；
 * - 相邻不算冲突：10:00–11:00 与 11:00–12:00 可以并存。
 */
export function overlaps(a: Interval, b: Interval): boolean {
  if (a.allDay || b.allDay) return false;
  return a.start < b.end && b.start < a.end;
}

export function normalizeTitle(title: string): string {
  return title.replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

export function isSameStart(a: Interval, b: Interval): boolean {
  if (a.allDay || b.allDay) {
    return a.allDay === b.allDay && dayKeyOf(a.start) === dayKeyOf(b.start);
  }
  return Math.abs(a.start - b.start) < DUPLICATE_TOLERANCE_MS;
}

/** 标题相同且起点相同 → 重复，不必再写一遍。 */
export function isDuplicate(incoming: TimeShape & { title: string }, existing: DaylineEvent): boolean {
  if (normalizeTitle(incoming.title) !== normalizeTitle(existing.title)) return false;
  return isSameStart(intervalOf(incoming), intervalOf(existing));
}

/**
 * 写入前的唯一判定入口。UI、API、MCP 全部走这里，保证
 * 「AI 那边判一套、网页里判另一套」这种事不会发生。
 */
export function classify(incoming: EventDraft, existing: DaylineEvent[]): ClassifyResult {
  const inc = intervalOf(incoming);

  if (existing.some((e) => isDuplicate(incoming, e))) {
    return { kind: "duplicate", conflicts: [] };
  }

  const conflicts = existing.filter((e) => overlaps(inc, intervalOf(e)));
  if (conflicts.length > 0) {
    return { kind: "conflict", conflicts };
  }

  const dayKey = dayKeyOf(inc.start);
  const sameDay = existing.some((e) => dayKeyOf(intervalOf(e).start) === dayKey);
  return { kind: sameDay ? "merged" : "created", conflicts: [] };
}

export function kindLabel(kind: ClassifyKind): string {
  switch (kind) {
    case "created":
      return "已加入日历";
    case "merged":
      return "已并入当天";
    case "duplicate":
      return "已存在，跳过";
    case "conflict":
      return "时间冲突，需要你确认";
  }
}

/** 事件在时间轴上的排序：全天在前，其余按开始时间。 */
export function sortEvents(events: DaylineEvent[]): DaylineEvent[] {
  return [...events].sort((a, b) => {
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return a.startMs - b.startMs || a.title.localeCompare(b.title);
  });
}
