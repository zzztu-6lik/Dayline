import type {
  Candidate,
  ClassifyKind,
  ConflictChoice,
  DaylineEvent,
  EventDraft,
  PendingItem,
} from "../../shared/types.ts";
import type { RepeatRule } from "../../shared/recurrence.ts";

const PIN_KEY = "dayline.pin";

export function getPin(): string {
  try {
    return localStorage.getItem(PIN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setPin(pin: string): void {
  try {
    localStorage.setItem(PIN_KEY, pin);
  } catch {
    /* 隐身模式下存不了，就每次输一遍 */
  }
}

/** 手机访问时服务端要访问码；本机请求带了也无所谓 */
export function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const pin = getPin();
  return pin ? { ...extra, "x-dayline-pin": pin } : extra;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: authHeaders({ "content-type": "application/json" }),
    ...init,
  });
  if (res.status === 401) {
    window.dispatchEvent(new CustomEvent("dayline:pin-required"));
    throw new Error("需要访问码");
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || data.ok === false) {
    throw new Error(typeof data.error === "string" ? data.error : `请求失败（${res.status}）`);
  }
  return data as T;
}

export interface AddResponse {
  kind: ClassifyKind;
  event: DaylineEvent | null;
  conflicts: DaylineEvent[];
  pendingId: string | null;
  batchId: string;
  /** 重复日程：这一批写了多少次 */
  seriesId?: string | null;
  seriesCreated?: number;
  /** 重复日程被拦下时，会撞上的那几个时间点 */
  conflictStarts?: number[];
}

export interface SummaryResponse {
  today: string;
  dayKey: string;
  events: DaylineEvent[];
  overdue: DaylineEvent[];
  pendingCount: number;
}

export interface ParseResponse {
  candidates: Candidate[];
  engine: "llm" | "rule";
  warning?: string;
}

export interface CommitResponse {
  batchId: string | null;
  outcomes: (AddResponse & { candidate: Candidate })[];
}

export interface ModelOption {
  id: string;
  label: string;
  kind: "auto" | "rule" | "local" | "config";
}

import type { PushKind } from "../../shared/push.ts";

export type { PushKind };

export interface Settings {
  pushEnabled: boolean;
  pushUrl: string;
  pushTime: string;
  pushLastSent: string;
  llmBaseUrl: string;
  llmModel: string;
  /** 密钥只进不出，前端只知道「配没配」 */
  llmApiKeySet: boolean;
  /** 学习日记写到哪；空 = 仓库里的 journal/ */
  journalDir: string;
  /** desktop = 只弹电脑，push = 只发微信，both = 两边 */
  reminderChannel: "desktop" | "push" | "both";
}

export interface SettingsPayload {
  pushEnabled?: boolean;
  pushUrl?: string;
  pushTime?: string;
  llmBaseUrl?: string;
  llmModel?: string;
  llmApiKey?: string;
  clearLlmKey?: boolean;
  journalDir?: string;
  reminderChannel?: "desktop" | "push" | "both";
}

export interface StatsResponse {
  from: number;
  to: number;
  minutesPlanned: number;
  minutesDone: number;
  byCategory: { tag: string; minutes: number; count: number }[];
  byDay: { dayKey: string; minutes: number; count: number }[];
  counts: { total: number; timed: number; allDay: number; done: number; skipped: number };
  top: { id: string; title: string; dayKey: string; minutes: number }[];
}

