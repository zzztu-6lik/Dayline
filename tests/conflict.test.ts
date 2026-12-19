import { describe, expect, it } from "vitest";
import {
  classify,
  intervalOf,
  isSimilarTitle,
  overlaps,
  sortEvents,
  titleSimilarity,
} from "../src/shared/conflict.ts";
import type { DaylineEvent, EventDraft } from "../src/shared/types.ts";

/** 2026-12-07 是一个周一 */
const DAY = new Date(2026, 11, 7, 0, 0, 0, 0).getTime();
const at = (hour: number, minute = 0) => new Date(2026, 11, 7, hour, minute).getTime();

let seq = 0;
function ev(patch: Partial<DaylineEvent> & { title: string; startMs: number }): DaylineEvent {
  const allDay = patch.allDay ?? false;
  const endMs = patch.endMs ?? (allDay ? patch.startMs + 86_400_000 : patch.startMs + 3_600_000);
  return {
    id: `e${++seq}`,
    endMs,
    allDay,
    dayKey: "2026-12-07",
    notes: "",
    status: "planned",
    source: "manual",
    sourceRef: null,
    tags: [],
    batchId: null,
    notePath: null,
    seriesId: null,
    remindBeforeMin: null,
    remindedAt: null,
    createdAt: "",
    updatedAt: "",
    ...patch,
  };
}

const draft = (patch: Partial<EventDraft> & { title: string; startMs: number }): EventDraft => ({
  endMs: patch.startMs + 3_600_000,
  ...patch,
});

describe("intervalOf", () => {
  it("全天事件铺满本地整天", () => {
    const iv = intervalOf({ startMs: at(15), allDay: true });
    expect(iv.start).toBe(DAY);
    expect(iv.end - iv.start).toBe(86_400_000);
  });

  it("缺结束时间时默认一小时", () => {
    const iv = intervalOf({ startMs: at(10), endMs: null });
    expect(iv.end - iv.start).toBe(3_600_000);
  });

  it("结束时间早于开始时间时按默认时长兜底", () => {
    const iv = intervalOf({ startMs: at(10), endMs: at(9) });
    expect(iv.end - iv.start).toBe(3_600_000);
  });
});

describe("overlaps", () => {
  it("部分重叠算冲突", () => {
    expect(overlaps(intervalOf({ startMs: at(15) }), intervalOf({ startMs: at(15, 30) }))).toBe(true);
  });

  it("首尾相接不算冲突", () => {
    expect(
      overlaps(
        intervalOf({ startMs: at(10), endMs: at(11) }),
        intervalOf({ startMs: at(11), endMs: at(12) }),
      ),
    ).toBe(false);
  });

  it("全天事件不参与冲突", () => {
    expect(overlaps(intervalOf({ startMs: DAY, allDay: true }), intervalOf({ startMs: at(15) }))).toBe(
      false,
    );
  });
});

describe("classify：不冲突就合并", () => {
  it("空日历 → created", () => {
    expect(classify(draft({ title: "投字节跳动", startMs: at(15) }), []).kind).toBe("created");
  });

  it("同一天、时间不重叠 → merged", () => {
    const existing = [ev({ title: "复习第三章", startMs: at(10) })];
    const res = classify(draft({ title: "投字节跳动", startMs: at(15) }), existing);
    expect(res.kind).toBe("merged");
    expect(res.conflicts).toHaveLength(0);
  });

  it("不同天 → created", () => {
    const existing = [ev({ title: "复习第三章", startMs: at(10) })];
    const res = classify(draft({ title: "投简历", startMs: DAY + 86_400_000 + 10 * 3_600_000 }), existing);
    expect(res.kind).toBe("created");
  });

  it("同标题同时间 → duplicate，不重复写", () => {
    const existing = [ev({ title: "投字节跳动", startMs: at(15) })];
    expect(classify(draft({ title: " 投字节跳动 ", startMs: at(15) }), existing).kind).toBe("duplicate");
  });
});

describe("classify：同一时间要询问", () => {
  it("时间重叠 → conflict，并带回冲突事件", () => {
    const existing = [ev({ title: "复习第三章", startMs: at(15) })];
    const res = classify(draft({ title: "投字节跳动", startMs: at(15, 30) }), existing);
    expect(res.kind).toBe("conflict");
    expect(res.conflicts.map((e) => e.title)).toEqual(["复习第三章"]);
  });

  it("只差 30 分钟也要问", () => {
    const existing = [ev({ title: "面试", startMs: at(14), endMs: at(16) })];
    expect(classify(draft({ title: "打电话", startMs: at(15, 50) }), existing).kind).toBe("conflict");
  });

  it("多个重叠事件全部带回", () => {
    const existing = [
      ev({ title: "A", startMs: at(14), endMs: at(15) }),
      ev({ title: "B", startMs: at(15), endMs: at(16) }),
    ];
    const res = classify(draft({ title: "C", startMs: at(14, 30), endMs: at(15, 30) }), existing);
    expect(res.kind).toBe("conflict");
    expect(res.conflicts.map((e) => e.title).sort()).toEqual(["A", "B"]);
  });

  it("全天事件可以和定时事件并存", () => {
    const existing = [ev({ title: "投简历", startMs: at(0), allDay: true })];
    expect(classify(draft({ title: "改 CV", startMs: at(15) }), existing).kind).toBe("merged");
  });

  it("两个全天事件同一天也能并存", () => {
    const existing = [ev({ title: "投简历", startMs: at(0), allDay: true })];
    const res = classify(draft({ title: "买书", startMs: at(0), allDay: true, endMs: null }), existing);
    expect(res.kind).toBe("merged");
  });

  it("同标题的全天事件重复 → duplicate", () => {
    const existing = [ev({ title: "投简历", startMs: at(0), allDay: true })];
    const res = classify(draft({ title: "投简历", startMs: at(9), allDay: true, endMs: null }), existing);
    expect(res.kind).toBe("duplicate");
  });
});

