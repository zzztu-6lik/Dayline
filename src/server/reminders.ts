import { dayKeyOf, fmtTime } from "../shared/datetime.ts";
import { REMINDER_BUDGET } from "../shared/reminder.ts";
import { sendPush } from "./push.ts";
import { getSettings } from "./settings.ts";
import * as store from "./store.ts";

/** 服务 30 秒一跳，窗口给 5 分钟：晚一点也能补上，但不会重复 */
const WINDOW_MS = 5 * 60_000;
const QUIET_FROM = 23;
const QUIET_TO = 7;

export interface ReminderRun {
  sent: number;
  skipped: number;
  reason?: string;
}

/**
 * 到点提醒。额度按"真正发出去的条数"算，
 * 因为 Server酱 免费版每天 5 条、早报占 1 条，剩 4 条给提醒。
 */
export async function runReminders(now = Date.now()): Promise<ReminderRun> {
  const settings = getSettings();
  if (!settings.pushUrl) return { sent: 0, skipped: 0, reason: "没有配置推送地址" };

  const hour = new Date(now).getHours();
  if (hour >= QUIET_FROM || hour < QUIET_TO) {
    return { sent: 0, skipped: 0, reason: "免打扰时段" };
  }

  const due = store.listDueReminders(now, WINDOW_MS);
  if (due.length === 0) return { sent: 0, skipped: 0 };

  const today = dayKeyOf(now);
  const at = new Date(now).toISOString();
  let sent = 0;
  let skipped = 0;

  for (const event of due) {
    const used = store.countPushesToday(today, "reminder");
    if (used >= REMINDER_BUDGET) {
      // 额度用完了：标记成已处理，别每 30 秒重试
      store.markReminded(event.id, at);
      store.logPush("reminder", event.title, "skipped");
      skipped += 1;
      continue;
    }

    const title = `${event.remindBeforeMin} 分钟后：${event.title}`;
    const body = `${fmtTime(event.startMs)} 开始${event.notes ? `\n${event.notes}` : ""}`;
    const result = await sendPush(settings.pushUrl, title, body);
    store.markReminded(event.id, at);
    store.logPush("reminder", event.title, result.ok ? "sent" : "failed");
    if (result.ok) sent += 1;
  }

  return { sent, skipped };
}

export interface PushQuota {
  limit: number;
  digestReserved: number;
  reminderBudget: number;
  reminderUsed: number;
  reminderLeft: number;
  sentToday: number;
}

export function pushQuota(now = Date.now()): PushQuota {
  const today = dayKeyOf(now);
  const reminderUsed = store.countPushesToday(today, "reminder");
  return {
    limit: 5,
    digestReserved: 1,
    reminderBudget: REMINDER_BUDGET,
    reminderUsed,
    reminderLeft: Math.max(0, REMINDER_BUDGET - reminderUsed),
    sentToday: store.countPushesToday(today),
  };
}
