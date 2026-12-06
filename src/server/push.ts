import { dateLabel, dayKeyOf, fmtTime } from "../shared/datetime.ts";
import * as service from "./service.ts";
import * as store from "./store.ts";

export type PushKind = "serverchan" | "bark" | "ntfy" | "feishu" | "wecom" | "webhook";

/** 只靠地址猜渠道，用户不用理解这些名词，粘对地址就行 */
export function detectKind(rawUrl: string): PushKind {
  let host = "";
  try {
    host = new URL(rawUrl).host.toLowerCase();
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
  const kind = detectKind(rawUrl);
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
      const endpoint = /\.send$/.test(rawUrl) ? rawUrl : `${rawUrl.replace(/\/+$/, "")}.send`;
      res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
        body: new URLSearchParams({ title, desp: body }).toString(),
        signal,
      });

      if (res.ok) {
        // 它失败时也返回 200，靠 code 判断
        const payload = (await res.clone().json().catch(() => null)) as { code?: number; message?: string } | null;
        if (payload && typeof payload.code === "number" && payload.code !== 0) {
          return {
            ok: false,
            kind,
            status: res.status,
            error: payload.message || `Server酱返回 code=${payload.code}`,
          };
        }
      }
    } else if (kind === "bark") {
      const url = new URL(rawUrl);
      const deviceKey = url.pathname.replace(/^\/+/, "");
      res = await fetch(
        `${url.origin}/push`,
        json({ device_key: deviceKey, title, body, group: "dayline" }),
      );
    } else if (kind === "ntfy") {
      const url = new URL(rawUrl);
      url.searchParams.set("title", title);
      res = await fetch(url.toString(), { method: "POST", body, signal });
    } else if (kind === "feishu") {
      res = await fetch(rawUrl, json({ msg_type: "text", content: { text: `${title}\n${body}` } }));
    } else if (kind === "wecom") {
      res = await fetch(rawUrl, json({ msgtype: "text", text: { content: `${title}\n${body}` } }));
    } else {
      res = await fetch(rawUrl, json({ title, body, text: `${title}\n${body}` }));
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
