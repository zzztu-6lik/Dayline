import { describe, expect, it } from "vitest";
import { describeRecurrence, occurrenceStarts, type RepeatRule } from "../src/shared/recurrence.ts";

/** 2026-12-07 是周一 */
const mon = (hour = 20, minute = 0) => new Date(2026, 11, 7, hour, minute).getTime();
const day = (d: number, hour = 0) => new Date(2026, 11, d, hour, 0).getTime();

const rec = (rule: RepeatRule, anchorMs = mon(), untilMs: number | null = null) => ({
  rule,
  anchorMs,
  untilMs,
});

const fmt = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

describe("重复规则：每天", () => {
  it("三天窗口里出三次", () => {
    const list = occurrenceStarts(rec("daily"), day(7), day(9, 23));
    expect(list.map(fmt)).toEqual(["12/7 20:00", "12/8 20:00", "12/9 20:00"]);
  });

  it("锚点之前不生成", () => {
    const list = occurrenceStarts(rec("daily"), day(1), day(9, 23));
    expect(list.map(fmt)[0]).toBe("12/7 20:00");
  });
});

describe("重复规则：每周", () => {
  it("周一锚点，两周里出两次", () => {
    const list = occurrenceStarts(rec("weekly"), day(7), day(20, 23));
    expect(list.map(fmt)).toEqual(["12/7 20:00", "12/14 20:00"]);
  });

  it("窗口从周三开始也能对上周一", () => {
    const list = occurrenceStarts(rec("weekly"), day(9), day(15, 23));
    expect(list.map(fmt)).toEqual(["12/14 20:00"]);
  });
});

describe("重复规则：工作日", () => {
  it("一周里出五次，跳过周末", () => {
    const list = occurrenceStarts(rec("weekdays"), day(7), day(13, 23));
    expect(list.map(fmt)).toEqual([
      "12/7 20:00",
      "12/8 20:00",
      "12/9 20:00",
      "12/10 20:00",
      "12/11 20:00",
    ]);
  });
});

describe("重复规则：每月", () => {
  it("同一天每月一次", () => {
    const anchor = new Date(2026, 11, 15, 9, 0).getTime();
    const list = occurrenceStarts(rec("monthly", anchor), day(1), new Date(2027, 2, 1).getTime());
    expect(list.map(fmt)).toEqual(["12/15 09:00", "1/15 09:00", "2/15 09:00"]);
  });

  it("31 号遇到没有 31 号的月份就跳过", () => {
    const anchor = new Date(2027, 0, 31, 9, 0).getTime();
    const list = occurrenceStarts(rec("monthly", anchor), anchor, new Date(2027, 3, 1).getTime());
    // 1/31 → 2 月没有 31 号跳过 → 3/31
    expect(list.map(fmt)).toEqual(["1/31 09:00", "3/31 09:00"]);
  });
});

describe("重复规则：结束时间", () => {
  it("until 之后不再生成", () => {
    const list = occurrenceStarts(rec("daily", mon(), day(9, 20)), day(7), day(20, 23));
    expect(list.map(fmt)).toEqual(["12/7 20:00", "12/8 20:00", "12/9 20:00"]);
  });
});

describe("描述文案", () => {
  it("每周三", () => {
    const anchor = new Date(2026, 11, 9, 20, 0).getTime(); // 周三
    expect(describeRecurrence({ rule: "weekly", anchorMs: anchor, untilMs: null })).toBe("每周三 20:00");
  });

  it("每月 15 日", () => {
    const anchor = new Date(2026, 11, 15, 9, 0).getTime();
    expect(describeRecurrence({ rule: "monthly", anchorMs: anchor, untilMs: null })).toBe("每月 15 日 09:00");
  });

  it("工作日", () => {
    expect(describeRecurrence(rec("weekdays"))).toBe("每个工作日 20:00");
  });
});
