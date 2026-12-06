export const DAY_MS = 86_400_000;

const pad = (n: number) => String(n).padStart(2, "0");

export function startOfDayMs(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function addDays(ms: number, n: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

export function addMonths(ms: number, n: number): number {
  const d = new Date(ms);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d.getTime();
}

/** 本地时区的日期键，例如 2026-12-06 */
export function dayKeyOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parseDayKey(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).getTime();
}

/** 用「日期 + 可选时刻」拼一个本地时间戳；时刻缺省为当天 0 点。 */
export function localDateTime(dateKey: string, time?: string | null): number {
  const base = parseDayKey(dateKey);
  if (!time) return base;
  const [hh, mm] = time.split(":").map(Number);
  const d = new Date(base);
  d.setHours(hh || 0, mm || 0, 0, 0);
  return d.getTime();
}

/** 周一为一周开头的 6×7 日期矩阵，返回每天 0 点的本地时间戳。 */
export function monthMatrix(cursorMs: number): number[] {
  const d = new Date(cursorMs);
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const gridStart = addDays(first.getTime(), -offset);
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
}

export const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"] as const;

export function monthLabel(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
}

export function dateLabel(ms: number): string {
  const d = new Date(ms);
  const wd = WEEKDAYS[(d.getDay() + 6) % 7];
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · 周${wd}`;
}

export function relativeDayLabel(ms: number, nowMs = Date.now()): string {
  const diff = Math.round((startOfDayMs(ms) - startOfDayMs(nowMs)) / DAY_MS);
  if (diff === 0) return "今天";
  if (diff === 1) return "明天";
  if (diff === 2) return "后天";
  if (diff === -1) return "昨天";
  return dateLabel(ms);
}

/** 把毫秒时间格式化成 <input type="datetime-local"> 需要的值 */
export function toInputValue(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromInputValue(value: string): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : t;
}
