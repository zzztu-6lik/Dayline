import { DAY_MS, addDays, dayKeyOf, localDateTime, startOfDayMs } from "../shared/datetime.ts";
import type { Candidate } from "../shared/types.ts";
import { chatJson, extractJsonBlock, llmConfig } from "./llm.ts";

const WEEKDAY_INDEX: Record<string, number> = {
  一: 0,
  二: 1,
  三: 2,
  四: 3,
  五: 4,
  六: 5,
  日: 6,
  天: 6,
  "1": 0,
  "2": 1,
  "3": 2,
  "4": 3,
  "5": 4,
  "6": 5,
  "7": 6,
};

const RELATIVE_DAYS: Record<string, number> = {
  今天: 0,
  今日: 0,
  明天: 1,
  明日: 1,
  后天: 2,
  大后天: 3,
};

interface DateHint {
  ms: number;
  matched: string;
  confidence: number;
}

interface TimeHint {
  startMs: number;
  endMs: number | null;
  matched: string[];
}

function localDateMs(y: number, m: number, d: number): number {
  return new Date(y, m - 1, d).getTime();
}

/** 只认显式写法；认不出来就返回 null，宁可漏也不猜。 */
export function findDate(line: string, nowMs: number): DateHint | null {
  const full = line.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/);
  if (full) {
    return {
      ms: localDateMs(Number(full[1]), Number(full[2]), Number(full[3])),
      matched: full[0],
      confidence: 1,
    };
  }

  const monthDay = line.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
  if (monthDay) {
    const year = new Date(nowMs).getFullYear();
    return {
      ms: localDateMs(year, Number(monthDay[1]), Number(monthDay[2])),
      matched: monthDay[0],
      confidence: 0.95,
    };
  }

  for (const [word, offset] of Object.entries(RELATIVE_DAYS)) {
    if (line.includes(word)) {
      return {
        ms: addDays(startOfDayMs(nowMs), offset),
        matched: word,
        confidence: 0.9,
      };
    }
  }

  const weekday = line.match(/(下下|下|本|这)?\s*(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/);
  if (weekday) {
    const target = WEEKDAY_INDEX[weekday[2]];
    if (target !== undefined) {
      const base = startOfDayMs(nowMs);
      const todayIndex = (new Date(base).getDay() + 6) % 7;
      let delta = (target - todayIndex + 7) % 7;
      const qualifier = weekday[1] ?? "";
      if (qualifier === "下") delta = delta === 0 ? 7 : delta + 7;
      if (qualifier === "下下") delta = delta === 0 ? 14 : delta + 14;
      return { ms: addDays(base, delta), matched: weekday[0], confidence: 0.8 };
    }
  }

  return null;
}

function normalizeHour(hour: number, meridiem?: string): number {
  if (!meridiem) return hour;
  if (["下午", "晚上", "傍晚", "夜里"].includes(meridiem) && hour < 12) return hour + 12;
  if (meridiem === "中午" && hour <= 1) return hour + 12;
  if (meridiem === "凌晨" && hour === 12) return 0;
  if (["上午", "早上", "早晨"].includes(meridiem) && hour === 12) return 0;
  return hour;
}

