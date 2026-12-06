import { startOfDayMs } from "./datetime.ts";

export type RepeatRule = "daily" | "weekly" | "weekdays" | "monthly";

export const REPEAT_LABEL: Record<RepeatRule, string> = {
  daily: "每天",
  weekly: "每周",
  weekdays: "工作日（周一到周五）",
  monthly: "每月",
};

export function isRepeatRule(value: unknown): value is RepeatRule {
  return value === "daily" || value === "weekly" || value === "weekdays" || value === "monthly";
}

export interface Recurrence {
  rule: RepeatRule;
  /** 第一次发生的时间：它决定几点、星期几、每月几号 */
  anchorMs: number;
  /** null = 一直重复（但只预生成到一个滚动窗口） */
  untilMs: number | null;
}

/** 这一天是不是这个规则该发生的日子 */
export function matchesDay(rule: RepeatRule, anchorMs: number, dayMs: number): boolean {
  const anchor = new Date(anchorMs);
  const day = new Date(dayMs);
  switch (rule) {
    case "daily":
      return true;
    case "weekdays": {
      const weekday = day.getDay();
      return weekday >= 1 && weekday <= 5;
    }
    case "weekly":
      return day.getDay() === anchor.getDay();
    case "monthly":
      // 31 号这种，遇到没有 31 号的月份就跳过，不硬塞到 1 号
      return day.getDate() === anchor.getDate();
  }
}

/**
 * 生成 [fromMs, toMs] 区间内所有发生时刻。
 * 用日期游标逐天走，避免直接加 86400000 在夏令时地区错位。
 */
export function occurrenceStarts(rec: Recurrence, fromMs: number, toMs: number): number[] {
  const anchor = new Date(rec.anchorMs);
  const hour = anchor.getHours();
  const minute = anchor.getMinutes();

  const cursor = new Date(startOfDayMs(Math.max(startOfDayMs(rec.anchorMs), startOfDayMs(fromMs))));
  const out: number[] = [];

  while (cursor.getTime() <= toMs) {
    const dayStart = cursor.getTime();
    if (matchesDay(rec.rule, rec.anchorMs, dayStart)) {
      const occurrence = new Date(dayStart);
      occurrence.setHours(hour, minute, 0, 0);
      const start = occurrence.getTime();
      if (start >= rec.anchorMs && start >= fromMs) {
        if (rec.untilMs !== null && start > rec.untilMs) break;
        out.push(start);
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return out;
}

/** 给界面用的一句话描述，例如「每周三 20:00」 */
export function describeRecurrence(rec: Recurrence): string {
  const anchor = new Date(rec.anchorMs);
  const time = `${String(anchor.getHours()).padStart(2, "0")}:${String(anchor.getMinutes()).padStart(2, "0")}`;
  const weekday = ["日", "一", "二", "三", "四", "五", "六"][anchor.getDay()];
  switch (rec.rule) {
    case "daily":
      return `每天 ${time}`;
    case "weekly":
      return `每周${weekday} ${time}`;
    case "weekdays":
      return `每个工作日 ${time}`;
    case "monthly":
      return `每月 ${anchor.getDate()} 日 ${time}`;
  }
}
