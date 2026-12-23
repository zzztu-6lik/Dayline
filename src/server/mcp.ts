import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { addDays, dayKeyOf, fmtTime, startOfDayMs } from "../shared/datetime.ts";
import { createRequire } from "node:module";
import { findDate } from "./extract.ts";
import type { ConflictChoice, DaylineEvent } from "../shared/types.ts";
import { isRepeatRule, REPEAT_LABEL } from "../shared/recurrence.ts";
import * as journal from "./journal.ts";
import * as notes from "./notes.ts";
import * as service from "./service.ts";
import * as store from "./store.ts";

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

const CHOICE_HINT =
  "keep_both = 两个都留 / replace = 替换原来那条 / discard = 这条不要了";

function text(body: string, isError = false): ToolResult {
  return { content: [{ type: "text", text: body }], isError };
}

export function formatEvent(event: DaylineEvent, withId = false): string {
  const when = event.allDay
    ? `${event.dayKey} 全天`
    : `${event.dayKey} ${fmtTime(event.startMs)}–${fmtTime(event.endMs)}`;
  const note = event.notePath ? " 📄" : "";
  const id = withId ? ` id=${event.id.slice(0, 8)}` : "";
  return `${when}「${event.title}」${note}${id}`;
}

function parseDate(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (date.getFullYear() !== +m[1] || date.getMonth() + 1 !== +m[2] || date.getDate() !== +m[3]) return null;
  return date.getTime();
}

function writeDate(value: unknown): number | null {
  if (value === undefined) return startOfDayMs(Date.now());
  if (typeof value !== "string") return null;
  const input = value.trim();
  if (/^(今天|明天|后天|昨天|(本|这|下|下下)?周[一二三四五六日天])$/.test(input)) {
    return findDate(input, Date.now())?.ms ?? null;
  }
  return parseDate(input);
}

