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

const HEADER = (dayKey: string) => `# ${dayKey} 学习日记\n\n> 由 Dayline 在对话里自动追加；一天一个文件，只追加不覆盖。\n`;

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
  /** 哪个 AI / 哪次对话写的，方便以后分辨 */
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

/**
 * 追加一条。同一分钟内同名来源再写一次会合并进上一段，
 * 避免 AI 一句话拆成五次调用时刷出一屏小标题。
 */
export function appendJournal(entry: JournalEntry): JournalResult {
  const now = entry.nowMs ?? Date.now();
  const dayKey = entry.dayKey ?? dayKeyOf(now);
  const content = entry.content.trim();
  if (!content) throw new Error("内容不能为空");

  const source = (entry.source ?? "对话").trim() || "对话";
  const stamp = clock(now);
  const block = `\n## ${stamp} · ${source}\n\n${content}\n`;

  const file = journalPath(dayKey);
  fs.mkdirSync(path.dirname(file), { recursive: true });

  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, `${HEADER(dayKey)}${block}`, "utf8");
  } else {
    const current = fs.readFileSync(file, "utf8");
    const lastHeading = `## ${stamp} · ${source}`;
    // 同一分钟、同一来源：并进上一段，不新起标题
    if (current.includes(lastHeading)) {
      const next = `${current.replace(/\s+$/, "")}\n\n${content}\n`;
      fs.writeFileSync(file, next, "utf8");
    } else {
      fs.writeFileSync(file, `${current.replace(/\s+$/, "")}\n${block}`, "utf8");
    }
  }

  // 日历上留一个全天事件当"锚点"，一天只有一条，反复写不会变多
  const eventId = ensureJournalEvent(dayKey, file, content);

  return { dayKey, file, appended: block.trim(), eventId };
}

const JOURNAL_TAG = "学习";
const ANCHOR_TITLE = "学习日记";

export function findJournalEvent(dayKey: string) {
  return store
    .listEventsByDayKey(dayKey)
    .find((event) => event.allDay && event.title === ANCHOR_TITLE);
}

/**
 * 这一天的「学习日记」事件：第一次写日记时建，之后只更新备注里的摘要。
 * 不动时间、不动状态——你可能已经点过完成。
 */
function ensureJournalEvent(dayKey: string, file: string, latest: string): string {
  const existing = findJournalEvent(dayKey);
  if (existing) {
    store.updateEvent(existing.id, { notes: summarise(latest) });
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
    notes: summarise(latest),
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

function summarise(content: string): string {
  const line = content.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 60)}…` : line;
}
