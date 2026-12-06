import { describe, expect, it } from "vitest";
import { classify, intervalOf, overlaps, sortEvents } from "../src/shared/conflict.ts";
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
