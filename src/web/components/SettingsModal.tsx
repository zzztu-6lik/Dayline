import { useEffect, useState } from "react";
import { api, type PushKind, type Settings } from "../lib/api";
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
    text: "微信：打开 sct.ftqq.com 扫码登录，把 SCT 开头那串 SendKey 粘进来就行，不用自己拼地址。iPhone、安卓都不用装 App",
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
  const [kind, setKind] = useState<PushKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    void api
      .settings()
      .then((res) => {
        setSettings(res.settings);
        setKind(res.kind);
      })
      .catch((error: Error) => setMessage({ tone: "err", text: error.message }));
  }, []);

  const patch = (next: Partial<Settings>) => {
    setSettings((current) => (current ? { ...current, ...next } : current));
  };

  const save = async () => {
    if (!settings) return;
    const value = settings.pushUrl.trim();
    const isUrl = /^https?:\/\//i.test(value);
    const isServerChanKey = /^SCT[A-Za-z0-9]{8,}$/.test(value);
    if (value && !isUrl && !isServerChanKey) {
      setMessage({
        tone: "err",
        text: "粘 SendKey（SCT 开头那串）或者完整的 http(s) 地址",
      });
      return;
    }
    setBusy(true);
    try {
      const res = await api.saveSettings({
        pushEnabled: settings.pushEnabled,
        pushUrl: settings.pushUrl,
        pushTime: settings.pushTime,
      });
      setSettings(res.settings);
      setKind(res.kind);
      onSaved("设置已保存");
    } catch (error) {
      setMessage({ tone: "err", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const result = await api.testPush();
      setMessage(
        result.sent
          ? { tone: "ok", text: `已经发出去了，看看手机收到没（${result.kind ?? "webhook"}）` }
          : { tone: "err", text: result.reason },
      );
    } catch (error) {
      setMessage({ tone: "err", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="设置"
      subtitle="先只做一件事：每天早上一句话，告诉你今天要干嘛"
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
        <div className="space-y-5">
          <section className="rounded-xl border border-stone-200 p-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[13px] font-medium text-stone-800">每日早报</p>
                <p className="mt-0.5 text-[11px] text-stone-400">
                  到点把「今天几件事 + 冲突 + 逾期」推到你手机上
                </p>
              </div>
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

            <ul className="mt-3 space-y-1 rounded-lg bg-stone-50 p-2.5">
              {EXAMPLES.map((item) => (
                <li key={item.kind} className="text-[11px] leading-5 text-stone-500">
                  <span className="mr-1 text-stone-400">{item.kind}</span>
                  {item.text}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[11px] text-stone-400">
              地址会被自动识别成对应渠道，填一个就行。注意：那个时间点运行 Dayline 的电脑得开着。
            </p>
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
