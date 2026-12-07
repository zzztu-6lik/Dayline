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

const NOISE = /[\s，。、：:；;！!？?（）()【】\[\]《》〈〉·\-—_/\\|"'“”,.]/g;
const CJK = /[\u4e00-\u9fa5]/;

function comparable(title: string): string {
  return title.replace(NOISE, "").toLocaleLowerCase();
}

function bigrams(text: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < text.length - 1; i += 1) out.add(text.slice(i, i + 2));
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

/**
 * 标题相似度 0~1。
 * 中文没有空格，二元组＋单字集合两种口径取大值；
 * 另外「A 是 B 的一部分」也算相似（「投递字节跳动」⊂「投递字节跳动实习」）。
 */
export function titleSimilarity(a: string, b: string): number {
  const x = comparable(a);
  const y = comparable(b);
  if (!x || !y) return 0;
  if (x === y) return 1;

  if (x.includes(y) || y.includes(x)) {
    const shorter = Math.min(x.length, y.length);
    const longer = Math.max(x.length, y.length);
    if (shorter >= 3) return Math.max(0.6, shorter / longer);
  }

  const byBigram = jaccard(bigrams(x), bigrams(y));
  if (!CJK.test(x) || !CJK.test(y)) return byBigram;

  // 中文里顺序常被打乱（「美团面试」vs「面试：美团基础架构」），单字重合也能说明问题
  const byChar = jaccard(new Set([...x]), new Set([...y]));
  return Math.max(byBigram, byChar);
}

/**
 * 阈值定在 0.38：
 * - 「美团面试」vs「面试：美团基础架构（线上）」= 0.40 → 提醒（顺序换了，但人和事都对得上）
 * - 「面试阿里」vs「面试美团」= 0.33 → 不提醒（两家公司，不该烦人）
 */
export const SIMILAR_THRESHOLD = 0.38;

export function isSimilarTitle(a: string, b: string): boolean {
  return titleSimilarity(a, b) >= SIMILAR_THRESHOLD;
}

/**
 * 写入前的唯一判定入口。UI、API、MCP 全部走这里，保证
 * 「AI 那边判一套、网页里判另一套」这种事不会发生。
 *
 * 判定顺序：重复 → 冲突（硬拦）→ 相似（软拦，先问一句）→ 直接写。
 */
export function classify(incoming: EventDraft, existing: DaylineEvent[]): ClassifyResult {
  const inc = intervalOf(incoming);

  // 已经完成 / 已跳过的事不再占用时间。
  // 你提前点了「完成」，那个时段就是空的——不该拦着新安排。
  const live = existing.filter((e) => e.status === "planned");

  if (live.some((e) => isDuplicate(incoming, e))) {
    return { kind: "duplicate", conflicts: [] };
  }

  const conflicts = live.filter((e) => overlaps(inc, intervalOf(e)));
  if (conflicts.length > 0) {
    return { kind: "conflict", conflicts };
  }

  const dayKey = dayKeyOf(inc.start);
  const sameDay = live.filter((e) => dayKeyOf(intervalOf(e).start) === dayKey);
  const similars = sameDay.filter((e) => isSimilarTitle(incoming.title, e.title));
  if (similars.length > 0) {
    return { kind: "similar", conflicts: similars };
  }

  return { kind: sameDay.length ? "merged" : "created", conflicts: [] };
}

export function kindLabel(kind: ClassifyKind): string {
  switch (kind) {
    case "created":
      return "已加入日历";
    case "merged":
      return "已并入当天";
    case "duplicate":
      return "已存在，跳过";
    case "similar":
      return "这天已有相似的事，需要你确认";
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
