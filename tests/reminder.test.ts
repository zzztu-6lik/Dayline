import { describe, expect, it } from "vitest";
import {
  DAILY_PUSH_LIMIT,
  REMINDER_BUDGET,
  isReminderDue,
  reminderDueAt,
  reminderLabel,
} from "../src/shared/reminder.ts";
import { resolveRemindBeforeMin } from "../src/server/service.ts";

const at = (hour: number, minute = 0) => new Date(2026, 11, 7, hour, minute).getTime();

describe("提醒时刻", () => {
  it("未指定时默认提前 30 分钟", () => {
    const now = at(10);
    expect(resolveRemindBeforeMin(at(11), false, null, now)).toBe(30);
  });
  it("进入提前窗口后自动改为准点提醒", () => {
    const now = at(10);
    expect(resolveRemindBeforeMin(now + 2 * 60_000, false, 5, now)).toBe(0);
  });
  it("明确准点和全天事件保持原语义", () => {
    const now = at(10);
    expect(resolveRemindBeforeMin(at(11), false, 0, now)).toBe(0);
    expect(resolveRemindBeforeMin(at(11), true, null, now)).toBeNull();
  });
  it("准点提醒与关闭提醒不同", () => {
    expect(reminderDueAt({ startMs: at(15), remindBeforeMin: 0 })).toBe(at(15));
    expect(reminderLabel(0)).toBe("准点提醒");
  });
  it("提前 15 分钟就是起点减 15 分钟", () => {
    expect(reminderDueAt({ startMs: at(15), remindBeforeMin: 15 })).toBe(at(14, 45));
  });

  it("没设提醒返回 null", () => {
    expect(reminderDueAt({ startMs: at(15), remindBeforeMin: null })).toBeNull();
  });

  it("全天事件不提醒", () => {
    expect(reminderDueAt({ startMs: at(0), remindBeforeMin: 15, allDay: true })).toBeNull();
  });
});

describe("到点判定", () => {
  const due = at(14, 45);

  it("刚到点算到点", () => {
    expect(isReminderDue(at(14, 45), due)).toBe(true);
  });

  it("晚 4 分钟还在窗口里", () => {
    expect(isReminderDue(at(14, 49), due)).toBe(true);
  });

  it("晚太久就不再补了", () => {
    expect(isReminderDue(at(14, 51), due)).toBe(false);
  });

  it("还没到点不算", () => {
    expect(isReminderDue(at(14, 44), due)).toBe(false);
  });

  it("null 一律不算", () => {
    expect(isReminderDue(at(14, 45), null)).toBe(false);
  });
});

describe("额度", () => {
  it("5 条总数里早报占 1，剩下 4 条", () => {
    expect(DAILY_PUSH_LIMIT).toBe(5);
    expect(REMINDER_BUDGET).toBe(4);
  });

  it("文案", () => {
    expect(reminderLabel(15)).toBe("提前 15 分钟");
    expect(reminderLabel(null)).toBe("不提醒");
  });
});
