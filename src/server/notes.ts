import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dateLabel, fmtTime } from "../shared/datetime.ts";
import type { DaylineEvent } from "../shared/types.ts";
import { chatText, llmConfig } from "./llm.ts";
import { journalRoot } from "./journal.ts";
import * as store from "./store.ts";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** 笔记就是磁盘上的 .md 文件，数据库只存文件名 */
export function notesRoot(): string {
  return process.env.DAYLINE_NOTES
    ? path.resolve(process.env.DAYLINE_NOTES)
    : path.join(projectRoot, "notes");
}

export function slugify(title: string): string {
  const cleaned = title
    .replace(/[·•|、]+/g, " ")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 40);
  return cleaned || "note";
}

function resolveNoteFile(fileName: string): string {
  const root = notesRoot();
  const full = path.resolve(root, fileName);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error("笔记路径非法");
  }
  return full;
}

function fileNameFor(event: Pick<DaylineEvent, "id" | "title" | "dayKey">): string {
  const base = `${event.dayKey}-${slugify(event.title)}`;
  if (!fs.existsSync(resolveNoteFile(`${base}.md`))) return `${base}.md`;
  // 同名标题撞了，加个短 id，绝不覆盖别人的笔记
  return `${base}-${event.id.slice(0, 4)}.md`;
}

export interface NoteView {
  eventId: string;
  title: string;
  fileName: string;
  content: string;
}

/**
 * notePath 有两种：普通笔记是文件名（落在 notes/），
 * 学习日记是 `journal/YYYY-MM-DD.md`，落在 journal/。
 */
const JOURNAL_PREFIX = "journal/";

export function resolveNotePath(notePath: string): string {
  if (notePath.startsWith(JOURNAL_PREFIX)) {
    const root = journalRoot();
    const full = path.resolve(root, notePath.slice(JOURNAL_PREFIX.length));
    if (full !== root && !full.startsWith(root + path.sep)) throw new Error("笔记路径非法");
    return full;
  }
  return resolveNoteFile(notePath);
}

export function readNote(eventId: string): NoteView | null {
  const event = store.getEvent(eventId);
  if (!event?.notePath) return null;
  const file = resolveNotePath(event.notePath);
  if (!fs.existsSync(file)) return null;
  return {
    eventId,
    title: event.title,
    fileName: event.notePath,
    content: fs.readFileSync(file, "utf8"),
  };
}

export function saveNote(eventId: string, content: string): NoteView {
  const event = store.getEvent(eventId);
  if (!event) throw new Error("事件不存在");

  const fileName = event.notePath ?? fileNameFor(event);
  const file = resolveNotePath(fileName);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");

  if (event.notePath !== fileName) store.setNotePath(eventId, fileName);
  return { eventId, title: event.title, fileName, content };
}

export function removeNote(eventId: string): boolean {
  const event = store.getEvent(eventId);
  if (!event?.notePath) return false;
  const file = resolveNotePath(event.notePath);
  if (fs.existsSync(file)) fs.unlinkSync(file);
  store.setNotePath(eventId, null);
  return true;
}

const SYSTEM_PROMPT = `你是学习笔记整理助手。用户会把一次学习的时间、标题和素材给你，你要写一篇「三天后回看还能立刻想起来」的笔记。
要求：
1. 只输出 markdown 正文，不要用代码围栏包住整篇，不要写"以下是"之类的开场白。
2. 结构固定：一句话总结 / 关键点 / 没搞懂的 / 下一步。关键点要具体到概念、命令或结论，不要写"学习了相关知识"这种空话。
3. 素材里没提到的内容不要编。
4. 中文写作，简洁。`;

/** 备份时把 notes/ 里所有 .md 一起打包 */
export function listNotes(): { fileName: string; content: string }[] {
  const root = notesRoot();
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter((name) => name.endsWith(".md"))
    .map((name) => ({ fileName: name, content: fs.readFileSync(path.join(root, name), "utf8") }));
}

/** 恢复备份时把笔记写回去 */
export function restoreNote(fileName: string, content: string): void {
  const file = resolveNoteFile(fileName);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

function buildPrompt(event: DaylineEvent, source: string): string {
  const when = event.allDay
    ? `${event.dayKey} 全天`
    : `${dateLabel(event.startMs)} ${fmtTime(event.startMs)}–${fmtTime(event.endMs)}`;
  return `事件：${event.title}（${when}）
备注：${event.notes || "无"}
素材：
${source.trim() || "（没有额外素材，就按标题列一个提纲）"}`;
}

function tidyMarkdown(raw: string): string {
  return raw
    .replace(/^\s*```(?:markdown|md)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim()
    .concat("\n");
}

function templateNote(event: DaylineEvent, source: string, reason?: string): string {
  const when = event.allDay ? `${event.dayKey} 全天` : `${event.dayKey} ${fmtTime(event.startMs)}`;
  const lines = [
    `# ${event.title}`,
    "",
    `> ${when}${reason ? ` · ${reason}` : ""}`,
    "",
    "## 一句话总结",
    "",
    "## 关键点",
    "",
    "- ",
    "",
    "## 没搞懂的",
    "",
    "- ",
    "",
    "## 下一步",
    "",
    "- ",
  ];
  if (source.trim()) {
    lines.push("", "## 原始素材", "", ...source.trim().split(/\r?\n/).map((line) => `> ${line}`));
  }
  return `${lines.join("\n")}\n`;
}

export interface GenerateResult {
  view: NoteView;
  engine: "llm" | "template";
  warning?: string;
}

/**
 * 有 key 就让模型写，没 key（或调用失败）就落一份可填的模板。
 * 已经写过笔记时，模型失败不会用模板覆盖你的东西。
 */
export async function generateNote(eventId: string, source = ""): Promise<GenerateResult> {
  const event = store.getEvent(eventId);
  if (!event) throw new Error("事件不存在");

  const config = llmConfig();
  if (config) {
    try {
      const content = await chatText(SYSTEM_PROMPT, buildPrompt(event, source), config);
      return { view: saveNote(eventId, tidyMarkdown(content)), engine: "llm" };
    } catch (error) {
      if (readNote(eventId)) {
        throw new Error(`生成失败，已保留你原来的笔记：${(error as Error).message}`);
      }
      return {
        view: saveNote(eventId, templateNote(event, source, "模型调用失败，已降级为模板")),
        engine: "template",
        warning: (error as Error).message,
      };
    }
  }

  return { view: saveNote(eventId, templateNote(event, source)), engine: "template" };
}
