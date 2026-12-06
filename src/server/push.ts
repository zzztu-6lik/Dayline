import { dateLabel, dayKeyOf, fmtTime } from "../shared/datetime.ts";
import * as service from "./service.ts";
import * as store from "./store.ts";

export type PushKind = "serverchan" | "bark" | "ntfy" | "feishu" | "wecom" | "webhook";

/** Server酱 页面上给的就是这么一串，用户没必要自己拼 URL */
const SERVERCHAN_KEY = /^SCT[A-Za-z0-9]{8,}$/;

/**
 * 把用户粘进来的东西归一成地址：
 * - `SCT492129...` 这种裸 SendKey 自动补成 https://sctapi.ftqq.com/<key>.send
 * - 已经是一条 http(s) 地址就原样返回
 */
export function normalizePushUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (SERVERCHAN_KEY.test(value)) return `https://sctapi.ftqq.com/${value}.send`;
  return value;
}

/** 只靠地址猜渠道，用户不用理解这些名词，粘对地址就行 */
export function detectKind(rawUrl: string): PushKind {
  let host = "";
  try {
    host = new URL(normalizePushUrl(rawUrl)).host.toLowerCase();
  } catch {
    return "webhook";
  }
  // Server酱：微信推送，iPhone / 安卓都不用额外装 App
  if (host.includes("ftqq.com") || host.includes("ft07.com") || host.includes("sctapi")) {
    return "serverchan";
  }
  if (host.includes("day.app")) return "bark";
  if (host.includes("ntfy")) return "ntfy";
  if (host.includes("feishu") || host.includes("larksuite")) return "feishu";
  if (host.includes("weixin") || host.includes("qq.com")) return "wecom";
  return "webhook";
}

export interface PushResult {
  ok: boolean;
  kind: PushKind;
  status?: number;
  error?: string;
}

export async function sendPush(rawUrl: string, title: string, body: string): Promise<PushResult> {
  const url = normalizePushUrl(rawUrl);
  const kind = detectKind(url);
  const signal = AbortSignal.timeout(10_000);
  const json = (payload: unknown) => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  try {
    let res: Response;

    if (kind === "serverchan") {
      // Server酱：微信服务号推送，iPhone 和安卓都用同一个入口
      // 地址形如 https://sctapi.ftqq.com/<SendKey>.send 或 https://<uid>.push.ft07.com/send/<key>.send
      const endpoint = /\.send$/.test(url) ? url : `${url.replace(/\/+$/, "")}.send`;
      res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
        body: new URLSearchParams({ title, desp: body }).toString(),
        signal,
      });

      // 它报错时返回的可能是 200 也可能是 4xx/5xx，body 里的 code 才作数。
      // 直接把 JSON 塞给用户看会是一堆转义字符，这里抠出人话。
      const raw = await res.text().catch(() => "");
      let payload: { code?: number; message?: string; info?: string } | null = null;
      try {
        payload = raw ? (JSON.parse(raw) as { code?: number; message?: string; info?: string }) : null;
      } catch {
        payload = null;
      }
      const failed = !res.ok || (typeof payload?.code === "number" && payload.code !== 0);
      if (failed) {
        const reason = payload?.info || payload?.message || raw.slice(0, 200) || `HTTP ${res.status}`;
        return { ok: false, kind, status: res.status, error: reason };
      }
      return { ok: true, kind, status: res.status };
    } else if (kind === "bark") {
      const parsed = new URL(url);
      const deviceKey = parsed.pathname.replace(/^\/+/, "");
      res = await fetch(
        `${parsed.origin}/push`,
        json({ device_key: deviceKey, title, body, group: "dayline" }),
      );
    } else if (kind === "ntfy") {
      const parsed = new URL(url);
      parsed.searchParams.set("title", title);
      res = await fetch(parsed.toString(), { method: "POST", body, signal });
    } else if (kind === "feishu") {
      res = await fetch(url, json({ msg_type: "text", content: { text: `${title}\n${body}` } }));
    } else if (kind === "wecom") {
      res = await fetch(url, json({ msgtype: "text", text: { content: `${title}\n${body}` } }));
    } else {
      res = await fetch(url, json({ title, body, text: `${title}\n${body}` }));
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, kind, status: res.status, error: detail.slice(0, 300) };
    }
    return { ok: true, kind, status: res.status };
  } catch (error) {
    return { ok: false, kind, error: (error as Error).message };
  }
}

/** 早报正文：一天只看这一条也知道今天该干嘛 */
export function buildDigest(now = Date.now()): { title: string; body: string; count: number } {
  const events = service.dayEvents(dayKeyOf(now));
  const overdue = service.overdueEvents();
  const pending = store.listPending("open");

  const lines: string[] = [`${dateLabel(now)} · 共 ${events.length} 件事`, ""];

  if (events.length === 0) {
    lines.push("今天没有安排。");
  } else {
    for (const event of events) {
      const time = event.allDay ? "全天" : fmtTime(event.startMs);
      const mark = event.status === "done" ? "✓ " : "";
      lines.push(`${time}  ${mark}${event.title}`);
    }
  }

  if (pending.length > 0) {
    lines.push("", `⚠ ${pending.length} 条时间冲突待确认`);
  }
  if (overdue.length > 0) {
    const preview = overdue
      .slice(0, 3)
      .map((event) => event.title)
      .join("、");
    lines.push("", `📌 逾期 ${overdue.length} 条：${preview}${overdue.length > 3 ? "…" : ""}`);
  }

  return { title: `Dayline · ${dateLabel(now).split(" · ")[0]}`, body: lines.join("\n"), count: events.length };
}
