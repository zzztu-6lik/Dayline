import { useEffect, useRef, useState } from "react";
import { detectKind, isAcceptablePushInput, type PushKind } from "../../shared/push.ts";
import { api, authHeaders, type Settings } from "../lib/api";
import { askNotifyPermission, notifyPermission, notifySupported } from "../lib/notify.ts";
import { getBold, getScale, SCALES, setBold, setScale } from "../lib/display.ts";
import { getSoundOn, playChime, setSoundOn } from "../lib/chime.ts";
import { Modal } from "./Modal";

const KIND_LABEL: Record<PushKind, string> = {
  serverchan: "微信（Server酱）",
  bark: "Bark（iPhone）",
  ntfy: "ntfy",
  feishu: "飞书群机器人",
  wecom: "企业微信群机器人",
  webhook: "通用 webhook",
};

const EXAMPLES = [
  {
    kind: "推荐 · 全平台",
    text: "微信：打开 sct.ftqq.com 扫码登录，把 SCT 开头那串 SendKey 粘进来就行，不用自己拼地址。iPhone、安卓都不用装 App。注意：免费版每天最多推 5 条，这是 Server酱 的限制，不是 Dayline 的；所以早报固定占 1 条，剩下 4 条留给事件提醒",
  },
  {
    kind: "不想用第三方",
    text: "ntfy：装 App 后填 https://ntfy.sh/你的topic。小米上要额外给它开「自启动」，否则会被省电策略杀掉",
  },
  {
    kind: "已经在用",
    text: "飞书 / 企业微信：群设置里加「自定义机器人」，复制 webhook 地址",
  },
  {
    kind: "只有 iPhone",
    text: "Bark：装 App，复制它给的那条 https://api.day.app/xxxx",
  },
];

