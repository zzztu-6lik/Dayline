/** 事件提醒的纯逻辑：什么时候该推、推之前还剩多少额度 */

export const REMIND_MINUTES = [0, 5, 15, 30, 60] as const;

/** Server酱 免费版每天 5 条；早报固定占掉 1 条 */
export const DAILY_PUSH_LIMIT = 5;
export const DIGEST_RESERVED = 1;
export const REMINDER_BUDGET = DAILY_PUSH_LIMIT - DIGEST_RESERVED;

/** 提醒该发出的时刻；没设提醒或全天事件返回 null */
export function reminderDueAt(event: {
  startMs: number;
  remindBeforeMin?: number | null;
  allDay?: boolean;
}): number | null {
  if (event.remindBeforeMin == null || event.allDay) return null;
  return event.startMs - event.remindBeforeMin * 60_000;
}

/**
 * 到点了吗。窗口开 5 分钟：服务不是每秒都在跑，
 * 也不能因为晚了 40 秒就永远不再提醒。
 */
export function isReminderDue(
  now: number,
  dueAt: number | null,
  windowMs = 5 * 60_000,
): boolean {
  if (dueAt === null) return false;
  return dueAt <= now && now - dueAt < windowMs;
}

export function reminderLabel(minutes: number | null): string {
  return minutes === 0 ? "准点提醒" : minutes ? `提前 ${minutes} 分钟` : "不提醒";
}
