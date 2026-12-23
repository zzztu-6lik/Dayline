import { headingsOf, journalHeadings, sourceKey } from "../shared/journalMarkdown.ts";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dayKeyOf, startOfDayMs } from "../shared/datetime.ts";
import { getSettings } from "./settings.ts";
import * as store from "./store.ts";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * 学习日记：一天一个文件，只追加不重写。
 * 和「事件笔记」是两回事——那个挂在一件事上，这个挂在一天上。
 *
 * 目录优先用设置里的 journalDir（想放进自己的学习仓库就填那里），
 * 没填就落在仓库的 journal/。
 */
export function journalRoot(): string {
  const configured = getSettings().journalDir.trim();
  if (configured) return path.resolve(configured);
  return path.join(projectRoot, "journal");
}

export function journalFileName(dayKey: string): string {
  return `${dayKey}.md`;
}

export function journalPath(dayKey: string): string {
  const root = journalRoot();
  const full = path.resolve(root, journalFileName(dayKey));
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error("日记路径非法");
  return full;
}

const HEADER = (dayKey: string) =>
  `# ${dayKey} 学习日记\n\n> 一天一个文件，按来源和主题分组；只追加不覆盖。\n`;

export function readJournal(dayKey: string): string {
  const file = journalPath(dayKey);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

export interface JournalEntry {
  content: string;
  /** 哪个 AI / 哪次对话写的，也用它当块标题 */
  source?: string;
  dayKey?: string;
  nowMs?: number;
}

export interface JournalResult {
  dayKey: string;
  file: string;
  appended: string;
  /** 这一天第一次写时创建的日历事件；之后为 null */
  eventId: string | null;
}

export const journalRule = "提交本次新增的完整 Markdown 正文，保留学习过程、问题和验证结果，勿压缩为摘要或只传路径。不要重复来源标题。满 300 个非空白字符时至少分两章，每章用独立一行的 ### 主题，下一行写正文。";

/** 仅约束 AI 新提交的内容，旧日记和手动编辑不受影响。 */
export function journalFormatError(content: string, source: string): string | null {
  if (Array.from(content.replace(/\s/g, "")).length < 300) return null;
  const headings = headingsOf(content);
  const chapters = headings.filter((h, i) =>
    h.text && sourceKey(h.text) !== sourceKey(source) &&
    content.slice(h.end, headings[i + 1]?.start).trim()
  );
  if (chapters.length >= 2) return null;
  return "未写入。请保留全文并按主题分章，再调用 dayline_journal。格式示例：\n### 字段校验\n说明遇到的问题和解决过程。\n\n### 测试验证\n记录实际结果和未解决的问题。";
}

/** 来源独占二级标题。保持正文层次，示例、代码和普通段落按原文保存。 */
export function formatJournalEntry(content: string): string {
  let body = content.trim();
  const headings = headingsOf(body);
  const shift = 3 - Math.min(3, ...headings.map(h => h.level));
  for (const { start, end, level } of headings.reverse()) {
    const original = body.slice(start, end);
    const depth = Math.min(6, level + shift);
    if (level === depth) continue;
    const title = original.replace(/^#{1,6}[ \t]*/, "").replace(/\r?\n {0,3}[=-]+[ \t]*$/, "");
    body = body.slice(0, start) + "#".repeat(depth) + " " + title + body.slice(end);
  }
  return body;
}

function cleanSource(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/^#+\s*/, "").trim().slice(0, 40) || "对话";
}

/**
 * 把新内容塞进 `## <来源>` 这一块的末尾；没有这一块就新建。
 *
 * 为什么按 AI 分块、而不是按时间平铺：
 * 同一天里 DSH 说两段、Kimi 说一段，平铺出来是三个时间戳小标题，
 * 回看时根本拼不出"这一天学了什么"。按 AI 分块后，同一个 AI 的东西
 * 再散也堆在自己那一块里，不同 AI 互不覆盖。
 *
 * 别人的块永远不动——这是硬规则，不给开关。
 */
export function appendJournal(entry: JournalEntry): JournalResult {
  const now = entry.nowMs ?? Date.now();
  const dayKey = entry.dayKey ?? dayKeyOf(now);
  const content = entry.content.trim();
  if (!content) throw new Error("内容不能为空");

  const source = cleanSource(entry.source ?? "对话");
  const heading = `## ${source}`;
  const formatted = formatJournalEntry(content);

  const file = journalPath(dayKey);
  fs.mkdirSync(path.dirname(file), { recursive: true });

  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : HEADER(dayKey);
  fs.writeFileSync(file, insertIntoBlock(current, heading, formatted), "utf8");

  // 日历上留一个全天事件当"锚点"，一天只有一条，反复写不会变多
  const eventId = ensureJournalEvent(dayKey, file);

  return { dayKey, file, appended: `${heading}\n\n${formatted}`, eventId };
}

/** 纯字符串操作，方便单独测 */
export function insertIntoBlock(text: string, heading: string, content: string): string {
  const sources = journalHeadings(text).filter(h => h.level === 2);
  const key = sourceKey(heading.slice(3));
  const index = sources.findIndex(h => sourceKey(h.text) === key);
  const end = index < 0 ? text.length : sources[index + 1]?.start ?? text.length;
  const before = text.slice(0, end).trimEnd();
  const block = index < 0 ? heading + "\n\n" + content : content;
  return before + "\n\n" + block + "\n" + (end < text.length ? "\n" + text.slice(end) : "");
}

const JOURNAL_TAG = "学习";
const ANCHOR_TITLE = "学习日记";

export function findJournalEvent(dayKey: string) {
  return store
    .listEventsByDayKey(dayKey)
    .find((event) => event.allDay && event.title === ANCHOR_TITLE);
}

/**
 * 这一天的「学习日记」事件：第一次写日记时建，之后只维护 Markdown 文件入口。
 * 不动时间、不动状态——你可能已经点过完成。
 */
function ensureJournalEvent(dayKey: string, file: string): string {
  const existing = findJournalEvent(dayKey);
  if (existing) {
    // 正文只保存在 Markdown。事件本身是入口，不重复塞一段容易误解的摘要。
    store.updateEvent(existing.id, { notes: "" });
    return existing.id;
  }

  const start = startOfDayMs(new Date(`${dayKey}T12:00:00`).getTime());
  const now = new Date().toISOString();
  const event = {
    id: crypto.randomUUID(),
    title: ANCHOR_TITLE,
    startMs: start,
    endMs: start,
    allDay: true,
    dayKey,
    notes: "",
    status: "planned" as const,
    source: "journal",
    sourceRef: path.basename(file),
    tags: [JOURNAL_TAG],
    batchId: null,
    notePath: `journal/${path.basename(file)}`,
    seriesId: null,
    remindBeforeMin: null,
    remindedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  store.insertEvent(event);
  return event.id;
}

