import { getDb } from "./db.ts";

export interface Settings {
  /** 每日早报开关 */
  pushEnabled: boolean;
  /** 推送地址或 SendKey：微信（Server酱）/ Bark / ntfy / 飞书 / 企业微信 / 任意 webhook */
  pushUrl: string;
  /** 每天几点发，HH:mm */
  pushTime: string;
  /** 最近一次成功发送的日期键，用来保证一天只发一次 */
  pushLastSent: string;
  /** 最近一次尝试发送的时间，用来做失败后的退避，别把免费额度刷光 */
  pushLastAttempt: string;
  /** 尝试次数按天记：Webhook 类服务失败也计费，一天最多试几次 */
  pushAttemptDay: string;
  pushAttemptCount: number;
  /** 模型：用于对话抽取和写学习笔记，任何 OpenAI 兼容端点 */
  llmBaseUrl: string;
  llmModel: string;
  /** 密钥存在库里（明文，仅本机），接口层不会把它回传给前端 */
  llmApiKey: string;
  /** 局域网访问码：只有非本机请求需要它 */
  lanPin: string;
  /** 学习日记写到哪里；空 = 仓库里的 journal/ */
  journalDir: string;
  /** 到点提醒发到哪：电脑（浏览器通知，不占额度）/ 微信 / 两边都要 */
  reminderChannel: "desktop" | "push" | "both";
}

interface SettingRow {
  key: string;
  value: string;
}

export function getSettings(): Settings {
  const rows = getDb().prepare("SELECT key, value FROM settings").all() as unknown as SettingRow[];
  const stored = new Map(rows.map((row) => [row.key, row.value]));

  const pick = (key: keyof Settings, fallback: string): string =>
    stored.has(key) ? (stored.get(key) as string) : fallback;

  const envUrl = (process.env.DAYLINE_PUSH_URL ?? "").trim();
  const url = pick("pushUrl", envUrl);

  return {
    pushEnabled: pick("pushEnabled", url ? "true" : "false") === "true",
    pushUrl: url,
    pushTime: pick("pushTime", (process.env.DAYLINE_PUSH_TIME ?? "08:00").trim()),
    pushLastSent: pick("pushLastSent", ""),
    pushLastAttempt: pick("pushLastAttempt", ""),
    pushAttemptDay: pick("pushAttemptDay", ""),
    pushAttemptCount: Number(pick("pushAttemptCount", "0")) || 0,
    llmBaseUrl: pick("llmBaseUrl", (process.env.DAYLINE_LLM_BASE_URL ?? "https://api.deepseek.com/v1").trim()),
    llmModel: pick("llmModel", (process.env.DAYLINE_LLM_MODEL ?? "deepseek-chat").trim()),
    llmApiKey: pick("llmApiKey", (process.env.DAYLINE_LLM_API_KEY ?? "").trim()),
    lanPin: pick("lanPin", ""),
    journalDir: pick("journalDir", (process.env.DAYLINE_JOURNAL ?? "").trim()),
    reminderChannel: (pick("reminderChannel", "desktop") as Settings["reminderChannel"]) ?? "desktop",
  };
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const db = getDb();
  const statement = db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    statement.run(key, String(value));
  }
  return getSettings();
}
