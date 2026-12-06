import { dayKeyOf } from "../shared/datetime.ts";
import { buildDigest, sendPush } from "./push.ts";
import { getSettings, saveSettings } from "./settings.ts";

const TICK_MS = 30_000;
/** 电脑晚开机几小时也补发，但太晚了就别打扰了 */
const CATCH_UP_MS = 6 * 60 * 60 * 1000;

export interface DigestRun {
  sent: boolean;
  reason: string;
  kind?: string;
  error?: string;
}

function targetTimeToday(now: number, hhmm: string): number {
  const [hour, minute] = hhmm.split(":").map(Number);
  const target = new Date(now);
  target.setHours(hour || 0, minute || 0, 0, 0);
  return target.getTime();
}

/**
 * 一天只成功发一次；`force` 给「测试发送」用，
 * `markSent: false` 保证测试不会把当天的正式早报顶掉。
 */
export async function runDigest(
  options: { force?: boolean; markSent?: boolean } = {},
): Promise<DigestRun> {
  const settings = getSettings();
  if (!settings.pushUrl) return { sent: false, reason: "还没填推送地址" };

  const now = Date.now();
  const today = dayKeyOf(now);

  if (!options.force) {
    if (!settings.pushEnabled) return { sent: false, reason: "早报没开启" };
    const target = targetTimeToday(now, settings.pushTime);
    if (now < target) return { sent: false, reason: `还没到 ${settings.pushTime}` };
    if (now - target > CATCH_UP_MS) return { sent: false, reason: "已经过了补发时间" };
    if (settings.pushLastSent === today) return { sent: false, reason: "今天已经发过了" };
  }

  const digest = buildDigest(now);
  const result = await sendPush(settings.pushUrl, digest.title, digest.body);

  if (result.ok && options.markSent !== false) {
    saveSettings({ pushLastSent: today });
  }

  return {
    sent: result.ok,
    reason: result.ok ? `已发送（${digest.count} 件事）` : result.error ?? "发送失败",
    kind: result.kind,
    error: result.error,
  };
}

export function startDigestScheduler(): void {
  const tick = () => {
    void runDigest().catch((error) => console.error("[dayline] 早报调度出错:", error));
  };
  setTimeout(tick, 5_000);
  const timer = setInterval(tick, TICK_MS);
  timer.unref();
  console.info("[dayline] 早报调度已启动");
}
