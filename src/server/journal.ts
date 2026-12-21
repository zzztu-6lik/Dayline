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
  `# ${dayKey} 学习日记\n\n> 一天一个文件，按 AI 和时间分块；只追加不覆盖。\n`;

export function readJournal(dayKey: string): string {
  const file = journalPath(dayKey);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

function clock(nowMs: number): string {
  const d = new Date(nowMs);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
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

/** 每次追加都留下时间小标题，避免不同对话的正文粘成一段备注。 */
export function formatJournalEntry(nowMs: number, content: string): string {
  return `### ${clock(nowMs)} 学习记录\n\n${content.trim()}`;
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
  const formatted = formatJournalEntry(now, content);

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
  const marker = `\n${heading}\n`;
  const at = text.indexOf(marker);

  if (at === -1) {
    return `${text.replace(/\s+$/, "")}\n\n${heading}\n\n${content}\n`;
  }

  // 这一块的结尾 = 下一个 `## ` 标题之前
  const bodyStart = at + marker.length;
  const rest = text.slice(bodyStart);
  const nextHeading = rest.search(/\n## /);
  const bodyEnd = nextHeading === -1 ? text.length : bodyStart + nextHeading + 1;

  const before = text.slice(0, bodyEnd).replace(/\s+$/, "");
  const after = text.slice(bodyEnd);
  return `${before}\n\n${content}\n${after}`;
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

