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

export function isAcceptablePushInput(raw: string): boolean {
  const value = raw.trim();
  if (!value) return true;
  return /^https?:\/\//i.test(value) || SERVERCHAN_KEY.test(value);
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
