import { DAY_MS, addDays, dayKeyOf, localDateTime, startOfDayMs } from "../shared/datetime.ts";
import type { Candidate } from "../shared/types.ts";
import { chatJson, extractJsonBlock, llmConfig, type LlmConfig } from "./llm.ts";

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

  // 「12.12」「12.12号」——点号当分隔的简写，手机上打字最常见
  // 后面不能紧跟字母或数量单位，否则「QPS 从 1.2k 提到 4k」会被当成 1 月 2 日
  const dotted = line.match(/(?<![\d.A-Za-z])(\d{1,2})\s*[.．]\s*(\d{1,2})(?:\s*[日号])?(?!\s*(?:[A-Za-z]|万|千|百|%))/);
  if (dotted) {
    const month = Number(dotted[1]);
    const day = Number(dotted[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        ms: localDateMs(new Date(nowMs).getFullYear(), month, day),
        matched: dotted[0],
        confidence: 0.9,
      };
    }
  }

  // 「18号」「22日」——只给日，月份按最近的将来算（过了就下个月）
  const dayOnly = line.match(/(?<![\d.\-/月])(\d{1,2})\s*[日号]/);
  if (dayOnly) {
    const day = Number(dayOnly[1]);
    if (day >= 1 && day <= 31) {
      const now = new Date(nowMs);
      let year = now.getFullYear();
      let month = now.getMonth() + 1;
      if (day < now.getDate()) {
        month += 1;
        if (month > 12) {
          month = 1;
          year += 1;
        }
      }
      return { ms: localDateMs(year, month, day), matched: dayOnly[0], confidence: 0.75 };
    }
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
      const monday = addDays(base, -todayIndex);
      const qualifier = weekday[1] ?? "";

      // 「这周三」「下周三」按自然周算：周一是这一周的起点。
      // 用「最近的那个周三」会算错——周四说「下周二」其实是 5 天后，不是 12 天后。
      let ms: number;
      if (qualifier === "下下") ms = addDays(monday, 14 + target);
      else if (qualifier === "下") ms = addDays(monday, 7 + target);
      else if (qualifier === "本" || qualifier === "这") ms = addDays(monday, target);
      else ms = addDays(base, (target - todayIndex + 7) % 7); // 只说「周三」就取最近的那次

      return { ms, matched: weekday[0], confidence: 0.8 };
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

/** 认出「15:00」「下午三点」「9点半」这类时间写法，返回小时和分钟 */
const COLON_ATOM = /(上午|早上|早晨|中午|下午|傍晚|晚上|夜里|凌晨)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
const CJK_ATOM =
  /(上午|早上|早晨|中午|下午|傍晚|晚上|夜里|凌晨)?\s*([一二三四五六七八九十两]{1,3}|\d{1,2})\s*[点時时]\s*(半|一刻|([一二三四五六七八九十]{1,3}|\d{1,2})\s*分?)?/;
/** 区间后半段：到 / 至 / - / ~ */
const RANGE_TAIL = /^\s*[-~—–到至]\s*(上午|早上|早晨|中午|下午|傍晚|晚上|夜里|凌晨)?\s*([一二三四五六七八九十两]{1,3}|\d{1,2})\s*(?:[:：]\s*(\d{2})|([点時时])\s*(半|一刻|([一二三四五六七八九十]{1,3}|\d{1,2})\s*分?)?)/;

interface Atom {
  index: number;
  length: number;
  hour: number;
  minute: number;
  meridiem?: string;
}

function atomFromColon(m: RegExpMatchArray): Atom {
  return {
    index: m.index ?? 0,
    length: m[0].length,
    hour: normalizeHour(Number(m[2]), m[1]),
    minute: Number(m[3]),
    meridiem: m[1],
  };
}

function atomFromCjk(m: RegExpMatchArray): Atom | null {
  const raw = cnToNumber(m[2]);
  if (raw === null) return null;
  const minute = m[3] === "半" ? 30 : m[3] === "一刻" ? 15 : m[4] ? (cnToNumber(m[4]) ?? 0) : 0;
  return {
    index: m.index ?? 0,
    length: m[0].length,
    hour: normalizeHour(raw, m[1]),
    minute,
    meridiem: m[1],
  };
}

/**
 * 同一天内找开始时间，顺带认 15:00-16:00 / 15点到17:25 这种区间。
 *
 * 关键：**取句子里最靠前的时间**当开始时间。
 * 以前是先找冒号写法，导致「15点到17:25」被当成「从 17:25 开始」。
 */
export function findTime(line: string, dateMs: number): TimeHint | null {
  const atoms: Atom[] = [];
  const colon = line.match(COLON_ATOM);
  if (colon) atoms.push(atomFromColon(colon));
  const cjk = line.match(CJK_ATOM);
  if (cjk) {
    const atom = atomFromCjk(cjk);
    if (atom) atoms.push(atom);
  }
  if (atoms.length === 0) return null;

  const first = atoms.reduce((a, b) => (a.index <= b.index ? a : b));
  const dayKey = dayKeyOf(dateMs);
  const start = localDateTime(
    dayKey,
    `${String(first.hour).padStart(2, "0")}:${String(first.minute).padStart(2, "0")}`,
  );

  const tail = line.slice(first.index + first.length).match(RANGE_TAIL);
  if (!tail) return { startMs: start, endMs: null, matched: [line.slice(first.index, first.index + first.length)] };

  const endHourRaw = cnToNumber(tail[2]);
  if (endHourRaw === null) return { startMs: start, endMs: null, matched: [line.slice(first.index, first.index + first.length)] };

  const meridiem = tail[1] ?? first.meridiem;
  const endMinute = tail[3]
    ? Number(tail[3])
    : tail[5] === "半"
      ? 30
      : tail[5] === "一刻"
        ? 15
        : tail[6]
          ? (cnToNumber(tail[6]) ?? 0)
          : 0;
  const end = localDateTime(
    dayKey,
    `${String(normalizeHour(endHourRaw, meridiem)).padStart(2, "0")}:${String(endMinute).padStart(2, "0")}`,
  );

  return {
    startMs: start,
    endMs: end > start ? end : null,
    matched: [line.slice(first.index, first.index + first.length) + tail[0], tail[0], line.slice(first.index, first.index + first.length)],
  };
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
  /^(?:好|嗯|行|OK|ok)[，,、\s]+|^(?:那(?:就|么)?|然后|另外|还有|顺便|接着|建议你|建议|记得|别忘了|要记得|你可以|可以|需要|先|把|要|有个)\s*[，,]?\s*/;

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
  // 去掉时间标记后会留下前导空格，先修掉再剥开场词，否则「有个」这类词接不上
  rest = stripLead(rest.replace(/^\s+/, ""));
  if (allDay) rest = rest.replace(/^\s*全天\s*/, "");
  return rest
    .replace(/^[\s>*\-•·+□▢\[\]()（）\d.、)】「」"'“”]+/, "")
    .replace(/^[前中后]\s*/, "") // 「下午三点前把简历投出去」里的「前」
    // 「下周四周五复习一下」这种一句里两个日期，第二个会残留在开头
    .replace(/^(?:[上下本这]?(?:周|星期|礼拜)[一二三四五六日天])\s*/, "")
    .replace(/^[\s\-–—:：,，、]+/, "")
    // 「明天下午投简历」没写几点：把时段词从标题里剥掉，别出现「下午投简历」
    .replace(/^(上午|中午|下午|晚上|早上|傍晚|夜里|凌晨)\s*/, "")
    .replace(/[\s\-–—:：,，、。！!？?；;.]+$/, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 80);
}

/** 对话记录里每条消息前面的时间戳，形如 [2026-11-25 14:30] 或 2026/11/25 14:30 或 AI 2026-11-25 14:30 */
const STAMP =
  /^[\s]*(?:(?:我|你|他|她|AI|ai|用户|助手|机器人|user|assistant|system|Human|Bot)\s*[:：]?\s*)?[\[【（(]?\s*(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[日号]?(?:[\s,T]+(\d{1,2})[:：](\d{2}))?\s*[\]】）)]?/;

export interface Stamp {
  ms: number;
  rest: string;
}

/**
 * 认一行开头是不是「消息时间戳」。
 * 难点：`2026-12-09 10:00 面试` 也是这个形状，但它本身就是要抽的事件。
 * 所以只有这三种情况才算时间戳：
 *   1. 带括号（[..] / 【..】），书写上就是在标时间
 *   2. 这一行只有时间，正文在下一行
 *   3. 时间后面紧跟着「我：」「AI：」这类说话人
 */
export function leadingStamp(line: string): Stamp | null {
  const match = line.match(STAMP);
  if (!match) return null;

  const rest = line.slice(match[0].length).trim();
  // 括号可能在说话人前缀之后，所以看匹配到的片段里有没有括号
  const bracketed = /[[【（(]/.test(match[0]);
  const speakerNext = /^(?:我|你|他|她|用户|助手|AI|ai|user|assistant|system|ChatGPT|GPT|Claude|Kimi|豆包|DeepSeek|Qwen|Human|Bot)\s*[:：]/.test(
    rest,
  );
  if (!bracketed && rest !== "" && !speakerNext) return null;

  const ms = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    match[4] ? Number(match[4]) : 0,
    match[5] ? Number(match[5]) : 0,
  ).getTime();
  if (Number.isNaN(ms)) return null;

  return { ms, rest };
}

/** 整段对话最早的一个时间戳，用来给模型当「这段对话发生在什么时候」 */
export function findFirstStamp(text: string): number | null {
  for (const rawLine of text.split(/\r?\n/)) {
    const stamp = leadingStamp(rawLine);
    if (stamp) return stamp.ms;
  }
  return null;
}

/**
 * 规则解析：只认「3月5日 15:00」「下周三 下午三点」这类显式写法。
 *
 * 关键点：相对时间（周三、明天、下周）按**这条消息发出的那一刻**算，
 * 不是按今天算——否则导入三个月前的对话，「这周三」会被算到下周去。
 */
export function ruleExtract(text: string, nowMs = Date.now()): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  let anchor = nowMs;

  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;

    const stamp = leadingStamp(rawLine);
    if (stamp) {
      anchor = stamp.ms;
      line = stamp.rest;
      if (!line) continue;
    }

    if (line.startsWith("#") || line.length > 200) continue;

    // 一行里塞了好几件事（「12.12号…，18号…，22号…」）：
    // 按逗号/分号/顿号切开，每段各有日期就各算一条。
    // 只有一段带日期时不切，避免把「开会，讨论预算」拆成两条。
    const segments = line.split(/[，,；;、]/).map((s) => s.trim()).filter(Boolean);
    if (segments.length > 1 && segments.filter((s) => findDate(s, anchor)).length > 1) {
      for (const segment of segments) {
        const date = findDate(segment, anchor);
        if (!date) continue;
        const time = findTime(segment, date.ms);
        const clause = pickClause(segment, [date.matched, ...(time?.matched ?? [])]);
        const title = cleanTitle(clause, [date.matched, ...(time?.matched ?? [])], time === null);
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
          evidence: segment,
        });
      }
      continue;
    }

    const date = findDate(line, anchor);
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
只输出 JSON，格式为 {"events":[{"title":"","date":"YYYY-MM-DD","start":"HH:mm 或 null","end":"HH:mm 或 null","all_day":false,"category":"job|study|life","evidence":"原文那一行"}]}。
规则：
1. 只抽取「要做的事」，不要抽取闲聊、建议、假设。
2. 必须能推出具体日期；推不出日期就不要输出，**绝对不要用"今天"当默认日期**。
   如果整段材料里没有任何日期或时间词（比如一份学习笔记），返回 {"events":[]}。
3. 用户说「明天」「周五」这类相对时间，请以**下面给出的那个基准日**换算成绝对日期。
4. title 要短，动词开头，例如「投递字节跳动实习」「复习第三章」。
5. 没有具体时刻就设 all_day 为 true，start 为 null。
6. 原文里带着消息时间戳（形如 [2026-11-25 14:30]）时，相对时间以**那条消息的时间**为准，不要一律用今天的日期。
7. 中文的「下周X」指**下一个自然周的星期 X**，不是「即将到来的星期 X」。
8. category 按内容判：求职（投简历/面试/招聘）、学习（考试/复习/课程/论文/组会/竞赛）、生活（吃饭/健身/办事）。拿不准就填 life。
9. title 要把时间词、日期词、语气词全部去掉，只留下"做什么"。不要出现「号」「点到」这类残留。
   例如基准日是周三，「下周四」是下周三之后的第二天（+8 天），不是明天；
   「这周X」若那天已经过去，指过去的那一天。`;

function buildUserPrompt(text: string, anchorMs: number, fromStamp: boolean): string {
  const d = new Date(anchorMs);
  const weekday = ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
  const head = fromStamp
    ? `这段对话发生在 ${dayKeyOf(anchorMs)}（周${weekday}）。相对时间请以这一天为基准。`
    : `今天是 ${dayKeyOf(anchorMs)}（周${weekday}）。`;
  return `${head}时区 UTC${d.getTimezoneOffset() <= 0 ? "+" : "-"}${Math.abs(d.getTimezoneOffset() / 60)}。

对话记录：
---
${text.slice(0, 12_000)}
---`;
}

/** 原文里有没有日期/时间痕迹：有才可能是真事件 */
const DATE_HINT =
  /(\d{1,2}\s*[月./-]\s*\d{1,2})|(\d{4}-\d{2}-\d{2})|(周|星期|礼拜)[一二三四五六日天]|(今|明|后|昨|前)天|(下|本|这)(个)?(周|月)|(上|下)午|(今|明)晚|(\d{1,2}\s*[:：]\s*\d{2})/;

function candidatesFromLlm(raw: unknown): Candidate[] {
  const events = (raw as { events?: unknown })?.events;
  if (!Array.isArray(events)) return [];
  const out: Candidate[] = [];
  for (const item of events) {
    const e = item as Record<string, unknown>;
    const title = typeof e.title === "string" ? e.title.trim() : "";
    const date = typeof e.date === "string" ? e.date : "";
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;

    // 模型有时会把"今天"当默认日期硬塞进来。原文里要是连个日期/时间痕迹都没有，
    // 就认定它是编的，直接丢掉——学习笔记这类材料最容易踩这个坑。
    const evidence = typeof e.evidence === "string" ? e.evidence : "";
    if (evidence && !DATE_HINT.test(evidence)) continue;
    const start = typeof e.start === "string" && /^\d{1,2}:\d{2}$/.test(e.start) ? e.start : null;
    const end = typeof e.end === "string" && /^\d{1,2}:\d{2}$/.test(e.end) ? e.end : null;
    const allDay = !start;
    const startMs = localDateTime(date, start);
    const category =
      e.category === "job" ? "求职" : e.category === "study" ? "学习" : e.category === "life" ? "生活" : null;
    out.push({
      title: title.slice(0, 80),
      startMs,
      endMs: end && !allDay ? localDateTime(date, end) : null,
      allDay,
      notes: "",
      ...(category ? { tags: [category] } : {}),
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
 *
 * forced 用来让调用方指定这一次用谁：
 *   传 null  = 只用规则
 *   传配置    = 用这个模型
 *   不传     = 按设置自动决定
 */
export async function extractCandidates(
  text: string,
  nowMs = Date.now(),
  forced?: LlmConfig | null,
  options: { ruleFirst?: boolean } = {},
): Promise<ExtractResult> {
  const trimmed = text.trim();
  if (!trimmed) return { candidates: [], engine: "rule" };

  // 有消息时间戳就用它当基准，否则才用「今天」
  const stamp = findFirstStamp(trimmed);
  const anchor = stamp ?? nowMs;

  // 「说一句」这种一句话输入：先跑规则（毫秒级），抽不出才叫模型。
  // 反过来（模型优先）会让每条输入都等一次推理，本地模型要十几秒。
  if (options.ruleFirst) {
    const quick = ruleExtract(trimmed, nowMs);
    if (quick.length > 0) return { candidates: quick, engine: "rule" };
  }

  const config = forced === undefined ? llmConfig() : forced;
  if (config) {
    try {
      // 本地模型（尤其带思考链的）会慢，给足时间
      const raw = await chatJson(
        SYSTEM_PROMPT,
        buildUserPrompt(trimmed, anchor, stamp !== null),
        config,
        120_000,
      );
      const fromLlm = candidatesFromLlm(extractJsonBlock(raw));

      // 模型说"没有事件"时不能就这么信了：它经常漏掉「12月17日早上9点开会」
      // 这种明明很明确的写法。规则解析这时候往往更靠谱，所以再跑一遍补上。
      if (fromLlm.length === 0) {
        const fromRule = ruleExtract(trimmed, nowMs);
        if (fromRule.length > 0) {
          return { candidates: fromRule, engine: "rule", warning: "模型没抽出来，已用规则解析补上" };
        }
      }
      return { candidates: fromLlm, engine: "llm" };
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
