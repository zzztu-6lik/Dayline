import type {
  Candidate,
  ConflictChoice,
  DaylineEvent,
  EventDraft,
  PendingItem,
} from "../../shared/types.ts";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "content-type": "application/json" },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || data.ok === false) {
    throw new Error(typeof data.error === "string" ? data.error : `请求失败（${res.status}）`);
  }
  return data as T;
}

export interface AddResponse {
  kind: "created" | "merged" | "duplicate" | "conflict";
  event: DaylineEvent | null;
  conflicts: DaylineEvent[];
  pendingId: string | null;
  batchId: string;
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

export const api = {
  events: (from: number, to: number) =>
    request<{ events: DaylineEvent[] }>(`/api/events?from=${from}&to=${to}`),

  summary: () => request<SummaryResponse>("/api/summary"),

  pending: () => request<{ pending: PendingItem[] }>("/api/pending"),

  create: (draft: EventDraft) =>
    request<AddResponse>("/api/events", { method: "POST", body: JSON.stringify(draft) }),

  update: (id: string, patch: Record<string, unknown> | EventDraft | Record<string, string>) =>
    request<{ event: DaylineEvent }>(`/api/events/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  remove: (id: string) => request<{ ok: true }>(`/api/events/${id}`, { method: "DELETE" }),

  resolve: (id: string, choice: ConflictChoice) =>
    request<{ action: string; event: DaylineEvent | null }>(`/api/pending/${id}/resolve`, {
      method: "POST",
      body: JSON.stringify({ choice }),
    }),

  parseTranscript: (text: string) =>
    request<ParseResponse>("/api/import/parse", { method: "POST", body: JSON.stringify({ text }) }),

  commitImport: (candidates: Candidate[], sourceRef?: string) =>
    request<CommitResponse>("/api/import/commit", {
      method: "POST",
      body: JSON.stringify({ candidates, sourceRef }),
    }),

  undo: (batchId: string) =>
    request<{ restored: number; removed: number }>(`/api/batches/${batchId}/undo`, {
      method: "POST",
    }),
};