function parseTime(value: unknown): { hour: number; minute: number } | null {
  if (typeof value !== "string") return null;
  const m = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

function atTime(dayMs: number, time: { hour: number; minute: number } | null): number {
  if (!time) return startOfDayMs(dayMs);
  const d = new Date(dayMs);
  d.setHours(time.hour, time.minute, 0, 0);
  return d.getTime();
}

const eventSchema = {
  type: "object" as const,
  properties: {
    title: { type: "string", description: "简短的标题，动词开头，例如「投递字节跳动实习」" },
    date: { type: "string", description: "直接传今天、明天、后天、周三、下周日等或 YYYY-MM-DD。省略默认今天。" },
    start: { type: "string", description: "开始时间 HH:mm，不传表示全天事件" },
    end: { type: "string", description: "结束时间 HH:mm，可省略（默认 1 小时）" },
    all_day: { type: "boolean", description: "是否为全天事件" },
    notes: { type: "string", description: "地点或简短补充说明，可省略。不要把学习计划或学习笔记写在这里，分别使用 dayline_study_plan / dayline_journal" },
    remind_before: {
      type: "number",
      description:
        "指定几点提醒传 0（准点），明确提前才传提前分钟数。首次新增就传入提醒和地点备注。未要求提醒或全天时省略。",
    },
    repeat: {
      type: "string",
      enum: ["daily", "weekly", "weekdays", "monthly"],
      description:
        "重复规则，不传就是一次性事件。weekly 按 date 那天的星期几，monthly 按 date 是几号",
    },
  },
  required: ["title"],
  additionalProperties: false,
};

function addOne(args: Record<string, unknown>): ToolResult & { paused?: boolean } {
  const stop = (message: string, error = false) => ({ ...text(message, error), paused: true });
  const title = typeof args.title === "string" ? args.title.trim() : "";
  if (!title) return stop("缺少 title", true);

  if (/学习计划|学习日记|学习笔记/.test(title)) {
    return stop(
      "这不是普通日程：学习计划请调用 dayline_study_plan，已完成的学习记录请调用 dayline_journal，避免把 Markdown 内容写进事件备注。",
      true,
    );
  }

  const dayMs = writeDate(args.date);
  if (dayMs === null) return stop("日期无效，未写入日程，请确认日期", true);
  const start = parseTime(args.start);
  const end = parseTime(args.end);
  const forcedAllDay = args.all_day === true;
  const allDay = forcedAllDay || !start;

  if (args.start && !start) return stop("start 格式必须是 HH:mm，例如 15:00", true);
  if (args.end && !end) return stop("end 格式必须是 HH:mm，例如 16:00", true);

  const startMs = allDay ? startOfDayMs(dayMs) : atTime(dayMs, start);
  const endMs = !allDay && end ? atTime(dayMs, end) : null;
  if (endMs !== null && endMs <= startMs) return stop("end 必须晚于 start", true);

  const draft = {
    title,
    startMs,
    endMs,
    allDay,
    notes: typeof args.notes === "string" ? args.notes : "",
    source: "mcp",
    remindBeforeMin:
      !allDay && typeof args.remind_before === "number" ? args.remind_before : null,
  };

  if (isRepeatRule(args.repeat)) {
    const result = service.createSeries(draft, args.repeat);
    if (!result.ok) {
      const dates = result.conflicts
        .slice(0, 5)
        .map((item) => dayKeyOf(item.startMs))
        .join("、");
      return stop(
        `⚠️ 这条重复日程没有写入：有 ${result.conflicts.length} 次会撞上已有安排（${dates}${result.conflicts.length > 5 ? "…" : ""}）。\n请先问用户：是换个时间，还是先把那几天处理掉？`,
      );
    }
    return text(
      `✅ 已按「${REPEAT_LABEL[args.repeat]}」写入 ${result.created} 次，从 ${dayKeyOf(startMs)} 开始。`,
    );
  }

  const outcome = service.addEvent(draft, { batchLabel: "AI 写入" });

  if (outcome.kind === "duplicate") {
    return text(`已存在完全相同的事件「${title}」，这次没有重复写入。`);
  }

  const proposed = allDay
    ? `${dayKeyOf(startMs)} 全天`
    : `${dayKeyOf(startMs)} ${fmtTime(startMs)}–${fmtTime(endMs ?? startMs + 3_600_000)}`;

  if (outcome.kind === "conflict") {
    const list = outcome.conflicts.map((e) => `- ${formatEvent(e)}`).join("\n");
    return stop(
      `⚠️ 时间冲突，这条还没有写入日历。\n想加入的事件：${proposed}「${title}」\n已占用：\n${list}\n\n请先问用户想怎么办，然后用 pending_id="${outcome.pendingId}" 调用 dayline_resolve_conflict。可选 choice：${CHOICE_HINT}。`,
    );
  }

  if (outcome.kind === "similar") {
    const list = outcome.conflicts.map((e) => `- ${formatEvent(e)}`).join("\n");
    return stop(
      `⚠️ 这天已经有一件很像的事，这条还没有写入日历。\n想加入的事件：${proposed}「${title}」\n已有：\n${list}\n\n先问用户这是不是同一件事：是同一件 → 用 replace；不是 → 用 keep_both；不确定就不加 → discard。然后调用 dayline_resolve_conflict，pending_id="${outcome.pendingId}"。`,
    );
  }

  return text(
    `✅ ${outcome.kind === "merged" ? "已并入当天" : "已写入日历"}：${formatEvent(outcome.event!)}`,
  );
}

const { version } = createRequire(import.meta.url)("../../package.json") as { version: string };
const planRule = "生成或补充学习计划时，即使已保存项目计划文件，也要同步到 Dayline，除非用户只要草稿或本地文件。首次传完整 Markdown，补充只传新增章节。学习计划必须使用此工具，不要写入普通日程或学习日记。";
const instructions = [
  "所有工作区统一使用 Dayline MCP。学习计划调用 dayline_study_plan。" + planRule + "分别报告项目和日历保存结果。",
  "仅当用户明确要求生成或追加学习日记、记录学习笔记时才调用 dayline_journal。讲解、复盘对话、生成读物本身不授权写入。source 填当前客户端固定名称，当天省略 day。指定事件笔记用 dayline_write_note，先确认真实事件 ID。",
  "单条安排用 dayline_add_event，多条一次用 dayline_add_events。保留常用相对日期，未给时间用全天。首次传地点备注，准点提醒传 0，未要求提醒则省略。",
  "冲突或相似时列出候选，等用户决定再用 dayline_resolve_conflict。暂停后只续交未处理项。",
  "仅按需查询。周查询直接用 dayline_week，区间用 dayline_list_events，包含首尾日期。无需例行预查今天或健康检查。",
  "工具缺失或失败时报告未完成，禁止用 CLI 或 HTTP 代替。结果不明时先核实，不重复写入。",
].join("\n");

export const TOOL_DEFINITIONS = [
  {
    name: "dayline_today",
    description:
      "查询今天和时区。新增日程、追加学习笔记和周查询无需预查今天。",
    inputSchema: { type: "object" as const, properties: {}, additionalProperties: false },
  },
  {
    name: "dayline_week",
    description: "本周传 this，下周传 next。只需调用一次，自动计算周一至周日，无需查今天或检查服务。",
    inputSchema: {
      type: "object" as const,
      properties: { week: { type: "string", enum: ["this", "next"] } },
      required: ["week"],
      additionalProperties: false,
    },
  },
  {
    name: "dayline_list_events",
    description: "列出某段时间内的日程。不传日期则默认今天起 7 天。",
    inputSchema: {
      type: "object" as const,
      properties: {
        from: { type: "string", description: "起始日期 YYYY-MM-DD" },
        to: { type: "string", description: "结束日期 YYYY-MM-DD（含当天，单日查询与 from 相同）" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "dayline_add_event",
    description:
      "把一件事写进日历。notes 只放地点或简短说明，不要用它保存学习计划或学习笔记。没有时间冲突会直接写入并返回结果；如果同一时间已有事件，不会写入，而是返回冲突详情，这时你必须先问用户怎么处理，再调用 dayline_resolve_conflict。",
    inputSchema: eventSchema,
  },
  {
    name: "dayline_add_events",
    description: "多条日程一次传入 events 数组，逐条处理。暂停后先处理当前项，再仅提交未处理的后续项。",
    inputSchema: {
      type: "object" as const,
      properties: { events: { type: "array", minItems: 1, items: eventSchema } },
      required: ["events"],
      additionalProperties: false,
    },
  },
  {
    name: "dayline_pending_conflicts",
    description: "查看所有还没处理的冲突待定项。",
    inputSchema: { type: "object" as const, properties: {}, additionalProperties: false },
  },
  {
    name: "dayline_resolve_conflict",
    description: "处理一条冲突：两个都留、替换原事件、或者放弃这条。",
    inputSchema: {
      type: "object" as const,
      properties: {
        pending_id: { type: "string", description: "冲突待定项的 id" },
        choice: {
          type: "string",
          enum: ["keep_both", "replace", "discard"],
          description: CHOICE_HINT,
        },
      },
      required: ["pending_id", "choice"],
      additionalProperties: false,
    },
  },
  {
    name: "dayline_stop_series",
    description:
      "停掉一条重复日程：未来还没发生的删掉，已经发生的保留。参数传这条系列里任意一次的短 id。",
    inputSchema: {
      type: "object" as const,
      properties: {
        event_id: { type: "string", description: "重复日程里任意一次事件的短 id" },
      },
      required: ["event_id"],
      additionalProperties: false,
    },
  },
  {
    name: "dayline_write_note",
    description:
      "给某条日程写一篇 markdown 学习笔记（会保存成 .md 文件，覆盖这条事件原有的笔记）。先用 dayline_today 或 dayline_list_events 拿到事件的短 id。",
    inputSchema: {
      type: "object" as const,
      properties: {
        event_id: { type: "string", description: "事件的短 id，例如 dayline_today 输出里 id= 后面那 8 位" },
        markdown: { type: "string", description: "笔记正文，markdown 格式" },
      },
      required: ["event_id", "markdown"],
      additionalProperties: false,
    },
  },
  {
    name: "dayline_study_plan",
    description: planRule + "仅当用户另要提醒时再建定时事件。",
    inputSchema: {
      type: "object" as const,
      properties: {
        date: { type: "string", description: "明天、后天、下周三或 YYYY-MM-DD" },
        markdown: { type: "string", description: "完整计划正文，使用 ## 阶段、### 任务和清单。不写一级标题，不包代码围栏。补充时仅写新内容。" },
      },
      required: ["date", "markdown"],
      additionalProperties: false,
    },
  },
  {
    name: "dayline_journal",
    description:
      "仅在用户明确要求写入学习日记或追加学习笔记时调用。每日日记按 source 查找已有来源并追加，没有才新建分组。提供读物或讨论学习内容时不自动写入。计划使用 dayline_study_plan。",
    inputSchema: {
      type: "object" as const,
      properties: {
        content: {
          type: "string",
          description: journal.journalRule,
        },
        source: { type: "string", description: "必填，来源 AI 名称，例如 DSH / Kimi / 豆包，作为日记目录的一级节点" },
        day: {
          type: "string",
          description: "当天学习笔记省略此字段。补记可传昨天或 YYYY-MM-DD。",
        },
      },
      required: ["content", "source"],
      additionalProperties: false,
    },
  },
];

export async function runTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
  switch (name) {
    case "dayline_today": {
      const snap = service.todaySnapshot();
      const lines = snap.events.length
        ? snap.events.map((e) => `- ${formatEvent(e, true)}`).join("\n")
        : "- 今天还没有任何安排";
      const pending = store.listPending("open");
      return text(
        `今天是 ${snap.dayKey}（时区偏移 ${-new Date().getTimezoneOffset() / 60 >= 0 ? "+" : ""}${
          -new Date().getTimezoneOffset() / 60
        }）。\n今天的安排：\n${lines}${
          pending.length ? `\n\n还有 ${pending.length} 条冲突等你决定。` : ""
        }\n\n（以上只有今天。本周或下周请用 dayline_week，其他日期请用 dayline_list_events 查对应日期区间。）`,
      );
    }

    case "dayline_week": {
      if (args.week !== "this" && args.week !== "next") return text("week 必须为 this 或 next", true);
      const today = startOfDayMs(Date.now());
      const offset = (new Date(today).getDay() + 6) % 7;
      const monday = addDays(today, (args.week === "next" ? 7 : 0) - offset);
      return runTool("dayline_list_events", { from: dayKeyOf(monday) });
    }
    case "dayline_list_events": {
      const from = args.from === undefined ? startOfDayMs(Date.now()) : parseDate(args.from);
      if (from === null) return text("from 日期无效", true);
      const to = args.to === undefined ? addDays(from, 6) : parseDate(args.to);
      if (to === null || to < from) return text("to 日期无效或早于 from", true);
      const events = service.rangeEvents(from, addDays(to, 1));
      if (events.length === 0) return text(`${dayKeyOf(from)} 到 ${dayKeyOf(to)} 之间没有安排。`);
      return text(
        [
          `${dayKeyOf(from)} 到 ${dayKeyOf(to)}，共 ${events.length} 件事：`,
          ...events.map((e) => `- ${formatEvent(e, true)}`),
        ].join("\n"),
      );
    }

    case "dayline_add_event":
      return addOne(args);
    case "dayline_add_events": {
      const items = args.events;
      if (!Array.isArray(items) || !items.length) return text("请提供非空 events 数组", true);
      const lines: string[] = [];
      for (const [i, item] of items.entries()) {
        try {
          if (!item || typeof item !== "object" || Array.isArray(item)) {
            return text([...lines, `第 ${i + 1} 条格式错误，已暂停，后续未执行`].join("\n"), true);
          }
          const result = addOne(item);
          lines.push(`${i + 1}. ${result.content[0].text}`);
          if (result.paused) {
            lines.push(`第 ${i + 1} 条暂停，后续 ${items.length - i - 1} 条未执行。保留此前结果，勿整批重试。`);
            return text(lines.join("\n"), result.isError);
          }
        } catch (error) {
          lines.push(`第 ${i + 1} 条异常，先核实写入结果。后续未执行。请勿整批重试。${(error as Error).message}`);
          return text(lines.join("\n"), true);
        }
      }
      return text(lines.join("\n"));
    }

    case "dayline_pending_conflicts": {
      const pending = store.listPending("open");
      if (pending.length === 0) return text("没有待处理的事。");
      const lines = pending.map((p) => {
        const when = p.incoming.allDay
          ? `${dayKeyOf(p.incoming.startMs)} 全天`
          : `${dayKeyOf(p.incoming.startMs)} ${fmtTime(p.incoming.startMs)}`;
        const against = p.conflicts.map((e) => formatEvent(e)).join("；");
        const why = p.reason === "similar" ? "与这些很像" : "与这些冲突";
        return `- ${p.id.slice(0, 8)}：想加入 ${when}「${p.incoming.title}」，${why}：${against}`;
      });
      return text(`待处理：\n${lines.join("\n")}`);
    }

    case "dayline_resolve_conflict": {
      const pendingId = typeof args.pending_id === "string" ? args.pending_id : "";
      const choice = args.choice as ConflictChoice;
      if (!pendingId) return text("缺少 pending_id", true);
      if (!["keep_both", "replace", "discard"].includes(choice)) {
        return text(`choice 必须是 ${CHOICE_HINT}`, true);
      }
      const outcome = service.resolvePending(pendingId, choice);
      if (!outcome.ok) return text(outcome.reason ?? "这条待定项不存在或已经处理过了", true);
      if (outcome.action === "discarded") return text("已放弃这条，没有写入日历。");
      if (outcome.action === "replaced") {
        return text(
          `✅ 已替换：删掉了 ${outcome.deleted.length} 条旧事件，写入 ${formatEvent(outcome.event!)}`,
        );
      }
      return text(`✅ 两个都留，已写入 ${formatEvent(outcome.event!)}`);
    }

    case "dayline_stop_series": {
      const arg = typeof args.event_id === "string" ? args.event_id.trim() : "";
      if (!arg) return text("缺少 event_id", true);
      const matches = store.findEventsByIdPrefix(arg);
      if (matches.length === 0) return text(`找不到 id 以 ${arg} 开头的事件`, true);
      if (matches.length > 1) return text(`id 前缀 ${arg} 匹配到多条，请给更长的 id`, true);
      const seriesId = matches[0].seriesId;
      if (!seriesId) return text(`「${matches[0].title}」不是重复日程。`, true);
      const result = service.stopSeries(seriesId);
      return text(
        `✅ 已停止「${matches[0].title}」的重复：删掉未来 ${result.removed} 次，已经过去的保留。`,
      );
    }

    case "dayline_write_note": {
      const eventArg = typeof args.event_id === "string" ? args.event_id.trim() : "";
      const markdown = typeof args.markdown === "string" ? args.markdown : "";
      if (!eventArg) return text("缺少 event_id", true);
      if (!markdown.trim()) return text("缺少 markdown 正文", true);

      const matches = store.findEventsByIdPrefix(eventArg);
      if (matches.length === 0) return text(`找不到 id 以 ${eventArg} 开头的事件`, true);
      if (matches.length > 1) {
        return text(
          `id 前缀 ${eventArg} 匹配到多条：${matches.map((e) => e.title).join("、")}，请给更长的 id`,
          true,
        );
      }

      const event = matches[0];
      const view = notes.saveNote(event.id, markdown);
      return text(`✅ 已写入笔记 notes/${view.fileName}（${event.title}）`);
    }

    case "dayline_study_plan": {
      const date = writeDate(args.date);
      if (!args.date || date === null || typeof args.markdown !== "string" || !args.markdown.trim()) {
        return text("请提供有效的计划日期和 Markdown 正文", true);
      }
      const plan = service.saveStudyPlan(date, args.markdown.trim());
      return text(`${dayKeyOf(date)} 学习计划已保存到 ${plan.fileName}，点击日历中的学习计划查看。`);
    }
    case "dayline_journal": {
      const content = typeof args.content === "string" ? args.content : "";
      const source = typeof args.source === "string" ? args.source.trim() : "";
      if (!content.trim()) return text("content 不能为空", true);
      if (!source) return text("source 不能为空，请传入来源 AI 名称，例如 DSH / Kimi / 豆包", true);

      const day = writeDate(args.day);
      if (day === null) return text("日期无效，未追加笔记，请确认日期", true);
      const formatError = journal.journalFormatError(content, source);
      if (formatError) return text(formatError, true);
      const result = journal.appendJournal({ content, source, dayKey: dayKeyOf(day) });
      const shown = result.file.split(/[\\/]/).slice(-3).join("/");
      return text(
        `✅ 已追加到 ${shown}（${result.dayKey}）\n点击「学习日记」的笔记图标查看全文。`,
      );
    }

    default:
      return text(`未知工具：${name}`, true);
  }
}

export function createMcpServer(): Server {
  const server = new Server(
    { name: "dayline", version },
    { capabilities: { tools: {} }, instructions },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOL_DEFINITIONS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const started = performance.now();
    try {
      return await runTool(name, (args ?? {}) as Record<string, unknown>);
    } catch (error) {
      return text(`执行失败：${(error as Error).message}`, true);
    } finally {
      if (process.env.DAYLINE_MCP_TIMING === "1") {
        console.error(`[dayline] ${JSON.stringify(name)} ${(performance.now() - started).toFixed(2)} ms`);
      }
    }
  });

  return server;
}
