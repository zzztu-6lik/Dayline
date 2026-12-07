/** 电脑端提醒：浏览器通知 + 页面内横幅，两条腿走路 */

const SEEN_KEY = "dayline.notified.v2";

export function notifySupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function notifyPermission(): NotificationPermission | "unsupported" {
  if (!notifySupported()) return "unsupported";
  return Notification.permission;
}

export async function askNotifyPermission(): Promise<boolean> {
  if (!notifySupported()) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  return (await Notification.requestPermission()) === "granted";
}

function readSeen(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

/** 认领一条提醒：第一次返回 true，之后（含刷新）都返回 false */
export function claim(id: string): boolean {
  const seen = readSeen();
  if (seen.includes(id)) return false;
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, id].slice(-200)));
  } catch {
    /* 隐身模式存不了就退化成每次都弹 */
  }
  return true;
}

/** 弹系统通知；没授权就什么都不做（页面内横幅照样会出） */
export function showNotification(id: string, title: string, body: string): boolean {
  if (!notifySupported() || Notification.permission !== "granted") return false;
  const notification = new Notification(title, { body, tag: id, requireInteraction: false });
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
  return true;
}