/** 同一天内找开始时间，顺带认 15:00-16:00 这种区间。 */
export function findTime(line: string, dateMs: number): TimeHint | null {
  const colon = line.match(/(上午|早上|早晨|中午|下午|傍晚|晚上|夜里|凌晨)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (colon) {
    const start = localDateTime(
      dayKeyOf(dateMs),
      `${String(normalizeHour(Number(colon[2]), colon[1])).padStart(2, "0")}:${colon[3]}`,
    );
    const range = line
      .slice(colon.index! + colon[0].length)
      .match(/^\s*[-~—到至]\s*(\d{1,2})\s*[:：]\s*(\d{2})/);
    const end = range
      ? localDateTime(
          dayKeyOf(dateMs),
          `${String(normalizeHour(Number(range[1]), colon[1])).padStart(2, "0")}:${range[2]}`,
        )
      : null;
    return { startMs: start, endMs: end, matched: range ? [colon[0] + range[0], range[0], colon[0]] : [colon[0]] };
  }

  const cjk = line.match(
    /(上午|早上|早晨|中午|下午|傍晚|晚上|夜里|凌晨)?\s*([一二三四五六七八九十两]{1,3}|\d{1,2})\s*[点時时]\s*(半|一刻|([一二三四五六七八九十]{1,3}|\d{1,2})\s*分?)?/,
  );
  if (cjk) {
    const rawHour = cnToNumber(cjk[2]);
    if (rawHour === null) return null;
    const hour = normalizeHour(rawHour, cjk[1]);
    const minute = cjk[3] === "半" ? 30 : cjk[3] === "一刻" ? 15 : cjk[4] ? (cnToNumber(cjk[4]) ?? 0) : 0;
    const start = localDateTime(
      dayKeyOf(dateMs),
      `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    );
    return { startMs: start, endMs: null, matched: [cjk[0]] };
  }

  return null;
}

const CN_DIGIT: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/** 「三点」「十五点」「10点」都要认，中文数字在口语里太常见了 */
export function cnToNumber(raw: string): number | null {
  const text = raw.trim();
  if (/^\d+$/.test(text)) return Number(text);
  if (text === "十") return 10;
  if (/^十[一二三四五]$/.test(text)) return 10 + CN_DIGIT[text[1]];
  if (/^[一二三四五六七八九零两]$/.test(text)) return CN_DIGIT[text];
  return null;
}

const SPEAKER = /^\s*(?:我|你|他|她|AI|ai|用户|助手|机器人|面试官|user|assistant|system|ChatGPT|GPT|Claude|Kimi|豆包|文心|通义|DeepSeek|Qwen)\s*[:：]\s*/;
const FILLER =
  /^(?:好|嗯|行|OK|ok)[，,、\s]+|^(?:那(?:就|么)?|然后|另外|还有|顺便|接着|建议你|建议|记得|别忘了|要记得|你可以|可以|需要|先|把|要)\s*[，,]?\s*/;

function stripLead(segment: string): string {
  let rest = segment;
  for (let i = 0; i < 4; i += 1) {
    const next = rest.replace(SPEAKER, "").replace(FILLER, "");
    if (next === rest) break;
    rest = next;
  }
  return rest;
}

/**
 * 一条话里可能有好几个小句，只有带时间标记的那一小句才是这件事本身。
 * 「另外这周三下午三点前把简历投出去，走官网内推链接会快一些」
 *   → 取「另外这周三下午三点前把简历投出去」。
 */
function pickClause(line: string, needles: string[]): string {
  const parts = line
    .split(/[，。；！？,;!?]/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 1) return line;
  for (const part of parts) {
    if (needles.some((needle) => needle && part.includes(needle))) return part;
  }
  return line;
}

function cleanTitle(clause: string, tokens: string[], allDay: boolean): string {
  let rest = stripLead(clause);
  for (const token of tokens) {
    if (token) rest = rest.replace(token, " ");
  }
  rest = stripLead(rest);
  if (allDay) rest = rest.replace(/^\s*全天\s*/, "");
  return rest
    .replace(/^[\s>*\-•·+□▢\[\]()（）\d.、)】「」"'“”]+/, "")
    .replace(/^[前中后]\s*/, "") // 「下午三点前把简历投出去」里的「前」
    .replace(/^[\s\-–—:：,，、]+/, "")
    .replace(/[\s\-–—:：,，、。！!？?；;.]+$/, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 80);
}

/**
 * 规则解析：只认「3月5日 15:00」「下周三 下午三点」这类显式写法。
 * 好处是零依赖、零联网、结果可预测；代价是不认「下周三下午三点左右吧」这种。
 */
export function ruleExtract(text: string, nowMs = Date.now()): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.length > 200) continue;

    const date = findDate(line, nowMs);
    if (!date) continue;

    const time = findTime(line, date.ms);
    const allDay = !time;
    const clause = pickClause(line, [date.matched, ...(time?.matched ?? [])]);
    const title = cleanTitle(clause, [date.matched, ...(time?.matched ?? [])], allDay);
    if (!title || title.length < 2) continue;

    const startMs = time ? time.startMs : startOfDayMs(date.ms);
    const key = `${title}@${startMs}`;
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      title,
      startMs,
      endMs: time?.endMs ?? null,
      allDay: time === null,
      notes: "",
      confidence: Math.min(0.95, date.confidence * (time ? 0.95 : 0.72)),
      evidence: line,
    });
  }

  return out.slice(0, 60);
}

const SYSTEM_PROMPT = `你是一个日程抽取器。输入是一段人与 AI 的对话记录，你要找出其中带有明确时间承诺的事项。
只输出 JSON，格式为 {"events":[{"title":"","date":"YYYY-MM-DD","start":"HH:mm 或 null","end":"HH:mm 或 null","all_day":false,"evidence":"原文那一行"}]}。
规则：
1. 只抽取「要做的事」，不要抽取闲聊、建议、假设。
2. 必须能推出具体日期；推不出日期就不要输出。
3. 用户说「明天」「周五」这类相对时间，请结合下面给出的今天日期换算成绝对日期。
4. title 要短，动词开头，例如「投递字节跳动实习」「复习第三章」。
5. 没有具体时刻就设 all_day 为 true，start 为 null。`;

function buildUserPrompt(text: string, nowMs: number): string {
  const d = new Date(nowMs);
  const weekday = ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
  return `今天是 ${dayKeyOf(nowMs)}（周${weekday}），时区 UTC${d.getTimezoneOffset() <= 0 ? "+" : "-"}${Math.abs(d.getTimezoneOffset() / 60)}。

对话记录：
---
${text.slice(0, 12_000)}
---`;
}

function candidatesFromLlm(raw: unknown, nowMs: number): Candidate[] {
  const events = (raw as { events?: unknown })?.events;
  if (!Array.isArray(events)) return [];
  const out: Candidate[] = [];
  for (const item of events) {
    const e = item as Record<string, unknown>;
    const title = typeof e.title === "string" ? e.title.trim() : "";
    const date = typeof e.date === "string" ? e.date : "";
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const start = typeof e.start === "string" && /^\d{1,2}:\d{2}$/.test(e.start) ? e.start : null;
    const end = typeof e.end === "string" && /^\d{1,2}:\d{2}$/.test(e.end) ? e.end : null;
    const allDay = !start;
    const startMs = localDateTime(date, start);
    out.push({
      title: title.slice(0, 80),
      startMs,
      endMs: end && !allDay ? localDateTime(date, end) : null,
      allDay,
      notes: "",
      confidence: 0.9,
      evidence: typeof e.evidence === "string" ? e.evidence.slice(0, 200) : "",
    });
  }
  return dedupe(out).slice(0, 60);
}

function dedupe(list: Candidate[]): Candidate[] {
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const c of list) {
    const key = `${c.title}@${startOfDayMs(c.startMs)}@${c.allDay ? "d" : c.startMs}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}

export interface ExtractResult {
  candidates: Candidate[];
  engine: "llm" | "rule";
  warning?: string;
}

/**
 * 两条通道：配了 key 就走模型（理解力强），没配或调用失败就退回规则解析
 * （宁可少抽也不能把你整段对话发出去——而且是静默失败，不阻塞流程）。
 */
export async function extractCandidates(text: string, nowMs = Date.now()): Promise<ExtractResult> {
  const trimmed = text.trim();
  if (!trimmed) return { candidates: [], engine: "rule" };

  const config = llmConfig();
  if (config) {
    try {
      const raw = await chatJson(SYSTEM_PROMPT, buildUserPrompt(trimmed, nowMs), config);
      return { candidates: candidatesFromLlm(extractJsonBlock(raw), nowMs), engine: "llm" };
    } catch (error) {
      return {
        candidates: ruleExtract(trimmed, nowMs),
        engine: "rule",
        warning: `模型抽取失败，已退回规则解析：${(error as Error).message}`,
      };
    }
  }

  return { candidates: ruleExtract(trimmed, nowMs), engine: "rule" };
}

export { addDays, DAY_MS };