interface Props {
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function SettingsModal({ onClose, onSaved }: Props) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [lan, setLan] = useState<{ enabled: boolean; address: string | null; port: number; pin: string } | null>(
    null,
  );
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notifyState, setNotifyState] = useState<NotificationPermission | "unsupported">(() =>
    notifyPermission(),
  );
  const [scaleOn, setScaleOn] = useState<number>(() => getScale());
  const [boldOn, setBoldOn] = useState<boolean>(() => getBold());
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => getSoundOn());
  const backupInput = useRef<HTMLInputElement>(null);

  const exportBackup = async () => {
    try {
      const res = await fetch("/api/export", { headers: authHeaders() });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `dayline-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setMessage({ tone: "ok", text: "备份已下载" });
    } catch (error) {
      setMessage({ tone: "err", text: (error as Error).message });
    }
  };

  const handleRestoreFile = async (change: React.ChangeEvent<HTMLInputElement>) => {
    const file = change.target.files?.[0];
    change.target.value = "";
    if (!file) return;
    if (!window.confirm("恢复会清空当前所有事件和笔记，用备份里的内容替换。确定？")) return;
    setBusy(true);
    try {
      const bundle = JSON.parse(await file.text());
      const result = await api.restoreBackup(bundle);
      onSaved(`已恢复：事件 ${result.events} 条 · 笔记 ${result.notes} 篇`);
    } catch (error) {
      setMessage({ tone: "err", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  // 渠道跟着输入框实时变，不用先保存才知道自己填的是什么
  const kind: PushKind | null = settings?.pushUrl.trim() ? detectKind(settings.pushUrl) : null;

  useEffect(() => {
    void api
      .settings()
      .then((res) => setSettings(res.settings))
      .catch((error: Error) => setMessage({ tone: "err", text: error.message }));
    void fetch("/api/lan", { headers: authHeaders() })
      .then((res) => res.json())
      .then((data) => setLan(data))
      .catch(() => setLan(null));
  }, []);

  const patch = (next: Partial<Settings>) => {
    setSettings((current) => (current ? { ...current, ...next } : current));
  };

  /** 把当前表单落库；返回 false 表示校验没过，别继续 */
  // 本机跑 Ollama / LM Studio 时不需要 key，别显示「未配置」误导人
  const localModel = /(127\.0\.0\.1|localhost|0\.0\.0\.0)/.test(settings?.llmBaseUrl ?? "");

  const persist = async (): Promise<boolean> => {
    if (!settings) return false;
    if (!isAcceptablePushInput(settings.pushUrl)) {
      setMessage({ tone: "err", text: "粘 SendKey（SCT 开头那串）或者完整的 http(s) 地址" });
      return false;
    }
    const res = await api.saveSettings({
      pushEnabled: settings.pushEnabled,
      pushUrl: settings.pushUrl,
      pushTime: settings.pushTime,
      llmBaseUrl: settings.llmBaseUrl,
      llmModel: settings.llmModel,
      // 这两项之前漏了，改完点保存会被服务端的旧值覆盖
      journalDir: settings.journalDir,
      reminderChannel: settings.reminderChannel,
      // 密钥框留空 = 不修改，避免每次保存都把已存的密钥清掉
      ...(apiKeyDraft.trim() ? { llmApiKey: apiKeyDraft.trim() } : {}),
    });
    setSettings(res.settings);
    setApiKeyDraft("");
    return true;
  };

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      if (await persist()) onSaved("设置已保存");
    } catch (error) {
      setMessage({ tone: "err", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  // 测试发送会先把当前输入保存，否则测的是上一次保存的值——这里踩过坑
  const test = async () => {
    if (!settings?.pushUrl.trim()) {
      setMessage({ tone: "err", text: "先把 SendKey 或推送地址填上" });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      if (!(await persist())) return;
      const result = await api.testPush();
      setMessage(
        result.sent
          ? { tone: "ok", text: "已发出，去微信里看看收到没（收不到先检查是不是免打扰）" }
          : { tone: "err", text: result.reason },
      );
    } catch (error) {
      setMessage({ tone: "err", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  // 模型连通性：先保存再测，和推送那边保持一致
  const testModel = async () => {
    setTesting(true);
    setMessage(null);
    try {
      if (!(await persist())) return;
      const result = await api.testLlm();
      if (result.models?.length) setModels(result.models);
      setMessage(
        result.ok
          ? { tone: "ok", text: `连上了（${result.model}）· 它回了：${result.reply || "（空）"}` }
          : { tone: "err", text: result.error ?? "连不上，检查地址和模型名" },
      );
    } catch (error) {
      setMessage({ tone: "err", text: (error as Error).message });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Modal
      title="设置"
      subtitle="模型让导入更聪明，早报让日历主动找你"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost px-2 text-xs" onClick={test} disabled={busy}>
            测试发送
          </button>
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              关闭
            </button>
            <button type="button" className="btn btn-dark" onClick={save} disabled={busy || !settings}>
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </>
      }
    >
      {!settings ? (
        <p className="py-8 text-center text-sm text-stone-400">载入中…</p>
      ) : (
        <div className="settings-content space-y-5">
          <section className="rounded-xl border border-stone-200 p-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[13px] font-medium text-stone-800">每日早报</p>
                <p className="mt-0.5 text-[11px] text-stone-400">
                  到点把「今天几件事 + 冲突 + 逾期」推到你手机上
                </p>              </div>
              <button
                type="button"
                onClick={() => patch({ pushEnabled: !settings.pushEnabled })}
                aria-pressed={settings.pushEnabled}
                className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${
                  settings.pushEnabled ? "bg-stone-900" : "bg-stone-200"
                }`}
              >
                <span
                  className={`h-4 w-4 rounded-full bg-white shadow transition ${
                    settings.pushEnabled ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-[88px_1fr] items-center gap-2">
              <label className="label mb-0" htmlFor="push-time">
                发送时间
              </label>
              <input
                id="push-time"
                type="time"
                className="input tabular-nums"
                value={settings.pushTime}
                onChange={(event) => patch({ pushTime: event.target.value })}
              />
            </div>

            <p className="mt-3 rounded-lg bg-stone-50 px-2.5 py-2 text-[11px] leading-5 text-stone-500">
              免费版每天只能推 <b>5 条</b>，这是 Server酱 自己的限制。Dayline 这么分：早报固定占{' '}
              <b>1 条</b>，剩下 <b>4 条</b> 留给你在创建事件时手动勾选的到点提醒。额度用完后当天不再推送，第二天自动恢复。
            </p>

            <div className="mt-3 rounded-lg border border-stone-200 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="label mb-0" htmlFor="reminder-channel">
                  到点提醒发到哪
                </label>
                <select
                  id="reminder-channel"
                  className="input h-7 w-40 shrink-0 text-[11px]"
                  value={settings.reminderChannel}
                  onChange={async (event) => {
                    const value = event.target.value as "desktop" | "push" | "both";
                    patch({ reminderChannel: value });
                    setBusy(true);
                    try {
                      await api.saveSettings({ reminderChannel: value });
                      setMessage({ tone: "ok", text: "提醒渠道已保存" });
                    } catch (error) {
                      setMessage({ tone: "err", text: (error as Error).message });
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <option value="desktop">只弹电脑</option>
                  <option value="push">只发微信</option>
                  <option value="both">两边都要</option>
                </select>
              </div>
              <div className="mt-2 flex items-center gap-2">
                {notifyState === "granted" ? (
                  <span className="text-[11px] text-emerald-600">✓ 台式通知已开启</span>
                ) : notifyState === "unsupported" ? (
                  <span className="text-[11px] text-stone-400">这个浏览器不支持通知</span>
                ) : (
                  <button
                    type="button"
                    className="btn btn-outline h-7 px-2 text-[11px]"
                    onClick={async () => {
                      const ok = await askNotifyPermission();
                      setNotifyState(ok ? "granted" : notifyPermission());
                    }}
                  >
                    {notifyState === "denied" ? "被浏览器拒绝了，去地址栏左侧改" : "允许桌面通知"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost h-7 px-2 text-[11px]"
                  disabled={busy}
                  onClick={async () => {
                    window.dispatchEvent(new CustomEvent("dayline:test-reminder"));
                    setBusy(true);
                    try {
                      const result = await api.testReminder();
                      setMessage({
                        tone: result.sent ? "ok" : "err",
                        text: result.sent
                          ? "提醒已按当前渠道发出：电脑黑卡片 + 微信"
                          : `只弹了电脑：${result.reason ?? "推送通道没发出去"}`,
                      });
                    } catch (error) {
                      setMessage({ tone: "err", text: (error as Error).message });
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  测试提醒
                </button>
              </div>
              <p className="mt-1 text-[11px] leading-5 text-stone-400">
                电脑通知从浏览器弹，是 Windows 原生横幅，**不占** Server酱 的额度；但需要这个页面开着。
              </p>
            </div>

            <div className="mt-2.5">
              <label className="label" htmlFor="push-url">
                推送地址 / SendKey
              </label>
              <input
                id="push-url"
                className="input font-mono text-[11px]"
                placeholder="SCT 开头的 SendKey，或完整的 https:// 地址"
                value={settings.pushUrl}
                onChange={(event) => patch({ pushUrl: event.target.value })}
              />
              <div className="mt-1.5 flex items-center gap-2">
                <span className="chip bg-stone-100 text-stone-500">
                  {kind ? KIND_LABEL[kind] : "还没填地址"}
                </span>
                {settings.pushLastSent ? (
                  <span className="text-[11px] text-stone-400">上次发送：{settings.pushLastSent}</span>
                ) : null}
              </div>
            </div>

            <details className="mt-3 rounded-lg bg-stone-50 p-2.5">
              <summary className="cursor-pointer select-none text-[11px] font-medium text-stone-600">
                其他推送渠道怎么填（ntfy / 飞书 / 企微 / Bark / webhook）
              </summary>
              <ul className="mt-2 space-y-1.5">
                {EXAMPLES.map((item) => (
                  <li key={item.kind} className="text-[11px] leading-5 text-stone-500">
                    <span className="mr-1 text-stone-400">{item.kind}</span>
                    {item.text}
                  </li>
                ))}
                <li className="text-[11px] leading-5 text-stone-400">
                  地址会被自动识别成对应渠道，填一个就行。注意：那个时间点运行 Dayline 的电脑得开着。
                </li>
              </ul>
            </details>

            <div className="mt-2 flex items-center justify-between rounded-lg border border-stone-200 px-2.5 py-2">
              <div>
                <p className="text-[12px] text-stone-700">提醒时播放提示音</p>
                <p className="text-[11px] text-stone-400">两声柔和的短音，不用音频文件</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = !soundEnabled;
                  setSoundOn(next);
                  setSoundEnabled(next);
                  if (next) playChime();
                }}
                aria-pressed={soundEnabled}
                className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${
                  soundEnabled ? "bg-stone-900" : "bg-stone-200"
                }`}
              >
                <span
                  className={`h-4 w-4 rounded-full bg-white transition ${soundEnabled ? "translate-x-4" : ""}`}
                />
              </button>
            </div>
          </section>

          <section className="rounded-xl border border-stone-200 p-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[13px] font-medium text-stone-800">解析模型（可选）</p>
                <p className="mt-0.5 text-[11px] leading-5 text-stone-400">
                  只干一件事：把「下周三左右投简历」这种模糊说法解析成日程。
                  <br />
                  笔记是你的 AI 客户端自己写的，不经过这里。
                </p>
              </div>
              <span
                className={`chip shrink-0 ${
                  settings.llmApiKeySet || localModel ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-stone-500"
                }`}
              >
                {localModel ? "本地模型" : settings.llmApiKeySet ? "已接入" : "未配置"}
              </span>
            </div>

            <div className="mt-3 space-y-2.5">
              <div>
                <label className="label" htmlFor="llm-key">
                  API Key
                </label>
                <div className="flex gap-2">
                  <input
                    id="llm-key"
                    type="password"
                    autoComplete="off"
                    className="input font-mono text-[11px]"
                    placeholder={settings.llmApiKeySet ? "已配置，留空表示不修改" : "sk-..."}
                    value={apiKeyDraft}
                    onChange={(event) => setApiKeyDraft(event.target.value)}
                  />
                  {settings.llmApiKeySet ? (
                    <button
                      type="button"
                      className="btn btn-ghost shrink-0 px-2 text-[11px] text-stone-400"
                      onClick={async () => {
                        const res = await api.saveSettings({ clearLlmKey: true });
                        setSettings(res.settings);
                        setMessage({ tone: "ok", text: "已清除密钥，导入会退回规则解析" });
                      }}
                    >
                      清除
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { name: "DeepSeek（推荐）", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
                      { name: "Kimi", baseUrl: "https://api.moonshot.cn/v1", model: "moonshot-v1-8k" },
                      { name: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
                      { name: "本机 Ollama（不联网）", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen3:8b" },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      onClick={() =>
                        patch({ llmBaseUrl: preset.baseUrl, llmModel: preset.model })
                      }
                      className="rounded-md border border-stone-200 px-2 py-0.5 text-[10px] text-stone-500 transition hover:border-stone-400 hover:text-stone-800"
                    >
                      {preset.name}
                    </button>
                  ))}
                  <span className="text-[10px] leading-5 text-stone-400">
                    中转站就自己填地址，模型名点「测试连接」会列出来
                  </span>
                </div>

                <div>
                  <label className="label" htmlFor="llm-base">
                    接口地址
                  </label>
                  <input
                    id="llm-base"
                    className="input font-mono text-[11px]"
                    placeholder="https://api.deepseek.com/v1"
                    value={settings.llmBaseUrl}
                    onChange={(event) => patch({ llmBaseUrl: event.target.value })}
                  />
                </div>
                <div>
                  <label className="label" htmlFor="llm-model">
                    模型
                  </label>
                  <input
                    id="llm-model"
                    className="input font-mono text-[11px]"
                    placeholder="deepseek-chat"
                    value={settings.llmModel}
                    onChange={(event) => patch({ llmModel: event.target.value })}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn btn-outline h-7 px-2.5 text-[11px]"
                  onClick={testModel}
                  disabled={testing || busy}
                >
                  {testing ? "连接中…" : "测试连接"}
                </button>
                {models.length ? (
                  <span className="text-[11px] text-stone-400">本机已装：</span>
                ) : null}
                {models.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => patch({ llmModel: name })}
                    className={`rounded-md px-1.5 py-0.5 text-[10px] transition ${
                      settings.llmModel === name
                        ? "bg-stone-900 text-white"
                        : "bg-stone-100 text-stone-600 hover:bg-stone-200"
                    }`}
                  >
                    {name}
                  </button>
                ))}
              </div>
            </div>

            <ul className="mt-3 space-y-1 rounded-lg bg-stone-50 p-2.5">
              <li className="text-[11px] leading-5 text-stone-500">
                <span className="mr-1 text-stone-400">DeepSeek</span>
                https://api.deepseek.com/v1 · deepseek-chat
              </li>
              <li className="text-[11px] leading-5 text-stone-500">
                <span className="mr-1 text-stone-400">Kimi</span>
                https://api.moonshot.cn/v1 · moonshot-v1-8k
              </li>
              <li className="text-[11px] leading-5 text-stone-500">
                <span className="mr-1 text-stone-400">本地 Ollama</span>
                http://localhost:11434/v1 · 你拉下来的模型名（key 随便填一个）
              </li>
            </ul>
            <p className="mt-2 text-[11px] text-stone-400">
              密钥只存在本机的 data/dayline.db，界面里读不回来。
              <br />
              规则能解析的句子不联网；只有规则抽不出时，才会把那一句发给模型。
            </p>
          </section>

          <section className="rounded-xl border border-stone-200 p-3">
            <p className="text-[13px] font-medium text-stone-800">学习日记位置</p>
            <p className="mt-0.5 text-[11px] text-stone-400">
              一天一个 <code className="rounded bg-stone-100 px-1">YYYY-MM-DD.md</code>，AI 在对话里追加。
            </p>
            <div className="mt-2 flex gap-2">
              <input
                className="input font-mono text-[11px]"
                placeholder="留空就用仓库里的 journal/"
                value={settings.journalDir}
                onChange={(event) => patch({ journalDir: event.target.value })}
              />
              <button
                type="button"
                className="btn btn-outline h-9 shrink-0 px-2.5 text-[11px]"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const res = await api.pickFolder();
                    if (res.path) patch({ journalDir: res.path });
                  } catch (error) {
                    setMessage({ tone: "err", text: (error as Error).message });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                选择…
              </button>
            </div>
            <p className="mt-1 text-[11px] text-stone-400">
              想跟学习仓库放一起就填绝对路径，例如{' '}
              <code className="rounded bg-stone-100 px-1">D:\PycharmProjects\dp\journal</code>
            </p>
          </section>

          <section className="rounded-xl border border-stone-200 p-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[13px] font-medium text-stone-800">界面字号</p>
                <p className="mt-0.5 text-xs text-stone-400">觉得字小就调大，只影响这台机器</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = !getBold();
                  setBold(next);
                  setBoldOn(next);
                }}
                  className={`shrink-0 rounded-lg border px-2.5 py-1 text-xs transition ${
                  boldOn
                    ? "border-stone-900 bg-stone-900 text-white"
                    : "border-stone-200 text-stone-600 hover:border-stone-300"
                }`}
              >
                加粗
              </button>
            </div>
            <div className="mt-2.5 flex gap-1.5">
              {SCALES.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => {
                    setScale(item.value);
                    setScaleOn(item.value);
                  }}
                  className={`flex-1 rounded-lg border py-1.5 text-xs transition ${
                    scaleOn === item.value
                      ? "border-stone-900 bg-stone-900 text-white"
                      : "border-stone-200 text-stone-600 hover:border-stone-300"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-stone-200 p-3">
            <p className="text-[13px] font-medium text-stone-800">数据备份</p>
            <p className="mt-0.5 text-[11px] text-stone-400">
              事件、重复规则、笔记打包成一个 JSON。换机器或重装时用它恢复。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-outline h-7 px-2.5 text-[11px]" onClick={exportBackup}>
                导出备份
              </button>
              <button
                type="button"
                className="btn btn-outline h-7 px-2.5 text-[11px]"
                onClick={() => backupInput.current?.click()}
              >
                从备份恢复…
              </button>
              <input
                ref={backupInput}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={handleRestoreFile}
              />
            </div>
            <p className="mt-2 text-[11px] text-stone-400">
              推送地址和模型密钥**不**写进备份文件（它们是凭证），恢复后要重新填一次。
            </p>
          </section>

          <section className="rounded-xl border border-stone-200 p-3">
            <div className="flex items-center justify-between">
              <p className="text-[13px] font-medium text-stone-800">
                局域网访问
                <span className="ml-1.5 rounded bg-stone-100 px-1 py-0.5 text-[10px] font-normal text-stone-500">
                  v2 会做成手机 App
                </span>
              </p>
              <span
                className={`chip ${
                  lan?.enabled ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-stone-500"
                }`}
              >
                {lan?.enabled ? "已开启" : "关着"}
              </span>
            </div>
            {lan?.enabled ? (
              <div className="mt-2 space-y-1">
                <p className="font-mono text-[12px] text-stone-700">
                  http://{lan.address ?? "（没找到局域网 IP）"}:{lan.port}
                </p>
                <p className="text-[11px] text-stone-500">
                  访问码 <span className="font-mono text-[13px] tracking-widest text-stone-900">{lan.pin}</span>
                </p>
                <p className="text-[11px] text-stone-400">
                  手机和电脑连同一个 Wi-Fi。第一次打开会要这个码，输一次就记住了。
                </p>
              </div>
            ) : (
              <div className="mt-1 space-y-1">
                <p className="text-[11px] leading-5 text-stone-400">
                  默认只允许本机访问。想在手机上先看看，在 <code className="rounded bg-stone-100 px-1">.env</code> 里加{' '}
                  <code className="rounded bg-stone-100 px-1">DAYLINE_LAN=1</code> 后重启，会自动生成访问码。
                  手机和电脑要连同一个 Wi-Fi（或电脑连手机热点），地址在下面。
                </p>
                <p className="text-[11px] leading-5 text-stone-400">
                  数据只有一份，就在这台电脑上：手机只是浏览器，不开自己的库，你在这边改完刷新手机就能看到。
                </p>
              </div>
            )}
          </section>

          {message ? (
            <p
              className={`rounded-lg px-3 py-2 text-xs ${
                message.tone === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"
              }`}
            >
              {message.text}
            </p>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