export const api = {
  quick: (text: string) => request<{ kinds: string[]; reminder?: string }>("/api/quick", {
    method: "POST", body: JSON.stringify({ text }),
  }),
  events: (from: number, to: number) =>
    request<{ events: DaylineEvent[] }>(`/api/events?from=${from}&to=${to}`),

  summary: () => request<SummaryResponse>("/api/summary"),

  stats: (from: number, to: number) =>
    request<StatsResponse>(`/api/stats?from=${from}&to=${to}`),

  restoreBackup: (bundle: unknown) =>
    request<{ events: number; series: number; pending: number; notes: number }>(
      "/api/import/backup",
      { method: "POST", body: JSON.stringify({ bundle }) },
    ),

  pending: () => request<{ pending: PendingItem[] }>("/api/pending"),

  create: (draft: EventDraft, repeat?: RepeatRule) =>
    request<AddResponse>("/api/events", {
      method: "POST",
      body: JSON.stringify(repeat ? { ...draft, repeat } : draft),
    }),

  update: (id: string, patch: Record<string, unknown> | EventDraft | Record<string, string>) =>
    request<{ event: DaylineEvent }>(`/api/events/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  remove: (id: string) => request<{ ok: true }>(`/api/events/${id}`, { method: "DELETE" }),

  stopSeries: (id: string) =>
    request<{ ok: boolean; removed: number }>(`/api/series/${id}`, { method: "DELETE" }),

  resolve: (id: string, choice: ConflictChoice) =>
    request<{ action: string; event: DaylineEvent | null }>(`/api/pending/${id}/resolve`, {
      method: "POST",
      body: JSON.stringify({ choice }),
    }),

  parseTranscript: (text: string, modelId?: string, ruleFirst = false) =>
    request<ParseResponse>("/api/import/parse", {
      method: "POST",
      body: JSON.stringify({ text, modelId, ruleFirst }),
    }),

  models: () => request<{ options: ModelOption[] }>("/api/models"),

  quota: () =>
    request<{
      limit: number;
      digestReserved: number;
      reminderBudget: number;
      reminderUsed: number;
      reminderLeft: number;
      sentToday: number;
    }>("/api/push/quota"),

  appendJournal: (content: string, source?: string, day?: string) =>
    request<{ dayKey: string; file: string }>("/api/journal", {
      method: "POST",
      body: JSON.stringify({ content, source, day }),
    }),

  pickFolder: () =>
    request<{ path: string | null; cancelled?: boolean }>("/api/pick-folder", { method: "POST" }),

  testReminder: () =>
    request<{ sent: boolean; reason?: string }>("/api/push/test-reminder", { method: "POST" }),

  notifyPending: () =>
    request<{
      items: { id: string; title: string; startMs: number; endMs: number; notes: string; remindBeforeMin: number | null }[];
    }>("/api/notify/pending"),

  search: (q: string) => request<{ events: DaylineEvent[] }>(`/api/search?q=${encodeURIComponent(q)}`),

  commitImport: (candidates: Candidate[], sourceRef?: string) =>
    request<CommitResponse>("/api/import/commit", {
      method: "POST",
      body: JSON.stringify({ candidates, sourceRef }),
    }),

  undo: (batchId: string) =>
    request<{ restored: number; removed: number }>(`/api/batches/${batchId}/undo`, {
      method: "POST",
    }),

  note: (id: string) =>
    request<{ exists: boolean; content: string; fileName: string | null }>(`/api/events/${id}/note`),

  saveNote: (id: string, content: string) =>
    request<{ content: string; fileName: string }>(`/api/events/${id}/note`, {
      method: "PUT",
      body: JSON.stringify({ content }),
    }),

  deleteNote: (id: string) =>
    request<{ removed: boolean }>(`/api/events/${id}/note`, { method: "DELETE" }),

  generateNote: (id: string, source: string) =>
    request<{
      view: { content: string; fileName: string };
      engine: "llm" | "template";
      warning?: string;
    }>(`/api/events/${id}/note/generate`, {
      method: "POST",
      body: JSON.stringify({ source }),
    }),

  settings: () => request<{ settings: Settings; kind: PushKind | null; llmReady: boolean }>("/api/settings"),

  saveSettings: (patch: SettingsPayload) =>
    request<{ settings: Settings; kind: PushKind | null; llmReady: boolean }>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(patch),
    }),

  // 测试发送失败时要拿到服务端给的原因，所以这里不走 request() 的抛错逻辑
  testPush: async (): Promise<{ ok: boolean; sent: boolean; reason: string; kind?: string }> => {
    const res = await fetch("/api/push/test", { method: "POST", headers: authHeaders() });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      ok: Boolean(data.ok),
      sent: Boolean(data.sent),
      reason: typeof data.reason === "string" ? data.reason : `请求失败（${res.status}）`,
      kind: typeof data.kind === "string" ? data.kind : undefined,
    };
  },

  testLlm: async (): Promise<{
    ok: boolean;
    model: string;
    reply?: string;
    error?: string;
    models?: string[];
  }> => {
    const res = await fetch("/api/llm/test", { method: "POST", headers: authHeaders() });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return {
      ok: Boolean(data.ok),
      model: typeof data.model === "string" ? data.model : "",
      reply: typeof data.reply === "string" ? data.reply : undefined,
      error: typeof data.error === "string" ? data.error : res.ok ? undefined : `请求失败（${res.status}）`,
      models: Array.isArray(data.models) ? (data.models as string[]) : undefined,
    };
  },
};
