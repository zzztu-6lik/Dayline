/** 一条日程事件的持久化形态。时间一律用 epoch 毫秒存储，避免时区字符串比较的坑。 */
export interface DaylineEvent {
  id: string;
  title: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  /** 本地时区的日期键 YYYY-MM-DD，用于按天分组和重复判断 */
  dayKey: string;
  notes: string;
  status: EventStatus;
  /** manual | mcp:claude | import:filename.md ... */
  source: string;
  sourceRef: string | null;
  tags: string[];
  /** 同一批 AI 写入共享一个 batchId，用于整批撤销 */
  batchId: string | null;
  /** 学习笔记文件名（相对 notes/），null 表示这篇还没写 */
  notePath: string | null;
  /** 属于哪个重复系列；null 表示一次性事件 */
  seriesId: string | null;
  /** 提前多少分钟推送提醒；null = 不提醒 */
  remindBeforeMin: number | null;
  /** 已经提醒过 / 判定过的时间点，避免重启后重发 */
  remindedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type EventStatus = "planned" | "done" | "skipped";

/** 待写入的事件（还没有 id）。 */
export interface EventDraft {
  title: string;
  startMs: number;
  endMs?: number | null;
  allDay?: boolean;
  notes?: string;
  tags?: string[];
  source?: string;
  sourceRef?: string | null;
  /** 提前多少分钟提醒；null / 不传 = 不提醒 */
  remindBeforeMin?: number | null;
}

export type ClassifyKind = "created" | "merged" | "duplicate" | "conflict" | "similar";

export type ConflictChoice = "keep_both" | "replace" | "discard";

/** 待定项是因为什么被拦下的：时间撞了，还是跟已有的事太像 */
export type PendingReason = "overlap" | "similar";

export interface PendingItem {
  id: string;
  createdAt: string;
  status: "open" | "resolved" | "discarded";
  reason: PendingReason;
  incoming: EventDraft;
  /** 与 incoming 时间重叠 / 标题相似的既有事件快照 */
  conflicts: DaylineEvent[];
  source: string;
}

/** 导入流程里的一条候选事件（尚未落库）。 */
export interface Candidate {
  title: string;
  startMs: number;
  endMs: number | null;
  allDay: boolean;
  notes: string;
  /** 0~1，规则解析按格式明确程度给分，LLM 解析固定 0.9 */
  confidence: number;
  /** 原文里对应的那一行，方便用户核对 */
  evidence: string;
  /** 一句话添加时按标题猜的分类，可选 */
  tags?: string[];
}

export interface ClassifyResult {
  kind: ClassifyKind;
  conflicts: DaylineEvent[];
}

/** 一条重复日程的规则（occurrences 是它展开出来的具体事件） */
export interface EventSeries {
  id: string;
  createdAt: string;
  title: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  notes: string;
  tags: string[];
  source: string;
  sourceRef: string | null;
  rule: "daily" | "weekly" | "weekdays" | "monthly";
  untilMs: number | null;
  active: boolean;
}