describe("sortEvents", () => {
  it("全天排前面，其余按开始时间", () => {
    const list = [
      ev({ title: "B", startMs: at(16) }),
      ev({ title: "全天", startMs: at(0), allDay: true }),
      ev({ title: "A", startMs: at(9) }),
    ];
    expect(sortEvents(list).map((e) => e.title)).toEqual(["全天", "A", "B"]);
  });
});

describe("相似事件：同一天、标题很像，先问一句", () => {
  it("包含关系算相似", () => {
    expect(isSimilarTitle("投递字节跳动", "投递字节跳动实习")).toBe(true);
  });

  it("顺序打乱、用词重叠也算（美团那个例子）", () => {
    expect(titleSimilarity("美团面试", "面试：美团基础架构（线上）")).toBeGreaterThanOrEqual(0.38);
    expect(isSimilarTitle("美团面试", "面试：美团基础架构（线上）")).toBe(true);
  });

  it("不同公司的面试不因通用词误报，实际撞时间仍拦截", () => {
    const existing = [ev({ title: "参加星野科技面试", startMs: at(9) })];
    const title = "参加 ZZJ 技术面试";
    expect(isSimilarTitle(title, existing[0].title)).toBe(false);
    expect(classify(draft({ title, startMs: DAY, allDay: true, notes: "下午，具体时间待定" }), existing).kind).toBe("merged");
    expect(classify(draft({ title, startMs: at(9, 30) }), existing).kind).toBe("conflict");
    expect(isSimilarTitle("字节跳动面试", "参加字节跳动面试")).toBe(true);
  });

  it("同名任务在不同时段可以共存，同一时段仍去重", () => {
    const morning = ev({ title: "健身", startMs: DAY, allDay: true, notes: "上午" });
    const afternoon = draft({ title: "健身", startMs: DAY, allDay: true, notes: "下午" });
    expect(classify(afternoon, [morning]).kind).toBe("merged");
    expect(classify({ ...afternoon, notes: "上午" }, [morning]).kind).toBe("duplicate");
    expect(classify(draft({ title: "健身", startMs: at(15) }), [ev({ title: "健身", startMs: at(9) })]).kind).toBe("merged");
  });

  it("两家不同公司的面试不算", () => {
    expect(isSimilarTitle("面试阿里", "面试美团")).toBe(false);
  });

  it("两件不相干的事不算", () => {
    expect(isSimilarTitle("复习操作系统", "投递简历")).toBe(false);
  });

  it("同一天有相似标题 → similar，不写入", () => {
    const existing = [ev({ title: "投递字节跳动", startMs: at(10) })];
    const res = classify(draft({ title: "投递字节跳动实习", startMs: at(14) }), existing);
    expect(res.kind).toBe("similar");
    expect(res.conflicts.map((e) => e.title)).toEqual(["投递字节跳动"]);
  });

  it("时间也撞了时，优先按冲突算（更严重）", () => {
    const existing = [ev({ title: "投递字节跳动", startMs: at(15) })];
    const res = classify(draft({ title: "投递字节跳动实习", startMs: at(15, 30) }), existing);
    expect(res.kind).toBe("conflict");
  });

  it("不同天的相似标题不算", () => {
    const existing = [ev({ title: "投递字节跳动", startMs: at(10) })];
    const res = classify(draft({ title: "投递字节跳动实习", startMs: at(10) + 86_400_000 }), existing);
    expect(res.kind).toBe("created");
  });
});

describe("已完成的事件不再占用时间", () => {
  it("同一时段，原来那条已完成 → 不冲突", () => {
    const existing = [ev({ title: "给面试官发感谢邮件", startMs: at(12, 30), status: "done" })];
    const res = classify(draft({ title: "提示测试", startMs: at(12, 45) }), existing);
    expect(res.kind).not.toBe("conflict");
  });

  it("已完成的那条也不会再触发「很像」", () => {
    const existing = [ev({ title: "美团面试", startMs: at(9), status: "done" })];
    const res = classify(draft({ title: "美团面试", startMs: at(15) }), existing);
    expect(res.kind).not.toBe("similar");
  });

  it("已完成的那条也不算重复", () => {
    const existing = [ev({ title: "投递字节跳动", startMs: at(15), status: "done" })];
    const res = classify(draft({ title: "投递字节跳动", startMs: at(15) }), existing);
    expect(res.kind).not.toBe("duplicate");
  });

  it("计划中的那条仍然会拦", () => {
    const existing = [ev({ title: "给面试官发感谢邮件", startMs: at(12, 30) })];
    const res = classify(draft({ title: "提示测试", startMs: at(12, 45) }), existing);
    expect(res.kind).toBe("conflict");
  });
});
